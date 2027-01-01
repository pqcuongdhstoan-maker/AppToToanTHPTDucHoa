// Lightweight, zero-dependency 3D hover/focus/tap motion controller for UI icons ONLY.
// Adapted from reference `icon-motion-script` with strict exclusions for math, charts,
// figures, exam content, inputs, student answers, and disabled controls.

const HOST_SELECTOR = '[data-icon3d-host], button, a';
const EXCLUDED_ZONE =
  '.recharts-wrapper, .recharts-surface, .katex, .katex-display, .rich-math-content, [data-no-icon3d], [data-ve-hinh-canvas], .pdf-viewer, [id^="question-card-"], input, textarea, select, img, video, canvas';

const TILT_VARS = ['--pitch', '--yaw', '--lean', '--shadowX'] as const;

export function mountIconMotion(): () => void {
  if (typeof window === 'undefined' || typeof document === 'undefined') {
    return () => {};
  }

  const quiet = window.matchMedia('(prefers-reduced-motion: reduce)');
  let holder: HTMLElement | null = null;
  let face: Element | null = null;
  let queued = 0;
  let coords: [number, number] | null = null;
  let timer = 0;
  let kind: '' | 'pointer' | 'touch' | 'key' = '';
  let keyboard: HTMLElement | null = null;

  const isDisabled = (el: Element): boolean =>
    el.matches(':disabled, [aria-disabled="true"]') || Boolean(el.closest('[hidden]'));

  const owner = (node: EventTarget | null): HTMLElement | null => {
    if (!(node instanceof Element)) return null;
    const item = node.closest<HTMLElement>(HOST_SELECTOR);
    if (!item || isDisabled(item)) return null;
    if (item.closest(EXCLUDED_ZONE)) return null;
    return item;
  };

  const findIcon = (item: HTMLElement): Element | null => {
    const explicit = item.querySelector<HTMLElement>('[data-icon3d]');
    if (explicit && !explicit.closest('[hidden]') && explicit.getClientRects().length > 0) {
      explicit.classList.add('icon3d-target');
      return explicit;
    }

    const svg = item.querySelector<SVGElement>('svg.lucide');
    if (!svg) return null;
    if (svg.classList.contains('animate-spin')) return null;
    if (svg.closest(EXCLUDED_ZONE)) return null;

    const rect = svg.getBoundingClientRect();
    if (!rect.width || !rect.height || rect.width > 40 || rect.height > 40) return null;

    svg.classList.add('icon3d-target');
    return svg;
  };

  const stop = () => {
    if (queued) {
      cancelAnimationFrame(queued);
      queued = 0;
    }
    if (timer) {
      window.clearTimeout(timer);
      timer = 0;
    }
    coords = null;
    if (face) {
      face.classList.remove('tilt3d');
      face.removeAttribute('data-tap');
      if (face instanceof HTMLElement || face instanceof SVGElement) {
        for (const k of TILT_VARS) face.style.removeProperty(k);
      }
    }
    face = null;
    holder = null;
    kind = '';
  };

  const clampUnit = (n: number) => Math.max(-1, Math.min(1, n));

  const follow = () => {
    queued = 0;
    if (!face || !holder || !face.isConnected || !coords || kind !== 'pointer') return;
    const r = holder.getBoundingClientRect();
    if (!r.width || !r.height) {
      stop();
      return;
    }
    const x = clampUnit(((coords[0] - r.left) * 2) / r.width - 1);
    const y = clampUnit(((coords[1] - r.top) * 2) / r.height - 1);
    if (face instanceof HTMLElement || face instanceof SVGElement) {
      face.style.setProperty('--pitch', `${(11 - 14 * y).toFixed(1)}deg`);
      face.style.setProperty('--yaw', `${(-11 + 21 * x).toFixed(1)}deg`);
      face.style.setProperty('--lean', `${(-2 + 4 * x).toFixed(1)}deg`);
      face.style.setProperty('--shadowX', `${(-2 * x).toFixed(1)}px`);
    }
  };

  const enter = (item: HTMLElement | null, how: 'pointer' | 'touch' | 'key', event?: PointerEvent) => {
    if (quiet.matches || !item) return;
    if (holder !== item || kind !== how || !face?.isConnected) {
      stop();
      const el = findIcon(item);
      if (!el || el.getClientRects().length === 0) return;
      holder = item;
      face = el;
      kind = how;
      face.classList.add('tilt3d');
      if (how === 'touch') {
        face.setAttribute('data-tap', '1');
        timer = window.setTimeout(stop, 210);
      }
    }
    if (how === 'pointer' && event) {
      coords = [event.clientX, event.clientY];
      if (!queued) queued = requestAnimationFrame(follow);
    }
  };

  const onPointerMove = (e: PointerEvent) => {
    if (quiet.matches || e.pointerType === 'touch' || e.buttons) return;
    const item = owner(e.target);
    if (item) {
      enter(item, 'pointer', e);
    } else if (kind === 'pointer') {
      stop();
    }
  };

  const isFocusVisible = (el: Element): boolean => {
    try {
      return el.matches(':focus-visible');
    } catch {
      return false;
    }
  };

  const onPointerOut = (e: PointerEvent) => {
    if (kind === 'pointer' && holder && owner(e.relatedTarget) !== holder) {
      stop();
      if (keyboard && keyboard.isConnected && isFocusVisible(keyboard)) {
        enter(owner(keyboard), 'key');
      }
    }
  };

  const onPointerDown = (e: PointerEvent) => {
    keyboard = null;
    if (e.pointerType === 'touch') {
      enter(owner(e.target), 'touch');
    }
  };

  const onFocusIn = (e: FocusEvent) => {
    if (e.target instanceof HTMLElement && isFocusVisible(e.target) && e.target.matches('a, button')) {
      keyboard = e.target;
      enter(owner(keyboard), 'key');
    }
  };

  const onFocusOut = (e: FocusEvent) => {
    if (e.target === keyboard) {
      keyboard = null;
      if (kind === 'key') stop();
    }
  };

  const onClickCapture = () => {
    if (kind === 'pointer') stop();
  };

  const clear = () => {
    keyboard = null;
    stop();
  };

  document.addEventListener('pointerover', onPointerMove, { passive: true });
  document.addEventListener('pointermove', onPointerMove, { passive: true });
  document.addEventListener('pointerout', onPointerOut, { passive: true });
  document.addEventListener('pointerdown', onPointerDown, { passive: true });
  document.addEventListener('focusin', onFocusIn);
  document.addEventListener('focusout', onFocusOut);
  document.addEventListener('pointercancel', clear, { passive: true });
  document.addEventListener('visibilitychange', clear);
  document.addEventListener('scroll', clear, { passive: true, capture: true });
  document.addEventListener('click', onClickCapture, true);
  window.addEventListener('blur', clear);
  window.addEventListener('resize', clear, { passive: true });
  window.addEventListener('popstate', clear);
  window.addEventListener('hashchange', clear);

  if (quiet.addEventListener) {
    quiet.addEventListener('change', clear);
  } else if (typeof (quiet as any).addListener === 'function') {
    (quiet as any).addListener(clear);
  }

  return () => {
    clear();
    document.removeEventListener('pointerover', onPointerMove);
    document.removeEventListener('pointermove', onPointerMove);
    document.removeEventListener('pointerout', onPointerOut);
    document.removeEventListener('pointerdown', onPointerDown);
    document.removeEventListener('focusin', onFocusIn);
    document.removeEventListener('focusout', onFocusOut);
    document.removeEventListener('pointercancel', clear);
    document.removeEventListener('visibilitychange', clear);
    document.removeEventListener('scroll', clear, true);
    document.removeEventListener('click', onClickCapture, true);
    window.removeEventListener('blur', clear);
    window.removeEventListener('resize', clear);
    window.removeEventListener('popstate', clear);
    window.removeEventListener('hashchange', clear);
    if (quiet.removeEventListener) {
      quiet.removeEventListener('change', clear);
    } else if (typeof (quiet as any).removeListener === 'function') {
      (quiet as any).removeListener(clear);
    }
  };
}
