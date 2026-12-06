import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import * as db from './db.js';
import { Router } from './router.js';
import {
  HttpError,
  sendJson,
  sendError,
  readJson,
  parseCookies,
  setCookie,
  clearCookie,
  text,
  email as parseEmail,
} from './http.js';
import { createSession, sessionParticipant, destroySession, SESSION_COOKIE } from './auth.js';
import { createRoom, getRoomByCode, joinRoom, roomPayload, roomSummary, participantPublic, rotateAccessCode } from './rooms.js';
import { listRoutes, listRoomData } from './gifts.js';
import { secretRoutes } from './secret.js';
import { mailRoutes, devMailAllowed } from './mail.js';
import { PUBLIC_DIR, DATA_DIR, PORT, HOST, BASE_URL } from './paths.js';

if (!db.isPostgres) fs.mkdirSync(DATA_DIR, { recursive: true });
await db.initDb();
const router = new Router();

/* ---------- rutas base ---------- */

router.get('/api/health', () => ({ ok: true, now: new Date().toISOString() }));

router.post('/api/rooms', async (ctx) => {
  const mode = text(ctx.body.mode, { max: 20, field: 'modo' });
  const name = text(ctx.body.name, { max: 80, field: 'nombre de la sala' });
  const hostName = text(ctx.body.hostName, { max: 80, field: 'tu nombre', required: false });
  const hostEmail = parseEmail(ctx.body.hostEmail, { field: 'tu correo', required: false });
  if (mode === 'secreto' && !hostEmail) {
    throw new HttpError(422, 'host_required', 'El amigo secreto necesita el correo del anfitrión para poder sortear');
  }
  const room = await createRoom({ mode, name, hostName, hostEmail });

  // Con correo del host, la sala nace con el anfitrión dentro y su sesión abierta.
  let host = null;
  let accessCode;
  if (hostEmail) {
    const joined = await joinRoom(room, { name: hostName || 'Anfitrión', email: hostEmail });
    await db.run('UPDATE participants SET is_host = 1 WHERE id = ?', [joined.participant.id]);
    host = await db.one('SELECT * FROM participants WHERE id = ?', [joined.participant.id]);
    accessCode = joined.accessCode;
    setCookie(ctx.res, SESSION_COOKIE, await createSession(host.id));
  }
  const payload = await roomPayload(room, host, ctx.baseUrl);
  sendJson(ctx.res, 201, accessCode ? { ...payload, accessCode } : payload);
});

router.post('/api/rooms/:code/join', async (ctx) => {
  const name = text(ctx.body.name, { max: 80, field: 'nombre' });
  const mail = parseEmail(ctx.body.email);
  const accessCode = text(ctx.body.accessCode, { max: 32, field: 'código de acceso', required: false });
  const room = await getRoomByCode(ctx.params.code);
  const { participant, accessCode: issued } = await joinRoom(room, { name, email: mail, accessCode }, ctx.me);
  const token = await createSession(participant.id);
  setCookie(ctx.res, SESSION_COOKIE, token);
  const fresh = await db.one('SELECT * FROM rooms WHERE id = ?', [room.id]);
  const payload = await roomPayload(fresh, participant, ctx.baseUrl);
  sendJson(ctx.res, 200, issued ? { ...payload, accessCode: issued } : payload);
});

router.post('/api/me/code', async (ctx) => {
  if (!ctx.me) throw new HttpError(401, 'no_session', 'Necesitas entrar primero');
  const accessCode = await rotateAccessCode(ctx.me.id, { keepToken: ctx.token });
  sendJson(ctx.res, 200, { accessCode });
});

router.post('/api/rooms/:code/participants/:id/code', async (ctx) => {
  if (!ctx.me) throw new HttpError(401, 'no_session', 'Necesitas entrar primero');
  const room = await getRoomByCode(ctx.params.code);
  if (ctx.me.room_id !== room.id) throw new HttpError(403, 'not_member', 'No estás en esta sala');
  if (!ctx.me.is_host) throw new HttpError(403, 'not_host', 'Solo el anfitrión puede regenerar códigos');
  const target = await db.one('SELECT * FROM participants WHERE id = ? AND room_id = ?', [Number(ctx.params.id), room.id]);
  if (!target) throw new HttpError(404, 'participant_not_found', 'Esa persona no está en la sala');
  const accessCode = await rotateAccessCode(target.id, { keepToken: target.id === ctx.me.id ? ctx.token : null });
  sendJson(ctx.res, 200, { accessCode, participant: participantPublic(target) });
});

