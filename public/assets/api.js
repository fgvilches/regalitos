/** Utilidades compartidas del frontend. */

export class ApiError extends Error {
  constructor(status, code, message, details) {
    super(message);
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

export async function api(path, { method = 'GET', body } = {}) {
  let res;
  try {
    res = await fetch(path, {
      method,
      headers: body === undefined ? {} : { 'content-type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  } catch {
    throw new ApiError(0, 'network', 'Sin conexión. Revisa tu red e intenta de nuevo.');
  }
  let data = null;
  try {
    data = await res.json();
  } catch {
    data = null;
  }
  if (!res.ok) {
    const err = data?.error || {};
    throw new ApiError(res.status, err.code || 'http_error', err.message || 'No se pudo completar', err.details);
  }
  return data;
}

let toastHost = null;

export function toast(message, ms = 2600) {
  if (!toastHost) {
    toastHost = document.createElement('div');
    toastHost.className = 'toasts';
    toastHost.setAttribute('role', 'status');
    toastHost.setAttribute('aria-live', 'polite');
    toastHost.setAttribute('aria-atomic', 'true');
    document.body.append(toastHost);
  }
  const node = document.createElement('div');
  node.className = 'toast';
  node.textContent = message;
  toastHost.append(node);
  setTimeout(() => {
    node.style.opacity = '0';
    node.style.transition = 'opacity .25s ease';
    setTimeout(() => node.remove(), 250);
  }, ms);
}

export function showError(container, message) {
  if (!container) return;
  container.textContent = message || '';
  container.hidden = !message;
}

export function initials(name) {
  return String(name || '')
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((part) => part[0].toUpperCase())
    .join('');
}

export function el(tag, props = {}, children = []) {
  const node = document.createElement(tag);
  for (const [key, value] of Object.entries(props)) {
    if (value === undefined || value === null || value === false) continue;
    if (key === 'class') node.className = value;
    else if (key === 'text') node.textContent = value;
    else if (key === 'dataset') Object.assign(node.dataset, value);
    else if (key.startsWith('on') && typeof value === 'function') node.addEventListener(key.slice(2).toLowerCase(), value);
    else if (key in node && key !== 'list') node[key] = value;
    else node.setAttribute(key, value);
  }
  for (const child of [].concat(children)) {
    if (child === null || child === undefined || child === false) continue;
    node.append(typeof child === 'string' ? document.createTextNode(child) : child);
  }
  return node;
}

export function safeUrl(value) {
  if (!value) return null;
  try {
    const url = new URL(value, location.origin);
    return url.protocol === 'http:' || url.protocol === 'https:' ? url.toString() : null;
  } catch {
    return null;
  }
}

export async function copyText(text) {
  const previousFocus = document.activeElement;
  if (navigator.clipboard?.writeText) {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch {
      /* Continúa con el fallback para navegadores sin permiso. */
    }
  }
  const field = document.createElement('textarea');
  field.value = text;
  field.setAttribute('readonly', '');
  field.style.position = 'fixed';
  field.style.top = '0';
  field.style.left = '-9999px';
  document.body.append(field);
  field.select();
  field.setSelectionRange(0, field.value.length);
  let copied = false;
  try {
    copied = document.execCommand('copy');
  } catch {
    copied = false;
  }
  field.remove();
  if (previousFocus instanceof HTMLElement) previousFocus.focus({ preventScroll: true });
  return copied;
}

export function relativeTime(iso) {
  if (!iso) return '';
  const diff = Date.now() - new Date(iso).getTime();
  const min = Math.round(diff / 60000);
  if (min < 1) return 'recién';
  if (min < 60) return `hace ${min} min`;
  const h = Math.round(min / 60);
  if (h < 24) return `hace ${h} h`;
  const d = Math.round(h / 24);
  return `hace ${d} d`;
}

/**
 * Muestra el código de acceso una sola vez, con copiar y confirmación.
 * `onClose` corre cuando la persona cierra el diálogo.
 */
export function showAccessCode(code, { title = 'Guarda tu código de acceso', onClose } = {}) {
  const dlg = document.createElement('dialog');
  dlg.className = 'code-dialog';

  const h = document.createElement('h2');
  h.textContent = title;
  const p = document.createElement('p');
  p.className = 'hint';
  p.textContent = 'Con este código vuelves a entrar desde cualquier dispositivo, aunque borres las cookies. No lo compartas: es tu identidad en la sala.';
  const out = document.createElement('output');
  out.className = 'access-code';
  out.textContent = code;
  out.setAttribute('aria-label', 'Tu código de acceso');

  const actions = document.createElement('div');
  actions.className = 'row';
  const copy = document.createElement('button');
  copy.type = 'button';
  copy.className = 'btn btn-primary';
  copy.textContent = 'Copiar';
  copy.onclick = async () => {
    try {
      await navigator.clipboard.writeText(code);
      copy.textContent = 'Copiado';
      setTimeout(() => { copy.textContent = 'Copiar'; }, 1600);
    } catch {
      const range = document.createRange();
      range.selectNodeContents(out);
      const sel = getSelection();
      sel.removeAllRanges();
      sel.addRange(range);
      toast('Copia el código seleccionado');
    }
  };
  let done = false;
  const finish = () => {
    if (done) return;
    done = true;
    dlg.close();
    dlg.remove();
    if (onClose) onClose();
  };
  const close = document.createElement('button');
  close.type = 'button';
  close.className = 'btn btn-ghost';
  close.textContent = 'Ya lo guardé';
  close.onclick = finish;

  actions.append(copy, close);
  dlg.append(h, p, out, actions);
  // En algunos Chromium el evento `close` no llega: cerramos y avisamos a mano.
  dlg.addEventListener('cancel', (event) => { event.preventDefault(); finish(); });
  dlg.addEventListener('close', () => dlg.remove());
  document.body.append(dlg);
  dlg.showModal();
  return dlg;
}

/** Campo oculto de código de acceso: se revela cuando el servidor lo pide. */
export function revealCodeField(form) {
  const row = form.querySelector('[data-code-row]');
  const input = form.elements.accessCode;
  if (!row || !input) return;
  row.hidden = false;
  input.focus();
}
