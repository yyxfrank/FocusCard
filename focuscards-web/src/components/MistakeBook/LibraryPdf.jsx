import { useTranslation } from "../../locale/languageContext.js";
import { useEffect, useRef, useState } from 'react';
import { validatePdf } from '../../lib/mistakeBook/library.js';
import viewerScript from './libraryPdfFrame.js?raw';

const viewerHtml = `<!doctype html><html lang="en"><meta charset="utf-8">
  <meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'unsafe-inline' 'wasm-unsafe-eval' blob:; worker-src blob:; style-src 'unsafe-inline'">
  <style>body{margin:0;background:#eee;font:14px system-ui;color:#111}main{text-align:center}canvas{display:block;margin:auto;max-width:100%;height:auto;background:white}</style>
  <main></main><script>${viewerScript}</script></html>`;

const assetRoot = '../../../node_modules/pdfjs-dist/';
const packagedAssets = import.meta.glob('../../../node_modules/pdfjs-dist/{cmaps,standard_fonts,wasm}/*.{bcmap,pfb,ttf,wasm}', {
  query: '?url&no-inline', import: 'default', eager: true,
});
const resourceFolders = new Map([['cMapUrl', 'cmaps'], ['standardFontDataUrl', 'standard_fonts'], ['wasmUrl', 'wasm']]);

async function openPdf(files, doc, signal) {
  const blob = await files.readAttachment({ ...doc, id: doc.file_id }, signal);
  await validatePdf(blob);
  signal.throwIfAborted();
  return blob;
}

function downloadPdf(blob, filename) {
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  link.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function PdfDialog({ files, doc, startPage, close }) {
  const { t, language } = useTranslation();
  const dialog = useRef(null);
  const frame = useRef(null);
  const port = useRef(null);
  const [frameReady, setFrameReady] = useState(false);
  const [blob, setBlob] = useState(null);
  const [pages, setPages] = useState(0);
  const [page, setPage] = useState(1);
  const [failure, setFailure] = useState(false);

  useEffect(() => {
    const element = dialog.current;
    element.showModal();
    return () => element.close();
  }, []);
  useEffect(() => {
    if (!frameReady) return;
    const controller = new AbortController();
    const { signal } = controller;
    const channel = new MessageChannel();
    port.current = channel.port1;
    channel.port1.onmessage = async ({ data }) => {
      if (signal.aborted) return;
      if (data.type === 'ready') { setPages(data.pages); setPage(data.page); }
      if (data.type === 'failed') setFailure(true);
      if (data.type !== 'asset') return;
      const folder = resourceFolders.get(data.kind);
      const assetUrl = folder && Object.hasOwn(packagedAssets, `${assetRoot}${folder}/${data.filename}`)
        ? packagedAssets[`${assetRoot}${folder}/${data.filename}`] : null;
      let bytes;
      try {
        if (assetUrl) {
          const response = await fetch(assetUrl, { signal });
          if (response.ok) bytes = await response.arrayBuffer();
        }
      } catch { /* The viewer can report an unsupported rendering asset. */ }
      if (!signal.aborted) channel.port1.postMessage({ type: 'asset', id: data.id, bytes }, bytes ? [bytes] : []);
    };
    async function load() {
      try {
        const original = await openPdf(files, doc, signal);
        setBlob(original);
        const [{ default: display }, { default: worker }, bytes] = await Promise.all([
          import('pdfjs-dist/build/pdf.min.mjs?raw'), import('pdfjs-dist/build/pdf.worker.min.mjs?raw'), original.arrayBuffer(),
        ]);
        signal.throwIfAborted();
        frame.current.contentWindow.postMessage({ display, worker, bytes, startPage }, '*', [channel.port2, bytes]);
      } catch {
        if (!signal.aborted) setFailure(true);
      }
    }
    void load();
    return () => { controller.abort(); channel.port1.close(); channel.port2.close(); };
  }, [files, doc, startPage, frameReady]);
  useEffect(() => {
    port.current?.postMessage({
      type: 'locale', language, rendering: t("Rendering page…"), failed: t("Could not render this page."),
      pageLabel: t("PDF page {}", "{page}"),
    });
  }, [t, language, frameReady, files, doc, startPage]);

  function go(number) {
    setPage(number);
    port.current.postMessage({ type: 'page', page: number });
  }

  return <dialog ref={dialog} aria-labelledby="library-pdf-title" onCancel={event => { event.preventDefault(); close(); }}
    className="m-auto max-h-[92dvh] w-[calc(100%-2rem)] max-w-4xl rounded-xl bg-white p-4 text-gray-900 shadow-xl backdrop:bg-black/60 dark:bg-gray-900 dark:text-gray-100">
    <header className="mb-3 flex flex-wrap items-center gap-3">
      <h3 id="library-pdf-title" className="mr-auto min-w-0 wrap-anywhere font-semibold">{doc.title}</h3>
      {blob && <button type="button" className="underline" onClick={() => downloadPdf(blob, doc.original_filename)}>{t("Download PDF")}</button>}
      <button type="button" className="underline" onClick={close} autoFocus>{t("Close PDF")}</button>
    </header>
    {failure ? <p role="alert">{t("Could not preview this PDF.")} {blob && t("You can still download the original.")}</p>
      : !pages ? <p role="status">{t("Loading PDF?")}</p> :
        <div className="mb-3 flex flex-wrap items-center justify-center gap-3" aria-label={t("PDF pages")}>
          <button type="button" className="underline disabled:opacity-50" disabled={page <= 1} onClick={() => go(page - 1)}>{t("Previous page")}</button>
          <span>{t("Page {} of {}", page, pages)}</span>
          <button type="button" className="underline disabled:opacity-50" disabled={page >= pages} onClick={() => go(page + 1)}>{t("Next page")}</button>
        </div>}
    <iframe ref={frame} title={t("Isolated PDF preview")} sandbox="allow-scripts" srcDoc={viewerHtml} onLoad={() => setFrameReady(true)}
      hidden={!pages || failure} className="h-[65dvh] w-full rounded border border-gray-200 dark:border-gray-700" />
  </dialog>;
}

export function LibraryPdfActions({ files, doc, page, autoView }) {
  const { t } = useTranslation();
  const [viewer, setViewer] = useState(autoView ? doc : null);
  const [downloading, setDownloading] = useState(false);
  const [failure, setFailure] = useState(false);
  const request = useRef(null);
  useEffect(() => () => request.current?.abort(), []);
  useEffect(() => { if (autoView) setViewer(doc); }, [autoView, doc]);

  async function download() {
    if (request.current) return;
    const controller = new AbortController();
    request.current = controller;
    setDownloading(true);
    setFailure(false);
    try {
      const blob = await openPdf(files, doc, controller.signal);
      downloadPdf(blob, doc.original_filename);
    } catch {
      if (!controller.signal.aborted) setFailure(true);
    } finally {
      request.current = null;
      if (!controller.signal.aborted) setDownloading(false);
    }
  }

  return <>
    <button type="button" className="underline" onClick={() => setViewer(doc)}>{t("View PDF")}</button>
    <button type="button" className="underline disabled:opacity-50" disabled={downloading} onClick={download}>
      {downloading ? t("Downloading…") : t("Download PDF")}
    </button>
    {failure && <span role="alert">{t("PDF download failed.")}</span>}
    {viewer && <PdfDialog files={files} doc={viewer} startPage={page} close={() => setViewer(null)} />}
  </>;
}
