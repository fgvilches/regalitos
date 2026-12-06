const MAX_BODY = 1_000_000;

export class HttpError extends Error {
  constructor(status, code, message, details = undefined) {
    super(message);
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

export function sendJson(res, status, payload) {
  const body = JSON.stringify(payload);
  res.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'content-length': Buffer.byteLength(body),
    'cache-control': 'no-store',
  });
  res.end(body);
}

export function sendError(res, status, code, message, details) {
  const payload = { error: { code, message } };
  if (details !== undefined) payload.error.details = details;
  sendJson(res, status, payload);
}

export async function readJson(req) {
  if (req.method === 'GET' || req.method === 'HEAD') return {};
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > MAX_BODY) throw new HttpError(413, 'body_too_large', 'El cuerpo supera 1 MB');
    chunks.push(chunk);
  }
  if (!chunks.length) return {};
  const raw = Buffer.concat(chunks).toString('utf8').trim();
  if (!raw) return {};
  try {
    const parsed = JSON.parse(raw);
    if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) {
      throw new HttpError(400, 'bad_body', 'Se esperaba un objeto JSON');
    }
    return parsed;
  } catch (err) {
    if (err instanceof HttpError) throw err;
    throw new HttpError(400, 'bad_json', 'JSON inválido');
  }
}

export function parseCookies(req) {
  const header = req.headers.cookie || '';
  const out = Object.create(null);
  for (const part of header.split(';')) {
    const i = part.indexOf('=');
    if (i === -1) continue;
    try {
      out[part.slice(0, i).trim()] = decodeURIComponent(part.slice(i + 1).trim());
    } catch {
      // Una cookie malformada no debe convertir la petición en un 500.
    }
  }
  return out;
}

export function setCookie(res, name, value, { maxAge = 60 * 60 * 24 * 120, path = '/' } = {}) {
  const prev = res.getHeader('set-cookie');
  // En producción (HTTPS) la cookie no debe viajar por HTTP: Secure obligatorio.
  const secure = process.env.VERCEL || process.env.RENDER || process.env.COOKIE_SECURE === '1' ? '; Secure' : '';
  const cookie = `${name}=${encodeURIComponent(value)}; Path=${path}; Max-Age=${maxAge}; HttpOnly; SameSite=Lax${secure}`;
  res.setHeader('set-cookie', prev ? [].concat(prev, cookie) : [cookie]);
}

export function clearCookie(res, name) {
  setCookie(res, name, '', { maxAge: 0 });
}

export function text(value, { max = 200, field = 'campo', required = true } = {}) {
  if (value === undefined || value === null) {
    if (!required) return null;
    throw new HttpError(422, 'missing_field', `Falta ${field}`);
  }
  if (typeof value !== 'string') throw new HttpError(422, 'bad_field', `${field} debe ser texto`);
  const trimmed = value.trim();
  if (!trimmed && required) throw new HttpError(422, 'missing_field', `Falta ${field}`);
  if (trimmed.length > max) throw new HttpError(422, 'too_long', `${field} supera ${max} caracteres`);
  return trimmed || null;
}

export function url(value, { field = 'link', required = false } = {}) {
  const raw = text(value, { max: 1000, field, required });
  if (!raw) return null;
  let parsed;
  try {
    parsed = new URL(raw);
  } catch {
    throw new HttpError(422, 'bad_url', `${field} no es una URL válida`);
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new HttpError(422, 'bad_url', `${field} debe empezar con http(s)://`);
  }
  return parsed.toString();
}

export function email(value, { field = 'correo', required = true } = {}) {
  const raw = text(value, { max: 200, field, required });
  if (!raw) return null;
  const emailPattern = /^[a-z0-9!#$%&'*+/=?^_`{|}~-]+(?:\.[a-z0-9!#$%&'*+/=?^_`{|}~-]+)*@(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,}$/i;
  if (!emailPattern.test(raw) || raw.includes('..')) {
    throw new HttpError(422, 'bad_email', `${field} no parece un correo válido`);
  }
  return raw.toLowerCase();
}

export function initials(name) {
  return name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((p) => p[0].toUpperCase())
    .join('');
}
