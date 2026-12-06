import { now, newCode, one, run, tx, lockRow } from './db.js';
import { HttpError, initials } from './http.js';
import { listRoomData } from './gifts.js';
import { secretRoomData } from './secret.js';
import { makeAccessCode, hashAccessCode, verifyAccessCode, MAX_CODE_ATTEMPTS, CODE_LOCK_MS } from './access.js';

export const MODES = new Set(['lista', 'secreto']);

export async function getRoomByCode(code) {
  if (!code) throw new HttpError(404, 'room_not_found', 'Sala inexistente');
  const room = await one('SELECT * FROM rooms WHERE code = ?', [String(code).toUpperCase()]);
  if (!room) throw new HttpError(404, 'room_not_found', 'Esa sala no existe');
  return room;
}

export async function createRoom({ mode, name, hostName, hostEmail }) {
  if (!MODES.has(mode)) throw new HttpError(422, 'bad_mode', 'Modo inválido');
  const code = newCode();
  const created = now();
  const info = await run(
    `INSERT INTO rooms (code, mode, name, host_name, host_email, status, created_at)
     VALUES (?, ?, ?, ?, ?, 'open', ?) RETURNING id`,
    [code, mode, name, hostName || null, hostEmail || null, created],
  );
  return one('SELECT * FROM rooms WHERE id = ?', [info.id]);
}

export async function joinRoom(room, { name, email, accessCode }, me = null) {
  const attempt = async (t) => {
    const current = await t.one(`SELECT * FROM rooms WHERE id = ?${lockRow}`, [room.id]);
    if (!current) throw new HttpError(404, 'room_not_found', 'Esa sala no existe');
    const existing = await t.one(
      'SELECT * FROM participants WHERE room_id = ? AND lower(email) = lower(?)',
      [room.id, email],
    );

    if (existing) {
      const sameSession = Boolean(me && me.id === existing.id);
      if (!sameSession) {
        if (existing.locked_until && Date.parse(existing.locked_until) > Date.now()) {
          throw new HttpError(
            429,
            'code_locked',
            'Demasiados intentos fallidos. Espera 15 minutos o pide al anfitrión un código nuevo.',
          );
        }
        if (!accessCode) {
          throw new HttpError(
            409,
            'code_required',
            'Ese correo ya está en la sala. Ingresa tu código de acceso para volver a entrar.',
          );
        }
        if (!(await verifyAccessCode(accessCode, existing))) {
          // El contador se escribe fuera de la transacción: lanzar aquí haría rollback.
          throw new HttpError(401, 'bad_code', 'Código incorrecto.', {
            participantId: existing.id,
            failures: Number(existing.failed_attempts || 0) + 1,
          });
        }
        await t.run('UPDATE participants SET failed_attempts = 0, locked_until = NULL WHERE id = ?', [existing.id]);
      }
      const patchName = name && name !== existing.name ? name : null;
      if (patchName) {
        await t.run('UPDATE participants SET name = ? WHERE id = ?', [patchName, existing.id]);
        existing.name = patchName;
      }
      return { participant: existing };
    }

    if (current.status === 'drawn' && current.mode === 'secreto') {
      throw new HttpError(409, 'room_closed', 'El sorteo ya se hizo: esta sala no acepta más gente');
    }

    const code = makeAccessCode();
    const { hash, salt } = await hashAccessCode(code);
    const info = await t.run(
      `INSERT INTO participants (room_id, name, email, is_host, joined_at, code_hash, code_salt)
       VALUES (?, ?, ?, 0, ?, ?, ?) RETURNING id`,
      [room.id, name, email, now(), hash, salt],
    );
    const participant = await t.one('SELECT * FROM participants WHERE id = ?', [info.id]);
    // El código en claro viaja una sola vez: acá y nunca más.
    return { participant, accessCode: code };
  };

  try {
    return await tx(attempt);
  } catch (err) {
    if (err?.code === '23505') {
      // Otra transacción ganó la carrera por el mismo correo: el reintento la ve.
      return tx(attempt);
    }
    if (err?.code === 'bad_code' && err.details?.participantId) {
      const failures = err.details.failures;
      const lockedUntil = failures >= MAX_CODE_ATTEMPTS
        ? new Date(Date.now() + CODE_LOCK_MS).toISOString()
        : null;
      await run(
        'UPDATE participants SET failed_attempts = ?, locked_until = ? WHERE id = ?',
        [failures, lockedUntil, err.details.participantId],
      );
      if (lockedUntil) {
        throw new HttpError(429, 'code_locked', 'Demasiados intentos fallidos. Espera 15 minutos o pide al anfitrión un código nuevo.');
      }
    }
    throw err;
  }
}

/** Código nuevo para un participante; revoca sus sesiones salvo la actual. */
export async function rotateAccessCode(participantId, { keepToken = null } = {}) {
  const code = makeAccessCode();
  const { hash, salt } = await hashAccessCode(code);
  await run(
    'UPDATE participants SET code_hash = ?, code_salt = ?, failed_attempts = 0, locked_until = NULL WHERE id = ?',
    [hash, salt, participantId],
  );
  if (keepToken) {
    await run('DELETE FROM sessions WHERE participant_id = ? AND token <> ?', [participantId, keepToken]);
  } else {
    await run('DELETE FROM sessions WHERE participant_id = ?', [participantId]);
  }
  return code;
}

export function participantPublic(row) {
  return {
    id: row.id,
    name: row.name,
    initials: initials(row.name),
    isHost: Boolean(row.is_host),
  };
}

export function roomSummary(room, baseUrl) {
  return {
    code: room.code,
    mode: room.mode,
    name: room.name,
    status: room.status,
    hostName: room.host_name,
    createdAt: room.created_at,
    drawnAt: room.drawn_at,
    url: `${baseUrl}/s/${room.code}`,
  };
}

export async function roomPayload(room, me, baseUrl) {
  const data = room.mode === 'lista'
    ? await listRoomData(room, me)
    : await secretRoomData(room, me);
  return {
    room: roomSummary(room, baseUrl),
    me: me ? { ...participantPublic(me), email: me.email } : null,
    participants: data.participants,
    ...(room.mode === 'lista' ? { gifts: data.gifts } : { wish: data.wish, draw: data.draw }),
  };
}

export async function deleteParticipantGifts(participantId) {
  await run('DELETE FROM gifts WHERE owner_id = ?', [participantId]);
  await run('DELETE FROM wish_items WHERE participant_id = ?', [participantId]);
}
