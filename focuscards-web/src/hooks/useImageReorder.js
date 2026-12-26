import { useEffect, useRef, useState } from 'react';

export function useImageReorder(images, move) {
  const list = useRef(null);
  const active = useRef(null);
  const scrollFrame = useRef(0);
  const [drag, setDrag] = useState(null);

  useEffect(() => () => cancelAnimationFrame(scrollFrame.current), []);

  function update(next) {
    active.current = next;
    setDrag(next);
  }

  function finish(commit) {
    cancelAnimationFrame(scrollFrame.current);
    const current = active.current;
    if (!current) return;
    update(null);
    if (commit && current.destination) move(current.id, current.destination);
  }

  function hitTest(x, y) {
    const current = active.current;
    if (!current || !list.current) return;
    const row = document.elementFromPoint(x, y)?.closest('[data-reorder-image]');
    const target = row?.dataset.reorderImage;
    let destination = null;
    if (target && target !== current.id && list.current.contains(row)) {
      const { top, height } = row.getBoundingClientRect();
      destination = { target, after: y >= top + height / 2 };
    }
    if (current.destination?.target !== destination?.target || current.destination?.after !== destination?.after) {
      update({ ...current, destination });
    }
  }

  function trackPointer(event) {
    if (active.current?.pointerId !== event.pointerId) return;
    const { clientX: x, clientY: y } = event;
    hitTest(x, y);
    cancelAnimationFrame(scrollFrame.current);

    const main = list.current.closest('main');
    if (!main) return;
    const { top, bottom } = main.getBoundingClientRect();
    const { left, right } = list.current.getBoundingClientRect();
    if (x < left || x > right || y < top || y > bottom) return;
    const speed = y - top < 40 ? -10 : bottom - y < 40 ? 10 : 0;
    if (!speed) return;

    function scroll() {
      const previous = main.scrollTop;
      main.scrollTop += speed;
      if (main.scrollTop === previous) return;
      hitTest(x, y);
      scrollFrame.current = requestAnimationFrame(scroll);
    }
    scrollFrame.current = requestAnimationFrame(scroll);
  }

  function handleProps(id) {
    return {
      'aria-pressed': drag?.id === id,
      onPointerDown(event) {
        if (!event.isPrimary || event.button !== 0 || active.current) return;
        event.currentTarget.setPointerCapture(event.pointerId);
        update({ id, pointerId: event.pointerId, destination: null });
      },
      onPointerMove: trackPointer,
      onPointerUp(event) {
        if (active.current?.pointerId !== event.pointerId) return;
        hitTest(event.clientX, event.clientY);
        finish(true);
      },
      onLostPointerCapture(event) {
        if (active.current?.pointerId === event.pointerId) finish(false);
      },
      onClick(event) {
        if (event.detail !== 0 || active.current?.pointerId != null) return;
        if (active.current?.id === id) finish(true);
        else update({ id, index: images.findIndex(image => image.id === id), destination: null });
      },
      onBlur() {
        if (active.current?.id === id && active.current.pointerId == null) finish(false);
      },
      onKeyDown(event) {
        const current = active.current;
        if (current?.id !== id) return;
        if (event.key === 'Escape') {
          event.preventDefault();
          finish(false);
          return;
        }
        if (current.pointerId != null || !['ArrowUp', 'ArrowDown'].includes(event.key)) return;
        event.preventDefault();
        const index = Math.max(0, Math.min(images.length - 1, current.index + (event.key === 'ArrowUp' ? -1 : 1)));
        if (index === current.index) return;
        const others = images.filter(image => image.id !== id);
        const destination = index === others.length ? { target: others.at(-1).id, after: true }
          : { target: others[index].id, after: false };
        update({ id, index, destination });
      },
    };
  }

  return { list, drag, handleProps };
}
