import { now, all, one, run } from './db.js';
import { HttpError, sendJson, text, url, initials } from './http.js';

/** Carga un regalo con los datos de dueño y quien lo tomó. */
async function loadGift(id) {
  const giftId = Number(id);
  if (!Number.isInteger(giftId) || giftId <= 0) {
    throw new HttpError(404, 'gift_not_found', 'Ese regalo no existe');
  }
  const row = await one(
    `SELECT g.*,
            o.name AS owner_name,
            c.name AS claimer_name
     FROM gifts g
     JOIN participants o ON o.id = g.owner_id
     LEFT JOIN participants c ON c.id = g.claimed_by
     WHERE g.id = ?`,
    [giftId],
  );
  if (!row) throw new HttpError(404, 'gift_not_found', 'Ese regalo no existe');
  return row;
}

function toGift(row, me) {
  const claimed = Boolean(row.claimed_by);
  const claimedByMe = Boolean(me && row.claimed_by === me.id);
  return {
    id: row.id,
    title: row.title,
    notes: row.notes,
    imageUrl: row.image_url,
    buyUrl: row.buy_url,
    owner: { id: row.owner_id, name: row.owner_name, initials: initials(row.owner_name) },
    claimed,
    // Quién lo tomó solo se revela a quien lo tomó: para el resto es un estado anónimo.
    claimedBy: claimedByMe
      ? { id: row.claimed_by, name: row.claimer_name, initials: initials(row.claimer_name) }
      : null,
    claimedByMe,
    isMine: Boolean(me && row.owner_id === me.id),
    createdAt: row.created_at,
  };
}

function assertMember(room, me) {
  if (!me || me.room_id !== room.id) {
    throw new HttpError(403, 'not_joined', 'Primero únete a esta sala');
  }
}

function assertLista(room) {
  if (room.mode !== 'lista') {
    throw new HttpError(409, 'bad_mode', 'Esta sala es de amigo secreto');
  }
}

async function roomFromParam(code) {
  const room = await one('SELECT * FROM rooms WHERE code = ?', [String(code).toUpperCase()]);
  if (!room) throw new HttpError(404, 'room_not_found', 'Esa sala no existe');
  return room;
}

const fields = (body) => ({
  title: text(body.title, { max: 120, field: 'título' }),
  notes: text(body.notes, { max: 500, field: 'notas', required: false }),
  imageUrl: url(body.imageUrl, { field: 'imagen' }),
  buyUrl: url(body.buyUrl, { field: 'link de compra' }),
});

