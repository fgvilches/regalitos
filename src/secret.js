import crypto from 'node:crypto';
import { now, all, one, run, tx, lockRow } from './db.js';
import { HttpError, sendJson, text, url, initials } from './http.js';
import { sendMail } from './mail.js';

const MIN_PEOPLE = 3;
const MAX_WISH = 10;
const db = { all };

async function roomFromParam(code) {
  const room = await one('SELECT * FROM rooms WHERE code = ?', [String(code).toUpperCase()]);
  if (!room) throw new HttpError(404, 'room_not_found', 'Esa sala no existe');
  return room;
}

function assertSecreto(room) {
  if (room.mode !== 'secreto') throw new HttpError(409, 'bad_mode', 'Esta sala es de lista, no de amigo secreto');
}

async function wishItems(db, participantId) {
  const rows = await db.all(
    'SELECT * FROM wish_items WHERE participant_id = ? ORDER BY position ASC, id ASC',
    [participantId],
  );
  return rows.map((row) => ({
    id: row.id,
    title: row.title,
    notes: row.notes,
    imageUrl: row.image_url,
    buyUrl: row.buy_url,
    position: row.position,
  }));
}

async function people(db, room) {
  return db.all(
    'SELECT * FROM participants WHERE room_id = ? ORDER BY is_host DESC, joined_at ASC',
    [room.id],
  );
}

/** Derangement: nadie se saca a sí mismo y todos reciben exactamente a alguien distinto. */
export function derangement(ids, randomInt = crypto.randomInt) {
  if (ids.length < 2) throw new Error('Se necesitan al menos 2 personas para sortear');
  for (let attempt = 0; attempt < 500; attempt += 1) {
    const shuffled = [...ids];
    for (let i = shuffled.length - 1; i > 0; i -= 1) {
      const j = randomInt(i + 1);
      [shuffled[i], shuffled[j]] = [shuffled[j], shuffled[i]];
    }
    if (shuffled.every((value, index) => value !== ids[index])) return shuffled;
  }
  // Rotación garantizada: ids[i] regala a ids[i+1] (nunca a sí mismo).
  return ids.map((_, index) => ids[(index + 1) % ids.length]);
}

function mailBody(giverName, receiver, items, room) {
  const lines = [
    `Hola ${giverName},`,
    ``,
    `Te tocó regalarle a ${receiver.name} en «${room.name}».`,
    ``,
    `Estas son las ideas que dejó:`,
    ...items.map((item, index) => {
      const extra = [item.notes, item.buyUrl].filter(Boolean).join(' — ');
      return `${index + 1}. ${item.title}${extra ? ` (${extra})` : ''}`;
    }),
    ``,
    `Entra a la sala para ver los detalles: /s/${room.code}`,
    ``,
    `Felices regalos.`,
  ];
  return lines.join('\n');
}

