import { now, newToken, one, run } from './db.js';

export const SESSION_COOKIE = 'reg_session';
const SESSION_DAYS = 120;

export async function createSession(participantId) {
  const token = newToken();
  const created = new Date();
  const expires = new Date(created.getTime() + SESSION_DAYS * 86_400_000);
  await run(
    'INSERT INTO sessions (token, participant_id, created_at, expires_at) VALUES (?, ?, ?, ?)',
    [token, participantId, created.toISOString(), expires.toISOString()],
  );
  return token;
}

export async function sessionParticipant(token) {
  if (!token) return null;
  const row = await one(
    `SELECT p.*, s.expires_at FROM sessions s
     JOIN participants p ON p.id = s.participant_id
     WHERE s.token = ?`,
    [token],
  );
  if (!row) return null;
  if (new Date(row.expires_at).getTime() < Date.now()) {
    await run('DELETE FROM sessions WHERE token = ?', [token]);
    return null;
  }
  // Limpieza oportunista: 1 de cada 50 lecturas purga las sesiones vencidas.
  if (Math.random() < 0.02) purgeExpiredSessions().catch(() => {});
  return row;
}

export async function destroySession(token) {
  if (token) await run('DELETE FROM sessions WHERE token = ?', [token]);
}

export async function purgeExpiredSessions() {
  await run('DELETE FROM sessions WHERE expires_at < ?', [now()]);
}