router.get('/api/rooms/:code', async (ctx) => {
  const room = await getRoomByCode(ctx.params.code);
  const me = ctx.me && ctx.me.room_id === room.id ? ctx.me : null;
  sendJson(ctx.res, 200, await roomPayload(room, me, ctx.baseUrl));
});

router.post('/api/logout', async (ctx) => {
  await destroySession(ctx.token);
  clearCookie(ctx.res, SESSION_COOKIE);
  sendJson(ctx.res, 200, { ok: true });
});

router.get('/api/me', async (ctx) => {
  if (!ctx.me) return { me: null, rooms: [] };
  const rooms = await db.all(
    `SELECT r.code, r.name, r.mode FROM participants p
     JOIN rooms r ON r.id = p.room_id
     WHERE p.email = ? ORDER BY r.created_at DESC`,
    [ctx.me.email],
  );
  return { me: { id: ctx.me.id, name: ctx.me.name, email: ctx.me.email }, rooms };
});

/* ---------- rutas de módulos ---------- */
for (const route of listRoutes) router.add(route.method, route.path, route.handler);
for (const route of secretRoutes) router.add(route.method, route.path, route.handler);
for (const route of mailRoutes) router.add(route.method, route.path, route.handler);

/* ---------- estáticos ---------- */
const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.json': 'application/json; charset=utf-8',
  '.woff2': 'font/woff2',
};

function serveFile(res, file, status = 200) {
  fs.readFile(file, (err, buf) => {
    if (err) {
      res.writeHead(404, { 'content-type': 'text/plain; charset=utf-8' });
      res.end('No encontrado');
      return;
    }
    res.writeHead(status, {
      'content-type': MIME[path.extname(file)] || 'application/octet-stream',
      'cache-control': 'no-cache',
    });
    res.end(buf);
  });
}

function serveStatic(req, res, pathname) {
  if (pathname === '/' || pathname === '/index.html') {
    return serveFile(res, path.join(PUBLIC_DIR, 'index.html'));
  }
  if (/^\/s\/[A-Za-z0-9]{4,12}$/.test(pathname)) {
    return serveFile(res, path.join(PUBLIC_DIR, 'room.html'));
  }
  if (pathname === '/dev/mail') {
    if (!devMailAllowed(req)) return sendError(res, 404, 'not_found', 'Ruta inexistente');
    return serveFile(res, path.join(PUBLIC_DIR, 'mail.html'));
  }
  const file = path.join(PUBLIC_DIR, pathname.replace(/^\/+/, ''));
  if (!file.startsWith(PUBLIC_DIR)) {
    sendError(res, 403, 'forbidden', 'Ruta inválida');
    return undefined;
  }
  return serveFile(res, file);
}

/* ---------- handler (compartido por el servidor local y las funciones) ---------- */
export async function handle(req, res) {

  const url = new URL(req.url, BASE_URL);
  const pathname = url.pathname;

  if (!pathname.startsWith('/api/') && pathname !== '/dev/mail') {
    if (req.method !== 'GET' && req.method !== 'HEAD') {
      sendError(res, 405, 'method_not_allowed', 'Método no permitido');
      return;
    }
    serveStatic(req, res, pathname);
    return;
  }

  try {
    let matched;
    try {
      matched = router.match(req.method === 'HEAD' ? 'GET' : req.method, pathname);
    } catch (err) {
      if (err instanceof URIError) {
        sendError(res, 404, 'not_found', 'Ruta inexistente');
        return;
      }
      throw err;
    }
    if (!matched) {
      sendError(res, 404, 'not_found', 'Ruta inexistente');
      return;
    }
    if (matched.methodNotAllowed) {
      sendError(res, 405, 'method_not_allowed', 'Método no permitido');
      return;
    }
    const cookies = parseCookies(req);
    const token = cookies[SESSION_COOKIE] || null;
    const me = await sessionParticipant(token);
    const body = await readJson(req);
    const ctx = {
      req,
      res,
      db,
      me,
      token,
      body,
      params: matched.params,
      query: url.searchParams,
      baseUrl: BASE_URL,
    };
    const result = await matched.handler(ctx);
    if (result && !res.writableEnded) sendJson(res, 200, result);
  } catch (err) {
    if (err instanceof HttpError) {
      sendError(res, err.status, err.code, err.message, err.details);
      return;
    }
    console.error('[error]', err);
    sendError(res, 500, 'internal_error', 'Algo salió mal');
  }

}
