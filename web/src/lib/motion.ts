// Motion helpers. CSS (styles/motion.css) does most of the work; these cover what CSS cannot:
// reacting to a value change (count-up, pop, flip) and waiting for an exit before unmounting.
// Every helper is a no-op under prefers-reduced-motion, so callers never need to check.
import { useEffect, useLayoutEffect, useRef, useState, type RefObject } from 'react';

/** Mirrors the tokens in tokens.css (the Web Animations API needs numbers). */
export const DUR = { fast: 120, base: 200, slow: 320 } as const;
export const EASE_OUT = 'cubic-bezier(0.2, 0.8, 0.2, 1)';
export const EASE_IN = 'cubic-bezier(0.4, 0, 1, 1)';
export const EASE_SPRING = 'cubic-bezier(0.34, 1.56, 0.64, 1)';

const reducedQuery = typeof window !== 'undefined' && window.matchMedia ? window.matchMedia('(prefers-reduced-motion: reduce)') : null;

export function prefersReducedMotion(): boolean {
  return reducedQuery?.matches ?? false;
}

/** Element.animate, skipped under reduced motion or where the API is missing. */
export function animate(el: Element | null | undefined, keyframes: Keyframe[], options: KeyframeAnimationOptions): Animation | null {
  if (!el || prefersReducedMotion() || typeof el.animate !== 'function') return null;
  return el.animate(keyframes, options);
}

/** Plays an exit animation on each element and resolves when all have finished (or at once). */
export async function animateOut(els: Iterable<Element>, keyframes: Keyframe[], options: KeyframeAnimationOptions): Promise<void> {
  const running = Array.from(els)
    .map((el) => animate(el, keyframes, { fill: 'forwards', ...options }))
    .filter((a): a is Animation => a !== null);
  await Promise.all(running.map((a) => a.finished.catch(() => undefined)));
}

/** A short horizontal shake: "that did not work". */
export function shake(el: Element | null | undefined) {
  animate(el, [{ transform: 'translateX(0)' }, { transform: 'translateX(-5px)' }, { transform: 'translateX(4px)' }, { transform: 'translateX(-3px)' }, { transform: 'translateX(2px)' }, { transform: 'translateX(0)' }], {
    duration: DUR.slow,
    easing: 'ease-out',
  });
}

/** A springy scale pop: "this just went up / just landed". */
export function pop(el: Element | null | undefined, scale = 1.25) {
  animate(el, [{ transform: 'scale(1)' }, { transform: `scale(${scale})`, offset: 0.4 }, { transform: 'scale(1)' }], {
    duration: DUR.slow + 80,
    easing: EASE_OUT,
  });
}

/** The value from the previous render (undefined on the first). */
export function usePrevious<T>(value: T): T | undefined {
  const ref = useRef<T>();
  useEffect(() => {
    ref.current = value;
  });
  return ref.current;
}

/** Pops the referenced element whenever `count` goes up (not on first render). */
export function usePopOnIncrease<T extends HTMLElement>(count: number): RefObject<T> {
  const ref = useRef<T>(null);
  const prev = useRef(count);
  useLayoutEffect(() => {
    if (count > prev.current) pop(ref.current);
    prev.current = count;
  }, [count]);
  return ref;
}

/**
 * Animates a number towards `value` (ease-out, `duration` ms). With `fromZero` it also counts
 * up from 0 the first time it appears; otherwise it starts at the value and only animates changes.
 */
export function useCountUp(value: number, { duration = 400, fromZero = false }: { duration?: number; fromZero?: boolean } = {}): number {
  const [shown, setShown] = useState(() => (fromZero && !prefersReducedMotion() ? 0 : value));
  const shownRef = useRef(shown);
  shownRef.current = shown;

  useEffect(() => {
    const from = shownRef.current;
    if (from === value || prefersReducedMotion()) {
      setShown(value);
      return;
    }
    let frame = 0;
    const start = performance.now();
    const step = (now: number) => {
      // rAF's timestamp can be slightly earlier than `start`; clamp so the first frame is not negative.
      const t = Math.min(1, Math.max(0, (now - start) / duration));
      const eased = 1 - Math.pow(1 - t, 3);
      setShown(Math.round(from + (value - from) * eased));
      if (t < 1) frame = requestAnimationFrame(step);
    };
    frame = requestAnimationFrame(step);
    return () => cancelAnimationFrame(frame);
  }, [value, duration]);

  return shown;
}

/**
 * Keeps an indicator element (a pill or bar) under whichever child matches `selector`, sliding
 * with a transform transition when `key` changes. Re-measures on resize without animating.
 */
export function useSlidingIndicator(container: RefObject<HTMLElement>, indicator: RefObject<HTMLElement>, selector: string, key: string) {
  const placed = useRef(false);

  useLayoutEffect(() => {
    const box = container.current;
    const ind = indicator.current;
    if (!box || !ind) return;

    const place = (slide: boolean) => {
      const target = box.querySelector<HTMLElement>(selector);
      if (!target || target.offsetParent === null) {
        ind.style.opacity = '0';
        placed.current = false;
        return;
      }
      const b = box.getBoundingClientRect();
      const t = target.getBoundingClientRect();
      // Slide only between two visible positions; appearing from nowhere just fades in.
      ind.style.transition = slide && placed.current ? '' : 'opacity var(--dur-base) var(--ease-out)';
      ind.style.width = `${t.width}px`;
      ind.style.height = `${t.height}px`;
      // Absolute positioning starts inside the container's border, so take that off.
      ind.style.transform = `translate(${t.left - b.left - box.clientLeft}px, ${t.top - b.top - box.clientTop}px)`;
      ind.style.opacity = '1';
      placed.current = true;
    };

    place(true);
    if (typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(() => place(false));
    ro.observe(box);
    return () => ro.disconnect();
  }, [container, indicator, selector, key]);
}

/** True when the browser can run same-document view transitions (and the user allows motion). */
export function canViewTransition(): boolean {
  return typeof document !== 'undefined' && 'startViewTransition' in document && !prefersReducedMotion();
}