export const listRoutes = [
  {
    method: 'POST',
    path: '/api/rooms/:code/gifts',
    async handler(ctx) {
      const room = await roomFromParam(ctx.params.code);
      assertMember(room, ctx.me);
      assertLista(room);
      const data = fields(ctx.body);
      const info = await run(
        `INSERT INTO gifts (room_id, owner_id, title, notes, image_url, buy_url, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?) RETURNING id`,
        [room.id, ctx.me.id, data.title, data.notes, data.imageUrl, data.buyUrl, now()],
      );
      sendJson(ctx.res, 201, { gift: toGift(await loadGift(info.id), ctx.me) });
    },
  },
  {
    method: 'PATCH',
    path: '/api/gifts/:id',
    async handler(ctx) {
      const gift = await loadGift(ctx.params.id);
      if (!ctx.me || gift.owner_id !== ctx.me.id) {
        throw new HttpError(403, 'not_owner', 'Solo quien pidió el regalo puede editarlo');
      }
      const next = {
        title: ctx.body.title === undefined ? gift.title : text(ctx.body.title, { max: 120, field: 'título' }),
        notes: ctx.body.notes === undefined ? gift.notes : text(ctx.body.notes, { max: 500, field: 'notas', required: false }),
        imageUrl: ctx.body.imageUrl === undefined ? gift.image_url : url(ctx.body.imageUrl, { field: 'imagen' }),
        buyUrl: ctx.body.buyUrl === undefined ? gift.buy_url : url(ctx.body.buyUrl, { field: 'link de compra' }),
      };
      // Editar un regalo ya tomado lo libera: el que lo tomó puede haber visto otra versión.
      await run(
        `UPDATE gifts SET title = ?, notes = ?, image_url = ?, buy_url = ?,
                claimed_by = NULL, claimed_at = NULL
         WHERE id = ?`,
        [next.title, next.notes, next.imageUrl, next.buyUrl, gift.id],
      );
      sendJson(ctx.res, 200, { gift: toGift(await loadGift(gift.id), ctx.me) });
    },
  },
  {
    method: 'DELETE',
    path: '/api/gifts/:id',
    async handler(ctx) {
      const gift = await loadGift(ctx.params.id);
      if (!ctx.me || gift.owner_id !== ctx.me.id) {
        throw new HttpError(403, 'not_owner', 'Solo quien pidió el regalo puede borrarlo');
      }
      await run('DELETE FROM gifts WHERE id = ?', [gift.id]);
      sendJson(ctx.res, 200, { ok: true });
    },
  },
  {
    method: 'POST',
    path: '/api/gifts/:id/claim',
    async handler(ctx) {
      const gift = await loadGift(ctx.params.id);
      if (!ctx.me) throw new HttpError(403, 'not_joined', 'Primero únete a esta sala');
      if (gift.owner_id === ctx.me.id) {
        throw new HttpError(422, 'own_gift', 'No puedes tomarte un regalo de tu propia lista');
      }
      const room = await one('SELECT * FROM rooms WHERE id = ?', [gift.room_id]);
      assertMember(room, ctx.me);
      assertLista(room);
      if (gift.claimed_by && gift.claimed_by !== ctx.me.id) {
        throw new HttpError(409, 'already_claimed', 'Ese regalo ya lo tomó otra persona');
      }
      if (!gift.claimed_by) {
        const info = await run(
          'UPDATE gifts SET claimed_by = ?, claimed_at = ? WHERE id = ? AND claimed_by IS NULL',
          [ctx.me.id, now(), gift.id],
        );
        if (info.changes === 0) {
          const fresh = await loadGift(gift.id);
          if (fresh.claimed_by !== ctx.me.id) {
            throw new HttpError(409, 'already_claimed', 'Ese regalo ya lo tomó otra persona');
          }
        }
      }
      sendJson(ctx.res, 200, { gift: toGift(await loadGift(gift.id), ctx.me) });
    },
  },
  {
    method: 'POST',
    path: '/api/gifts/:id/release',
    async handler(ctx) {
      const gift = await loadGift(ctx.params.id);
      if (!ctx.me || gift.claimed_by !== ctx.me.id) {
        throw new HttpError(403, 'not_claimed_by_me', 'Solo quien lo tomó puede soltarlo');
      }
      const info = await run(
        'UPDATE gifts SET claimed_by = NULL, claimed_at = NULL WHERE id = ? AND claimed_by = ?',
        [gift.id, ctx.me.id],
      );
      if (info.changes === 0) {
        const fresh = await loadGift(gift.id);
        if (fresh.claimed_by !== ctx.me.id) {
          throw new HttpError(403, 'not_claimed_by_me', 'Solo quien lo tomó puede soltarlo');
        }
      }
      sendJson(ctx.res, 200, { gift: toGift(await loadGift(gift.id), ctx.me) });
    },
  },
];

export async function listRoomData(room, me) {
  const participants = await all(
    `SELECT p.*,
            (SELECT COUNT(*) FROM gifts g WHERE g.owner_id = p.id) AS gift_count
     FROM participants p
     WHERE p.room_id = ?
     ORDER BY p.is_host DESC, p.joined_at ASC`,
    [room.id],
  );

  const gifts = await all(
    `SELECT g.*, o.name AS owner_name, c.name AS claimer_name
     FROM gifts g
     JOIN participants o ON o.id = g.owner_id
     LEFT JOIN participants c ON c.id = g.claimed_by
     WHERE g.room_id = ?
     ORDER BY g.owner_id ASC, g.created_at ASC, g.id ASC`,
    [room.id],
  );

  return {
    participants: participants.map((p) => ({
      id: p.id,
      name: p.name,
      initials: initials(p.name),
      isHost: Boolean(p.is_host),
      giftCount: Number(p.gift_count),
    })),
    gifts: gifts.map((g) => toGift(g, me)),
  };
}
