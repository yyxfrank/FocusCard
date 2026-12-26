export function ChevronIcon({ open }) {
  return <svg aria-hidden="true" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.8"
    strokeLinecap="round" strokeLinejoin="round" className={`size-3.5 transition-transform ${open ? 'rotate-90' : ''}`}>
    <path d="M7.5 5l5 5-5 5" />
  </svg>;
}

export function FolderIcon({ open, className = 'size-4 shrink-0 text-amber-500' }) {
  return <svg aria-hidden="true" viewBox="0 0 20 20" fill="currentColor" className={className}>
    {open
      ? <path d="M2.5 5.5A1.5 1.5 0 0 1 4 4h3.2c.4 0 .78.16 1.06.44L9.5 5.5H15a1.5 1.5 0 0 1 1.5 1.5v.25H5.2a1.5 1.5 0 0 0-1.45 1.12L2.5 14.4V5.5Zm3.56 3.5h11.32a1 1 0 0 1 .97 1.24l-1.2 4.5A1.5 1.5 0 0 1 15.68 16H4.2a1 1 0 0 1-.97-1.24l1.38-5.2A1.5 1.5 0 0 1 6.06 9Z" />
      : <path d="M2.5 5.5A1.5 1.5 0 0 1 4 4h3.2c.4 0 .78.16 1.06.44L9.7 5.8c.1.1.24.15.38.15H15a1.5 1.5 0 0 1 1.5 1.5v7.05A1.5 1.5 0 0 1 15 16H4a1.5 1.5 0 0 1-1.5-1.5v-9Z" />}
  </svg>;
}

export function PdfIcon({ className = 'size-4 shrink-0 text-red-600 dark:text-red-400' }) {
  return <svg aria-hidden="true" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.6"
    strokeLinecap="round" strokeLinejoin="round" className={className}>
    <path d="M5 2.5h6.5L15.5 6.5V16a1.5 1.5 0 0 1-1.5 1.5H5A1.5 1.5 0 0 1 3.5 16V4A1.5 1.5 0 0 1 5 2.5Z" />
    <path d="M11.5 2.5v4h4M6.5 12.5h7M6.5 9.8h2M10 9.8h3.5" />
  </svg>;
}

export function DotsIcon() {
  return <svg aria-hidden="true" viewBox="0 0 20 20" fill="currentColor" className="size-4">
    <circle cx="4.5" cy="10" r="1.5" /><circle cx="10" cy="10" r="1.5" /><circle cx="15.5" cy="10" r="1.5" />
  </svg>;
}
