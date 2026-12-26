(() => {
  function start(event) {
    if (event.source !== parent || !event.ports[0]) return;
    window.removeEventListener('message', start);
    const port = event.ports[0];
    const { display, worker, bytes, startPage } = event.data;
    const displayUrl = URL.createObjectURL(new Blob([display], { type: 'text/javascript' }));
    const workerUrl = URL.createObjectURL(new Blob([worker], { type: 'text/javascript' }));
    const assets = new Map();
    let nextAsset = 0;
    let pdf;
    let pageRequest = 0;
    let render;

    async function paint(number) {
      const request = ++pageRequest;
      render?.cancel();
      const output = document.querySelector('main');
      output.textContent = 'Rendering page…';
      try {
        const page = await pdf.getPage(number);
        if (request !== pageRequest) return;
        const base = page.getViewport({ scale: 1 });
        if (base.width <= 0 || base.height <= 0) throw new Error('Invalid page dimensions');
        const viewport = page.getViewport({ scale: Math.min(2, 1600 / base.width, 2200 / base.height) });
        const canvas = document.createElement('canvas');
        canvas.width = Math.max(1, Math.ceil(viewport.width));
        canvas.height = Math.max(1, Math.ceil(viewport.height));
        canvas.setAttribute('role', 'img');
        canvas.setAttribute('aria-label', `PDF page ${number}`);
        render = page.render({ canvas, viewport, annotationMode: 0 });
        await render.promise;
        if (request === pageRequest) output.replaceChildren(canvas);
      } catch {
        if (request === pageRequest) output.textContent = 'Could not render this page.';
      }
    }

    port.onmessage = ({ data }) => {
      if (data.type === 'asset') {
        const request = assets.get(data.id);
        if (!request) return;
        assets.delete(data.id);
        if (data.bytes) request.resolve(new Uint8Array(data.bytes));
        else request.reject(new Error('PDF rendering asset unavailable'));
      }
      if (data.type === 'page' && pdf && Number.isInteger(data.page) && data.page >= 1 && data.page <= pdf.numPages) {
        void paint(data.page);
      }
    };

    class PackagedAssets {
      fetch({ kind, filename }) {
        return new Promise((resolve, reject) => {
          const id = ++nextAsset;
          assets.set(id, { resolve, reject });
          port.postMessage({ type: 'asset', id, kind, filename });
        });
      }
    }

    async function load() {
      try {
        const { getDocument, GlobalWorkerOptions } = await import(displayUrl);
        GlobalWorkerOptions.workerSrc = workerUrl;
        const task = getDocument({ data: new Uint8Array(bytes), enableXfa: false,
          disableFontFace: true, useWorkerFetch: false, BinaryDataFactory: PackagedAssets, maxImageSize: 32_000_000 });
        task.onPassword = () => { void task.destroy().catch(() => {}); };
        pdf = await task.promise;
        const page = Math.max(1, Math.min(startPage || 1, pdf.numPages));
        port.postMessage({ type: 'ready', pages: pdf.numPages, page });
        await paint(page);
      } catch {
        port.postMessage({ type: 'failed' });
      } finally {
        URL.revokeObjectURL(displayUrl);
        URL.revokeObjectURL(workerUrl);
      }
    }
    void load();
  }
  window.addEventListener('message', start);
})();