export const secretRoutes = [
  {
    method: 'PUT',
    path: '/api/rooms/:code/wishlist',
    async handler(ctx) {
      const room = await roomFromParam(ctx.params.code);
      assertSecreto(room);
      if (!ctx.me || ctx.me.room_id !== room.id) {
        throw new HttpError(403, 'not_joined', 'Primero únete a esta sala');
      }
      if (room.status === 'drawn') {
        throw new HttpError(409, 'already_drawn', 'El sorteo ya se hizo: la lista quedó cerrada');
      }
      const raw = ctx.body.items;
      if (!Array.isArray(raw)) throw new HttpError(422, 'bad_field', 'items debe ser una lista');
      if (raw.length === 0) throw new HttpError(422, 'missing_wishlist', 'Agrega al menos un regalo');
      if (raw.length > MAX_WISH) {
        throw new HttpError(422, 'too_many_items', `Máximo ${MAX_WISH} regalos por persona`);
      }
      const items = raw.map((item, index) => ({
        title: text(item?.title, { max: 120, field: `título del regalo ${index + 1}` }),
        notes: text(item?.notes, { max: 500, field: `nota ${index + 1}`, required: false }),
        imageUrl: url(item?.imageUrl, { field: `imagen ${index + 1}` }),
        buyUrl: url(item?.buyUrl, { field: `link ${index + 1}` }),
        position: index,
      }));

      await tx(async (t) => {
        const current = await t.one(`SELECT status FROM rooms WHERE id = ?${lockRow}`, [room.id]);
        if (!current) throw new HttpError(404, 'room_not_found', 'Esa sala no existe');
        if (current.status === 'drawn') {
          throw new HttpError(409, 'already_drawn', 'El sorteo ya se hizo: la lista quedó cerrada');
        }
        await t.run('DELETE FROM wish_items WHERE participant_id = ?', [ctx.me.id]);
        for (const item of items) {
          await t.run(
            `INSERT INTO wish_items (room_id, participant_id, title, notes, image_url, buy_url, position, created_at)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
            [room.id, ctx.me.id, item.title, item.notes, item.imageUrl, item.buyUrl, item.position, now()],
          );
        }
      });
      sendJson(ctx.res, 200, { wish: await wishItems(db, ctx.me.id) });
    },
  },
  {
    method: 'POST',
    path: '/api/rooms/:code/draw',
    handler: async (ctx) => {
      const room = await roomFromParam(ctx.params.code);
      assertSecreto(room);
      if (!ctx.me || ctx.me.room_id !== room.id || !ctx.me.is_host) {
        throw new HttpError(403, 'not_host', 'Solo quien creó la sala puede lanzar el sorteo');
      }
      let draw;
      try {
        draw = await tx(async (t) => {
          const current = await t.one(`SELECT * FROM rooms WHERE id = ?${lockRow}`, [room.id]);
          if (!current) throw new HttpError(404, 'room_not_found', 'Esa sala no existe');
          if (current.status === 'drawn') throw new HttpError(409, 'already_drawn', 'El sorteo ya se hizo');
          const roster = await people(t, current);
          if (roster.length < MIN_PEOPLE) {
            throw new HttpError(422, 'not_enough_people', `Se necesitan al menos ${MIN_PEOPLE} personas`);
          }
          const missing = [];
          for (const participant of roster) {
            if ((await wishItems(t, participant.id)).length === 0) missing.push(participant);
          }
          if (missing.length) {
            throw new HttpError(422, 'missing_wishlists', 'Faltan listas de regalos', missing.map((p) => p.name));
          }

          const ids = roster.map((p) => p.id);
          const receivers = derangement(ids);
          const byId = new Map(roster.map((p) => [p.id, p]));
          const stamp = now();
          for (const [index, giverId] of ids.entries()) {
            await t.run(
              'INSERT INTO assignments (room_id, giver_id, receiver_id, created_at) VALUES (?, ?, ?, ?)',
              [room.id, giverId, receivers[index], stamp],
            );
          }
          const updated = await t.run(
            "UPDATE rooms SET status = 'drawn', drawn_at = ? WHERE id = ? AND status = 'open'",
            [stamp, room.id],
          );
          if (updated.changes !== 1) throw new HttpError(409, 'already_drawn', 'El sorteo ya se hizo');
          return { roster, ids, receivers, byId };
        });
      } catch (err) {
        if (err?.code === '23505') throw new HttpError(409, 'already_drawn', 'El sorteo ya se hizo');
        throw err;
      }
      const { roster, ids, receivers, byId } = draw;

      let providers = new Set();
      for (const giver of roster) {
        const receiverId = receivers[ids.indexOf(giver.id)];
        const receiver = byId.get(receiverId);
        const items = await wishItems(db, receiverId);
        const subject = `Tu amigo secreto en «${room.name}»`;
        const body = mailBody(giver.name, receiver, items, room);
        const result = await sendMail({ to: giver.email, subject, text: body, roomId: room.id });
        providers.add(result.provider);
      }

      sendJson(ctx.res, 200, {
        ok: true,
        status: 'drawn',
        notified: roster.length,
        mailProvider: providers.has('resend') ? 'resend' : 'outbox',
        // notified cuenta a quién se le generó el aviso; delivered dice si salió de verdad.
        delivered: providers.has('resend'),
      });
    },
  },
  {
    method: 'GET',
    path: '/api/rooms/:code/assignments',
    async handler(ctx) {
      const room = await roomFromParam(ctx.params.code);
      assertSecreto(room);
      if (!ctx.me || ctx.me.room_id !== room.id || !ctx.me.is_host) {
        throw new HttpError(403, 'not_host', 'Solo quien creó la sala ve todas las asignaciones');
      }
      if (room.status !== 'drawn') throw new HttpError(409, 'not_drawn', 'Todavía no se sortea');
      const rows = await all(
        `SELECT a.*, g.name AS giver_name, g.is_host AS giver_is_host, r.name AS receiver_name
         FROM assignments a
         JOIN participants g ON g.id = a.giver_id
         JOIN participants r ON r.id = a.receiver_id
         WHERE a.room_id = ?
         ORDER BY LOWER(g.name) ASC`,
        [room.id],
      );
      return {
        assignments: await Promise.all(rows.map(async (row) => ({
          giver: { id: row.giver_id, name: row.giver_name, initials: initials(row.giver_name), isHost: Boolean(row.giver_is_host) },
          receiver: { id: row.receiver_id, name: row.receiver_name, initials: initials(row.receiver_name) },
          wish: await wishItems(db, row.receiver_id),
        }))),
      };
    },
  },
];

export async function secretRoomData(room, me) {
  const roster = await people(db, room);
  const isMember = Boolean(me && me.room_id === room.id);
  const participants = await Promise.all(roster.map(async (p) => {
    const row = await one('SELECT COUNT(*) AS n FROM wish_items WHERE participant_id = ?', [p.id]);
    const count = Number(row.n);
    return {
      id: p.id,
      name: p.name,
      initials: initials(p.name),
      isHost: Boolean(p.is_host),
      wishCount: count,
      ready: count > 0,
    };
  }));

  const wish = isMember
    ? await Promise.all(roster.map(async (p) => ({
        participantId: p.id,
        name: p.name,
        initials: initials(p.name),
        items: await wishItems(db, p.id),
      })))
    : [];

  const everyoneReady = participants.every((p) => p.ready);
  const iAmHost = Boolean(me && me.is_host && me.room_id === room.id);
  let myAssignment = null;
  if (me && room.status === 'drawn') {
    const row = await one(
      `SELECT a.receiver_id, r.name FROM assignments a
       JOIN participants r ON r.id = a.receiver_id
       WHERE a.room_id = ? AND a.giver_id = ?`,
      [room.id, me.id],
    );
    if (row) {
      myAssignment = {
        receiver: { id: row.receiver_id, name: row.name, initials: initials(row.name) },
        items: await wishItems(db, row.receiver_id),
      };
    }
  }

  return {
    participants,
    wish,
    draw: {
      status: room.status,
      minPeople: MIN_PEOPLE,
      delivered: Boolean(process.env.RESEND_API_KEY),
      canDraw: iAmHost && room.status === 'open' && roster.length >= MIN_PEOPLE && everyoneReady,
      iAmHost,
      drawnAt: room.drawn_at,
      myAssignment,
    },
  };
}
