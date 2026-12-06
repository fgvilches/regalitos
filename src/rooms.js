import { now, newCode, one, run, tx, lockRow } from './db.js';
import { HttpError, initials } from './http.js';
import { listRoomData } from './gifts.js';
import { secretRoomData } from './secret.js';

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

export async function joinRoom(room, { name, email }, me = null) {
  try {
    return await tx(async (t) => {
      const current = await t.one(`SELECT * FROM rooms WHERE id = ?${lockRow}`, [room.id]);
      if (!current) throw new HttpError(404, 'room_not_found', 'Esa sala no existe');
      const existing = await t.one(
        'SELECT * FROM participants WHERE room_id = ? AND lower(email) = lower(?)',
        [room.id, email],
      );
      if (existing) {
        // El correo no prueba identidad: solo la sesión que ya existe puede volver a entrar.
        if (!me || me.id !== existing.id) {
          throw new HttpError(
            409,
            'email_in_use',
            'Ese correo ya está en la sala. Entra desde el navegador donde te uniste, o usa otro correo.',
          );
        }
        const patchName = name && name !== existing.name ? name : null;
        if (patchName) {
          await t.run('UPDATE participants SET name = ? WHERE id = ?', [patchName, existing.id]);
          existing.name = patchName;
        }
        return existing;
      }
      if (current.status === 'drawn' && current.mode === 'secreto') {
        throw new HttpError(409, 'room_closed', 'El sorteo ya se hizo: esta sala no acepta más gente');
      }
      const info = await t.run(
        `INSERT INTO participants (room_id, name, email, is_host, joined_at)
         VALUES (?, ?, ?, 0, ?) RETURNING id`,
        [room.id, name, email, now()],
      );
      return t.one('SELECT * FROM participants WHERE id = ?', [info.id]);
    });
  } catch (err) {
    if (err?.code !== '23505') throw err;
    // Otra transacción ganó la carrera: reintentamos y leemos su participante.
    return tx(async (t) => {
      const current = await t.one(`SELECT * FROM rooms WHERE id = ?${lockRow}`, [room.id]);
      if (!current) throw new HttpError(404, 'room_not_found', 'Esa sala no existe');
      const existing = await t.one(
        'SELECT * FROM participants WHERE room_id = ? AND lower(email) = lower(?)',
        [room.id, email],
      );
      if (!existing) throw err;
      if (!me || me.id !== existing.id) {
        throw new HttpError(409, 'email_in_use', 'Ese correo ya está en la sala. Entra desde el navegador donde te uniste, o usa otro correo.');
      }
      const patchName = name && name !== existing.name ? name : null;
      if (patchName) {
        await t.run('UPDATE participants SET name = ? WHERE id = ?', [patchName, existing.id]);
        existing.name = patchName;
      }
      return existing;
    });
  }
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
