import { useEffect, useId, useMemo, useRef, useState } from 'react';

const optionPageSize = 40;

export default function FilterPicker({ label, options, values, onChange, warning }) {
  const id = useId();
  const trigger = useRef(null);
  const panel = useRef(null);
  const search = useRef(null);
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [limit, setLimit] = useState(optionPageSize);
  const lookup = useMemo(() => new Map(options?.map(option => [option.id, option])), [options]);
  const selected = useMemo(() => new Set(values), [values]);
  const picks = values.map(key => lookup.get(key) ?? { id: key, name: 'Unavailable option' });
  const needle = query.trim().toLowerCase();
  const matches = useMemo(() => options?.filter(option =>
    !selected.has(option.id) && !option.outsideScope && option.name.toLowerCase().includes(needle)
  ) ?? [], [options, needle, selected]);

  useEffect(() => {
    if (!open) return;
    function position() {
      const button = trigger.current.getBoundingClientRect();
      const width = Math.min(340, window.innerWidth - 16);
      const below = window.innerHeight - button.bottom - 12;
      const above = button.top - 12;
      const placeBelow = below >= 240 || below >= above;
      Object.assign(panel.current.style, {
        width: `${width}px`,
        left: `${Math.max(8, Math.min(button.left, window.innerWidth - width - 8))}px`,
        top: placeBelow ? `${button.bottom + 4}px` : 'auto',
        bottom: placeBelow ? 'auto' : `${window.innerHeight - button.top + 4}px`,
        maxHeight: `${Math.min(360, Math.max(80, placeBelow ? below : above))}px`,
      });
    }
    position();
    search.current.focus({ preventScroll: true });
    window.addEventListener('resize', position);
    window.addEventListener('scroll', position, true);
    return () => {
      window.removeEventListener('resize', position);
      window.removeEventListener('scroll', position, true);
    };
  }, [open]);

  function remove(key) {
    onChange(values.filter(value => value !== key));
  }

  const visible = [...picks, ...matches.slice(0, limit)];
  return <div className="min-w-0">
    <button ref={trigger} type="button" popoverTarget={id} aria-expanded={open} aria-controls={id}
      className="flex w-full items-center justify-between gap-2 rounded-md border border-gray-300 dark:border-gray-600 px-2.5 py-2 text-left disabled:opacity-50"
      disabled={!options && !values.length}>
      <span>{label}{values.length > 0 && <span className="text-gray-600 dark:text-gray-300"> · {values.length} selected</span>}</span>
      <span aria-hidden="true">▾</span>
    </button>

    <div ref={panel} id={id} popover="auto" role="region" aria-label={`${label} filter`}
      className="fixed inset-auto m-0 overflow-auto rounded-lg border border-gray-200 dark:border-gray-700 bg-white dark:bg-gray-800 text-gray-900 dark:text-gray-100 shadow-lg"
      onToggle={event => {
        setOpen(event.newState === 'open');
        if (event.newState === 'closed') { setQuery(''); setLimit(optionPageSize); }
      }}>
      <div className="sticky top-0 z-10 space-y-2 border-b border-gray-200 dark:border-gray-700 bg-white dark:bg-gray-800 p-3">
        <label className="sr-only" htmlFor={`${id}-search`}>Find {label.toLowerCase()}</label>
        <input ref={search} id={`${id}-search`} type="search" value={query}
          placeholder={`Find ${label.toLowerCase()}`}
          className="w-full rounded-md border border-gray-300 dark:border-gray-600 bg-transparent px-2 py-1.5"
          onChange={event => { setQuery(event.target.value); setLimit(optionPageSize); }}
          onKeyDown={event => { if (event.key === 'Enter' && !event.nativeEvent.isComposing) event.preventDefault(); }} />
        <div className="flex items-center justify-between gap-2">
          <span className="text-xs text-gray-600 dark:text-gray-300" aria-live="polite">{values.length} selected</span>
          <button type="button" className="text-xs underline aria-disabled:opacity-50"
            aria-disabled={!values.length} onClick={() => { if (values.length) onChange([]); }}>Clear all</button>
        </div>
      </div>
      <div className="space-y-1 p-2">
        {warning && <p className="px-1 text-xs">{warning}</p>}
        {visible.map(option => <label key={option.id}
          className={`flex cursor-pointer items-start gap-2 rounded-md px-2 py-1.5 wrap-anywhere ${selected.has(option.id)
            ? 'bg-blue-50 dark:bg-gray-700' : 'hover:bg-gray-100 dark:hover:bg-gray-700/60'}`}>
          <input type="checkbox" className="mt-0.5 size-4 shrink-0 accent-blue-600"
            checked={selected.has(option.id)}
            onChange={event => {
              const checkbox = event.currentTarget;
              if (checkbox.checked) onChange([...values, option.id]);
              else {
                remove(option.id);
                if (option.outsideScope || !option.name.toLowerCase().includes(needle)) {
                  search.current.focus({ preventScroll: true });
                }
              }
              requestAnimationFrame(() => {
                if (document.activeElement === document.body && checkbox.isConnected && panel.current?.matches(':popover-open')) {
                  checkbox.focus({ preventScroll: true });
                }
              });
            }} />
          <span>{option.name}{option.outsideScope && <span className="block text-xs text-gray-600 dark:text-gray-300">Outside selected subjects</span>}</span>
        </label>)}
        {!matches.length && <p className="px-2 py-1 text-xs text-gray-600 dark:text-gray-300">No other matching options.</p>}
        {matches.length > limit && <button type="button" className="px-2 py-1 underline"
          onClick={() => setLimit(value => value + optionPageSize)}>Show more options</button>}
      </div>
    </div>

    {picks.length > 0 && picks.length <= 2 && <div className="mt-1.5 flex flex-wrap gap-1.5">
      {picks.map(option => <button key={option.id} type="button" onClick={() => { trigger.current.focus(); remove(option.id); }}
        aria-label={`Remove ${option.name} from ${label}`}
        className="inline-flex max-w-full items-center gap-1 rounded-md bg-blue-50 dark:bg-gray-700 px-1.5 py-0.5 text-xs">
        <span className="truncate">{option.name}</span><span aria-hidden="true">×</span>
      </button>)}
    </div>}
  </div>;
}
