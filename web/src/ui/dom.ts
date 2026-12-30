type Child = Node | string | number | false | null | undefined;
type Props = Record<string, unknown> & { class?: string; style?: string };

/** Tiny hyperscript: h('button', { class: 'btn', onclick }, 'Hi') */
export function h<K extends keyof HTMLElementTagNameMap>(tag: K, props?: Props | null, ...children: (Child | Child[])[]): HTMLElementTagNameMap[K] {
  const el = document.createElement(tag);
  if (props) {
    for (const [k, v] of Object.entries(props)) {
      if (v === undefined || v === null || v === false) continue;
      if (k.startsWith('on') && typeof v === 'function') el.addEventListener(k.slice(2), v as EventListener);
      else if (k === 'class') el.className = String(v);
      else if (k === 'style') el.setAttribute('style', String(v));
      else if (k in el && k !== 'list') (el as unknown as Record<string, unknown>)[k] = v;
      else el.setAttribute(k, v === true ? '' : String(v));
    }
  }
  for (const c of children.flat()) if (c !== false && c !== null && c !== undefined) el.append(c instanceof Node ? c : String(c));
  return el;
}

export const $ = <T extends Element = HTMLElement>(sel: string, root: ParentNode = document) => root.querySelector(sel) as T;

/** Inline SVG icons (stroke style) so the app needs no icon font. */
const PATHS: Record<string, string> = {
  clip: 'M7 3h10a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2zM9 18h6',
  plus: 'M12 5v14M5 12h14',
  grid: 'M4 4h7v7H4zM13 4h7v7h-7zM4 13h7v7H4zM13 13h7v7h-7z',
  gear: 'M12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6zM19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z',
  photo: 'M4 5h16v14H4zM4 15l4-4 4 4 3-3 5 5M15 9.5a1.5 1.5 0 1 0 0-.01',
  gif: 'M4 5h16v14H4zM8 10H6.5v4H8v-2M11 10v4M14 14v-4h3M14 12h2',
  brush: 'M18 3l3 3-9.5 9.5-3-3zM8.5 12.5c-2 0-3.5 1.5-3.5 3.5 0 1.5-1 2.5-2 3 1 .5 2.5 1 4 1 2.5 0 4.5-2 4.5-4.5',
  pixel: 'M4 4h5v5H4zM9 9h6v6H9zM15 4h5v5h-5zM4 15h5v5H4zM15 15h5v5h-5z',
  text: 'M5 6V4h14v2M12 4v16M9 20h6',
  x: 'M6 6l12 12M18 6L6 18',
  check: 'M5 12l5 5L20 7',
  back: 'M15 5l-7 7 7 7',
  rotate: 'M4 12a8 8 0 1 0 2.3-5.7M4 4v4h4',
  undo: 'M9 14L4 9l5-5M4 9h10a6 6 0 0 1 0 12h-3',
  redo: 'M15 14l5-5-5-5M20 9H10a6 6 0 0 0 0 12h3',
  trash: 'M4 7h16M10 11v6M14 11v6M6 7l1 13h10l1-13M9 7V4h6v3',
  heart: 'M12 20s-7-4.5-7-10a4 4 0 0 1 7-2.6A4 4 0 0 1 19 10c0 5.5-7 10-7 10z',
  copy: 'M9 9h11v11H9zM5 15H4V4h11v1',
  edit: 'M4 20h4L19 9l-4-4L4 16zM14 6l4 4',
  play: 'M7 4l13 8-13 8z',
  send: 'M4 12l16-8-6 16-3-7z',
  bt: 'M7 7l10 10-5 5V2l5 5L7 17',
  shuffle: 'M4 7h3l10 10h3M4 17h3l3-3M14 10l3-3h3M18 4l3 3-3 3M18 14l3 3-3 3',
  up: 'M12 19V5M6 11l6-6 6 6',
  down: 'M12 5v14M6 13l6 6 6-6',
  battery: 'M3 8h15v8H3zM20 11v2',
  drop: 'M12 3s6 6.5 6 11a6 6 0 0 1-12 0c0-4.5 6-11 6-11z',
  eraser: 'M8 20h12M5 15l9-9 5 5-9 9H8z',
  fill: 'M5 11l7-7 7 7-7 7zM19 15s2 2.5 2 4a2 2 0 0 1-4 0c0-1.5 2-4 2-4z',
  picker: 'M14 4l6 6-2 2-6-6zM12 8l-8 8v4h4l8-8',
  mirror: 'M12 3v18M8 7l-4 5 4 5zM16 7l4 5-4 5z',
  flip: 'M12 4v16M4 8l5 4-5 4M20 8l-5 4 5 4',
  more: 'M5 12h.01M12 12h.01M19 12h.01',
  star: 'M12 3l2.7 5.6 6.1.9-4.4 4.3 1 6.1-5.4-2.9-5.4 2.9 1-6.1L3.2 9.5l6.1-.9z',
  pencil: 'M4 20l1-5L16 4l4 4L9 19zM13 7l4 4',
  sun: 'M12 16a4 4 0 1 0 0-8 4 4 0 0 0 0 8zM12 2v2M12 20v2M4 12H2M22 12h-2M5 5l1.5 1.5M17.5 17.5L19 19M5 19l1.5-1.5M17.5 6.5L19 5',
};
export function icon(name: keyof typeof PATHS | string, size = 22): SVGSVGElement {
  const ns = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(ns, 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('width', String(size));
  svg.setAttribute('height', String(size));
  svg.setAttribute('fill', 'none');
  svg.setAttribute('stroke', 'currentColor');
  svg.setAttribute('stroke-width', '1.8');
  svg.setAttribute('stroke-linecap', 'round');
  svg.setAttribute('stroke-linejoin', 'round');
  svg.setAttribute('aria-hidden', 'true');
  const p = document.createElementNS(ns, 'path');
  p.setAttribute('d', PATHS[name] ?? '');
  svg.append(p);
  return svg;
}

let toastTimer = 0;
export function toast(msg: string, kind: 'info' | 'error' | 'ok' = 'info') {
  let el = $('#toast');
  if (!el) { el = h('div', { id: 'toast', role: 'status', 'aria-live': 'polite' }); document.body.append(el); }
  el.textContent = msg;
  el.className = `show ${kind}`;
  clearTimeout(toastTimer);
  toastTimer = window.setTimeout(() => (el.className = ''), kind === 'error' ? 5000 : 2600);
}

/** Bottom sheet modal. Returns a close function. */
export function sheet(content: HTMLElement, opts: { onClose?: () => void; dismissable?: boolean; full?: boolean } = {}) {
  const backdrop = h('div', { class: 'backdrop' });
  const panel = h('div', { class: `sheet${opts.full ? ' full' : ''}`, role: 'dialog', 'aria-modal': 'true' }, content);
  const wrap = h('div', { class: 'sheet-wrap' }, backdrop, panel);
  const close = () => {
    wrap.classList.remove('open');
    setTimeout(() => wrap.remove(), 220);
    window.removeEventListener('popstate', onPop);
    opts.onClose?.();
  };
  const onPop = () => close();
  if (opts.dismissable !== false) backdrop.addEventListener('click', close);
  document.body.append(wrap);
  requestAnimationFrame(() => wrap.classList.add('open'));
  return close;
}

export function confirmSheet(title: string, body: string, okLabel = 'OK', danger = false): Promise<boolean> {
  return new Promise((resolve) => {
    let result = false;
    const close = sheet(
      h('div', { class: 'stack' },
        h('h2', null, title),
        h('p', { class: 'muted' }, body),
        h('div', { class: 'row end' },
          h('button', { class: 'btn ghost', onclick: () => close() }, 'Cancel'),
          h('button', { class: `btn ${danger ? 'danger' : 'primary'}`, onclick: () => { result = true; close(); } }, okLabel))),
      { onClose: () => resolve(result) });
  });
}

export function promptSheet(title: string, value: string, okLabel = 'Save'): Promise<string | null> {
  return new Promise((resolve) => {
    let result: string | null = null;
    const input = h('input', { class: 'input', value, maxLength: 40 });
    const submit = () => { result = input.value.trim() || value; close(); };
    const close = sheet(
      h('form', { class: 'stack', onsubmit: (e: Event) => { e.preventDefault(); submit(); } },
        h('h2', null, title), input,
        h('div', { class: 'row end' },
          h('button', { type: 'button', class: 'btn ghost', onclick: () => close() }, 'Cancel'),
          h('button', { type: 'submit', class: 'btn primary' }, okLabel))),
      { onClose: () => resolve(result) });
    setTimeout(() => input.select(), 250);
  });
}

export function slider(label: string, min: number, max: number, value: number, oninput: (v: number) => void, step = 1, fmt?: (v: number) => string) {
  const out = h('span', { class: 'val' }, fmt ? fmt(value) : String(value));
  const input = h('input', { type: 'range', min, max, step, value, oninput: () => { const v = Number(input.value); out.textContent = fmt ? fmt(v) : String(v); oninput(v); } });
  return h('label', { class: 'slider' }, h('span', { class: 'lbl' }, label), input, out);
}

export function segmented<T extends string>(options: { value: T; label: string | Node }[], value: T, onchange: (v: T) => void) {
  const el = h('div', { class: 'seg', role: 'radiogroup' });
  const render = (v: T) => {
    el.replaceChildren(...options.map((o) => h('button', {
      type: 'button', role: 'radio', 'aria-checked': String(o.value === v), class: o.value === v ? 'on' : '',
      onclick: () => { render(o.value); onchange(o.value); },
    }, o.label)));
  };
  render(value);
  return el;
}

export const fmtBytes = (n: number) => n < 1024 ? `${n} B` : n < 1048576 ? `${(n / 1024).toFixed(0)} KB` : `${(n / 1048576).toFixed(1)} MB`;
