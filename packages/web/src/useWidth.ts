import { useLayoutEffect, useRef, useState } from 'react';

// Pixel width of an element, so SVGs draw at 1:1 and text stays readable on phones.
export function useWidth<E extends HTMLElement>(fallback = 800) {
  const ref = useRef<E>(null);
  const [width, setWidth] = useState(fallback);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const ro = new ResizeObserver(([entry]) => setWidth(Math.max(200, Math.floor(entry!.contentRect.width))));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  return [ref, width] as const;
}
