import fs from 'node:fs';
import path from 'node:path';
import { OUTBOX_DIR, HOST } from './paths.js';
import { now, all, one, run } from './db.js';
import { HttpError } from './http.js';

const RESEND_ENDPOINT = 'https://api.resend.com/emails';

/**
 * La bandeja es una herramienta de desarrollo: se decide por petición.
 * - REGALITOS_DEV_MAIL=0 la apaga siempre; =1 la fuerza (solo en local).
 * - Sin flag, se permite únicamente a quien llega desde loopback, así el
 *   servidor puede escuchar en la red (HOST=0.0.0.0) sin exponer los correos.
 */
export function devMailAllowed(req) {
  const flag = process.env.REGALITOS_DEV_MAIL;
  if (flag === '0') return false;
  if (flag === '1') return true;
  const remote = req?.socket?.remoteAddress;
  if (remote) {
    return remote === '127.0.0.1' || remote === '::1' || remote === '::ffff:127.0.0.1';
  }
  return HOST === '127.0.0.1' || HOST === 'localhost' || HOST === '::1';
}

function escapeHtml(value) {
  return String(value ?? '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

/** HTML por defecto, sobrio y escapado. */
export function htmlFromText(subject, body) {
  const paragraphs = body
    .split(/\n{2,}/)
    .map((block) => `<p style="margin:0 0 14px">${escapeHtml(block).replaceAll('\n', '<br>')}</p>`)
    .join('');
  return `<!doctype html><html lang="es"><body style="margin:0;padding:24px;background:#0f0b18;color:#f4f1fb;font-family:system-ui,-apple-system,'Segoe UI',sans-serif">
  <div style="max-width:520px;margin:0 auto;background:rgba(255,255,255,.06);border:1px solid rgba(255,255,255,.12);border-radius:20px;padding:28px">
    <h1 style="font-size:20px;margin:0 0 18px">${escapeHtml(subject)}</h1>
    ${paragraphs}
    <p style="margin:22px 0 0;font-size:12px;color:#a99fc4">Enviado por Regalitos</p>
  </div>
</body></html>`;
}

/**
 * Envía (o al menos registra) un correo.
 * Siempre queda en la bandeja local; si hay RESEND_API_KEY además sale por Resend.
 */
export async function sendMail({ to, subject, text, html, roomId = null }) {
  const sentAt = now();
  const body = text ?? '';
  const htmlBody = html || htmlFromText(subject, body);

  let file = null;
  try {
    fs.mkdirSync(OUTBOX_DIR, { recursive: true });
    const stamp = sentAt.replace(/[:.]/g, '-');
    file = path.join(OUTBOX_DIR, `${stamp}-${Math.random().toString(36).slice(2, 8)}.json`);
  } catch {
    // En un entorno serverless el filesystem es de solo lectura: el correo igual queda en la tabla.
  }

  let provider = 'outbox';
  if (process.env.RESEND_API_KEY) {
    try {
      const res = await fetch(RESEND_ENDPOINT, {
        method: 'POST',
        headers: {
          authorization: `Bearer ${process.env.RESEND_API_KEY}`,
          'content-type': 'application/json',
        },
        body: JSON.stringify({
          from: process.env.RESEND_FROM || 'Regalitos <onboarding@resend.dev>',
          to: [to],
          subject,
          text: body,
          html: htmlBody,
        }),
      });
      if (!res.ok) throw new Error(`Resend ${res.status}: ${await res.text()}`);
      provider = 'resend';
    } catch (err) {
      console.warn('[mail] Resend falló, queda solo en la bandeja local:', err.message);
    }
  }

  if (file) {
    try {
      fs.writeFileSync(file, JSON.stringify({ to, subject, text: body, html: htmlBody, sentAt, provider }, null, 2));
    } catch {
      /* idem: sin disco, solo base de datos */
    }
  }
  await run(
    'INSERT INTO outbox (room_id, recipient, subject, body, sent_at, provider) VALUES (?, ?, ?, ?, ?, ?)',
    [roomId, to, subject, body, sentAt, provider],
  );
  return { provider };
}

/* ---------- bandeja de desarrollo (solo desde loopback; ver devMailAllowed) ---------- */
export const mailRoutes = [
  {
    method: 'GET',
    path: '/api/dev/mail',
    async handler(ctx) {
      if (!devMailAllowed(ctx.req)) throw new HttpError(404, 'not_found', 'Ruta inexistente');
      const rows = await all('SELECT id, recipient, subject, sent_at, provider FROM outbox ORDER BY id DESC LIMIT 50');
      return { count: rows.length, mail: rows };
    },
  },
  {
    method: 'GET',
    path: '/api/dev/mail/:id',
    async handler(ctx) {
      if (!devMailAllowed(ctx.req)) throw new HttpError(404, 'not_found', 'Ruta inexistente');
      const id = Number(ctx.params.id);
      if (!Number.isInteger(id) || id <= 0) throw new HttpError(404, 'mail_not_found', 'Ese correo no existe');
      const row = await one('SELECT * FROM outbox WHERE id = ?', [id]);
      if (!row) throw new HttpError(404, 'mail_not_found', 'Ese correo no existe');
      return { mail: row };
    },
  },
  {
    method: 'DELETE',
    path: '/api/dev/mail',
    async handler(ctx) {
      if (!devMailAllowed(ctx.req)) throw new HttpError(404, 'not_found', 'Ruta inexistente');
      await run('DELETE FROM outbox');
      if (fs.existsSync(OUTBOX_DIR)) {
        for (const name of fs.readdirSync(OUTBOX_DIR)) {
          if (name.endsWith('.json')) fs.rmSync(path.join(OUTBOX_DIR, name), { force: true });
        }
      }
      return { ok: true };
    },
  },
];
