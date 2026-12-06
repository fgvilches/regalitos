/**
 * Pruebas end-to-end de Regalitos.
 * Levanta el servidor real en un puerto libre con una base temporal y recorre
 * los dos modos completos. Sin dependencias: node --test no hace falta.
 *
 *   node tests/e2e.mjs
 */
import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const PORT = Number(process.env.TEST_PORT || 4404);
const BASE = `http://127.0.0.1:${PORT}`;
const DATA = mkdtempSync(path.join(tmpdir(), 'regalitos-test-'));

let passed = 0;
const failures = [];

const jars = new Map();

/**
 * Cliente con cookie jar. Por defecto comparte el jar por correo, igual que un
 * navegador que vuelve a entrar; `fresh: true` simula otro dispositivo.
 */
function actor(options = {}) {
  const { fresh = false, cookie: initial = '' } = typeof options === 'string' ? { cookie: options } : options;
  let jar = { cookie: initial };
  return async function call(pathname, { method = 'GET', body, rawBody } = {}) {
    const key = body && (typeof body.email === 'string' ? body.email : (typeof body.hostEmail === 'string' ? body.hostEmail : null));
    const mail = key ? key.toLowerCase() : null;
    if (mail && !fresh) {
      if (!jars.has(mail)) jars.set(mail, jar);
      else jar = jars.get(mail);
    }
    const res = await fetch(BASE + pathname, {
      method,
      headers: {
        'content-type': 'application/json',
        ...(jar.cookie ? { cookie: jar.cookie } : {}),
      },
      body: rawBody === undefined
        ? (body === undefined ? undefined : JSON.stringify(body))
        : rawBody,
    });
    const setCookie = res.headers.getSetCookie?.() ?? [];
    for (const raw of setCookie) {
      const [pair] = raw.split(';');
      if (pair.startsWith('reg_session=')) jar.cookie = pair;
    }
    const text = await res.text();
    let json = null;
    try { json = text ? JSON.parse(text) : null; } catch { json = { raw: text }; }
    return { status: res.status, body: json };
  };
}

async function waitForServer(timeoutMs = 8000) {
  const started = Date.now();
  while (Date.now() - started < timeoutMs) {
    try {
      const res = await fetch(`${BASE}/api/health`);
      if (res.ok) return;
    } catch { /* aún no levanta */ }
    await new Promise((r) => setTimeout(r, 120));
  }
  throw new Error('El servidor no respondió en /api/health');
}

const tests = [];
const test = (name, fn) => tests.push({ name, fn });

/* ------------------------------------------------------------------ */
/* Modo lista                                                          */
/* ------------------------------------------------------------------ */
test('health responde ok', async () => {
  const anon = actor();
  const res = await anon('/api/health');
  assert.equal(res.status, 200);
  assert.equal(res.body.ok, true);
});

let listRoom;

test('crear sala lista con host', async () => {
  const host = actor();
  const res = await host('/api/rooms', {
    method: 'POST',
    body: { mode: 'lista', name: 'Navidad 2026', hostName: 'Felipe', hostEmail: 'felipe@example.com' },
  });
  assert.equal(res.status, 201);
  listRoom = res.body.room;
  assert.equal(listRoom.mode, 'lista');
  assert.equal(listRoom.code.length, 8);
  assert.match(listRoom.url, new RegExp(`/s/${listRoom.code}$`));
  assert.equal(res.body.participants.length, 1);
  assert.equal(res.body.participants[0].isHost, true);
});

test('mode inválido devuelve 422', async () => {
  const anon = actor();
  const res = await anon('/api/rooms', { method: 'POST', body: { mode: 'otro', name: 'X' } });
  assert.equal(res.status, 422);
  assert.equal(res.body.error.code, 'bad_mode');
});

test('dos participantes se unen con sesiones distintas', async () => {
  const anaLuisa = actor();
  const joinA = await anaLuisa(`/api/rooms/${listRoom.code}/join`, {
    method: 'POST',
    body: { name: 'Ana', email: 'ana@example.com' },
  });
  assert.equal(joinA.status, 200);
  assert.equal(joinA.body.me.name, 'Ana');

  const pedro = actor();
  const joinP = await pedro(`/api/rooms/${listRoom.code}/join`, {
    method: 'POST',
    body: { name: 'Pedro', email: 'pedro@example.com' },
  });
  assert.equal(joinP.status, 200);
  assert.equal(joinP.body.me.id !== joinA.body.me.id, true);

  const viewAna = await anaLuisa(`/api/rooms/${listRoom.code}`);
  const viewP = await pedro(`/api/rooms/${listRoom.code}`);
  assert.equal(viewAna.body.me.id, joinA.body.me.id);
  assert.equal(viewP.body.me.id, joinP.body.me.id);
  assert.equal(viewAna.body.participants.length, 3); // host + 2
});

test('re-join con el mismo correo no duplica', async () => {
  const repeat = actor();
  const res = await repeat(`/api/rooms/${listRoom.code}/join`, {
    method: 'POST',
    body: { name: 'Ana María', email: 'ana@example.com' },
  });
  assert.equal(res.status, 200);
  assert.equal(res.body.me.name, 'Ana María');
  assert.equal(res.body.participants.length, 3);
});

test('otro dispositivo no puede suplantar con un correo existente', async () => {
  const impostor = actor({ fresh: true });
  const res = await impostor(`/api/rooms/${listRoom.code}/join`, {
    method: 'POST',
    body: { name: 'Impostor', email: 'ana@example.com' },
  });
  assert.equal(res.status, 409);
  assert.equal(res.body.error.code, 'code_required');
  const me = await impostor('/api/me');
  assert.equal(me.body.me, null);
});

test('el código de acceso devuelve la identidad en otro dispositivo', async () => {
  const anon = actor();
  const { room } = await fixtureRoom('lista', 'codigo-acceso');
  const join = await anon(`/api/rooms/${room.code}/join`, {
    method: 'POST',
    body: { name: 'Cote', email: 'cote@example.com' },
  });
  assert.equal(join.status, 200);
  assert.match(join.body.accessCode, /^[A-Z2-9]{4}-[A-Z2-9]{4}$/);
  const mine = join.body.me.id;

  const otro = actor({ fresh: true });
  const sinCodigo = await otro(`/api/rooms/${room.code}/join`, {
    method: 'POST',
    body: { name: 'Cote', email: 'cote@example.com' },
  });
  assert.equal(sinCodigo.status, 409);
  assert.equal(sinCodigo.body.error.code, 'code_required');

  const conCodigo = await otro(`/api/rooms/${room.code}/join`, {
    method: 'POST',
    body: { name: 'Cote', email: 'cote@example.com', accessCode: join.body.accessCode.toLowerCase().replace('-', ' ') },
  });
  assert.equal(conCodigo.status, 200);
  assert.equal(conCodigo.body.me.id, mine);
  assert.equal(conCodigo.body.participants.length, 2); // el anfitrión del fixture + Cote
});

test('código incorrecto bloquea tras 8 intentos', async () => {
  const anon = actor();
  const { room } = await fixtureRoom('lista', 'codigo-malo');
  await anon(`/api/rooms/${room.code}/join`, {
    method: 'POST',
    body: { name: 'Tomi', email: 'tomi@example.com' },
  });
  const otro = actor({ fresh: true });
  for (let i = 0; i < 7; i += 1) {
    const res = await otro(`/api/rooms/${room.code}/join`, {
      method: 'POST',
      body: { name: 'Tomi', email: 'tomi@example.com', accessCode: 'AAAA-BBBB' },
    });
    assert.equal(res.status, 401);
    assert.equal(res.body.error.code, 'bad_code');
  }
  // El octavo fallo deja la cuenta bloqueada en el acto.
  const eighth = await otro(`/api/rooms/${room.code}/join`, {
    method: 'POST',
    body: { name: 'Tomi', email: 'tomi@example.com', accessCode: 'AAAA-BBBB' },
  });
  assert.equal(eighth.status, 429);
  assert.equal(eighth.body.error.code, 'code_locked');
});

test('el anfitrión regenera el código de otra persona', async () => {
  const { room, host } = await fixtureRoom('lista', 'codigo-host');
  const ana = actor();
  const joined = await ana(`/api/rooms/${room.code}/join`, {
    method: 'POST', body: { name: 'Ana', email: 'ana-code@example.com' },
  });
  const oldCode = joined.body.accessCode;

  const byHost = await host(`/api/rooms/${room.code}/participants/${joined.body.me.id}/code`, { method: 'POST' });
  assert.equal(byHost.status, 200);
  assert.notEqual(byHost.body.accessCode, oldCode);

  const fresh = actor({ fresh: true });
  const withOld = await fresh(`/api/rooms/${room.code}/join`, {
    method: 'POST', body: { name: 'Ana', email: 'ana-code@example.com', accessCode: oldCode },
  });
  assert.equal(withOld.status, 401);

  const withNew = await fresh(`/api/rooms/${room.code}/join`, {
    method: 'POST', body: { name: 'Ana', email: 'ana-code@example.com', accessCode: byHost.body.accessCode },
  });
  assert.equal(withNew.status, 200);
  // La sesión anterior de Ana quedó revocada por el reinicio del código.
  const vieja = await ana('/api/me');
  assert.equal(vieja.body.me, null);
});

test('solo el anfitrión regenera códigos ajenos', async () => {
  const { room } = await fixtureRoom('lista', 'codigo-permisos');
  const ana = actor();
  const pedro = actor();
  const a = await ana(`/api/rooms/${room.code}/join`, { method: 'POST', body: { name: 'Ana', email: 'ana-p@example.com' } });
  const b = await pedro(`/api/rooms/${room.code}/join`, { method: 'POST', body: { name: 'Pedro', email: 'pedro-p@example.com' } });
  const res = await ana(`/api/rooms/${room.code}/participants/${b.body.me.id}/code`, { method: 'POST' });
  assert.equal(res.status, 403);
  assert.equal(res.body.error.code, 'not_host');
  const self = await ana('/api/me/code', { method: 'POST' });
  assert.equal(self.status, 200);
  assert.match(self.body.accessCode, /^[A-Z2-9]{4}-[A-Z2-9]{4}$/);
  assert.notEqual(self.body.accessCode, a.body.accessCode);
  const still = await ana('/api/me');
  assert.equal(still.body.me.email, 'ana-p@example.com');
});

test('título es obligatorio al crear un regalo', async () => {
  const ana = actor();
  await ana(`/api/rooms/${listRoom.code}/join`, { method: 'POST', body: { name: 'Ana', email: 'ana@example.com' } });
  const noTitle = await ana(`/api/rooms/${listRoom.code}/gifts`, { method: 'POST', body: {} });
  assert.equal(noTitle.status, 422);
});

let anaGift;

test('crear regalos y contar por persona', async () => {
  const ana = actor();
  await ana(`/api/rooms/${listRoom.code}/join`, { method: 'POST', body: { name: 'Ana', email: 'ana@example.com' } });
  const g1 = await ana(`/api/rooms/${listRoom.code}/gifts`, {
    method: 'POST',
    body: { title: 'Audífonos', notes: 'Negros', buyUrl: 'https://example.com/audifonos' },
  });
  assert.equal(g1.status, 201);
  assert.equal(g1.body.gift.title, 'Audífonos');
  assert.equal(g1.body.gift.owner.name, 'Ana');
  assert.equal(g1.body.gift.isMine, true);
  anaGift = g1.body.gift;

  const g2 = await ana(`/api/rooms/${listRoom.code}/gifts`, { method: 'POST', body: { title: 'Libro' } });
  assert.equal(g2.status, 201);

  const pedro = actor();
  await pedro(`/api/rooms/${listRoom.code}/join`, { method: 'POST', body: { name: 'Pedro', email: 'pedro@example.com' } });
  await pedro(`/api/rooms/${listRoom.code}/gifts`, { method: 'POST', body: { title: 'Taza' } });

  const view = await pedro(`/api/rooms/${listRoom.code}`);
  const anaEntry = view.body.participants.find((p) => p.name === 'Ana');
  assert.equal(anaEntry.giftCount, 2);
  assert.equal(view.body.participants.find((p) => p.name === 'Pedro').giftCount, 1);
});

test('solo el dueño edita o borra', async () => {
  const pedro = actor();
  await pedro(`/api/rooms/${listRoom.code}/join`, { method: 'POST', body: { name: 'Pedro', email: 'pedro@example.com' } });
  const patch = await pedro(`/api/gifts/${anaGift.id}`, { method: 'PATCH', body: { title: 'Hackeado' } });
  assert.equal(patch.status, 403);
  assert.equal(patch.body.error.code, 'not_owner');

  const del = await pedro(`/api/gifts/${anaGift.id}`, { method: 'DELETE' });
  assert.equal(del.status, 403);
});

test('tomar y soltar regalos', async () => {
  const pedro = actor();
  await pedro(`/api/rooms/${listRoom.code}/join`, { method: 'POST', body: { name: 'Pedro', email: 'pedro@example.com' } });

  const claim = await pedro(`/api/gifts/${anaGift.id}/claim`, { method: 'POST' });
  assert.equal(claim.status, 200);
  assert.equal(claim.body.gift.claimedBy.name, 'Pedro');
  assert.equal(claim.body.gift.claimedByMe, true);

  const again = await pedro(`/api/gifts/${anaGift.id}/claim`, { method: 'POST' });
  assert.equal(again.status, 200, 'tomarlo dos veces es idempotente');

  const ana = actor();
  await ana(`/api/rooms/${listRoom.code}/join`, { method: 'POST', body: { name: 'Ana', email: 'ana@example.com' } });
  const ownAttempt = await ana(`/api/gifts/${anaGift.id}/claim`, { method: 'POST' });
  assert.equal(ownAttempt.status, 422);
  assert.equal(ownAttempt.body.error.code, 'own_gift');

  const caro = actor();
  await caro(`/api/rooms/${listRoom.code}/join`, { method: 'POST', body: { name: 'Caro', email: 'caro@example.com' } });
  const blocked = await caro(`/api/gifts/${anaGift.id}/claim`, { method: 'POST' });
  assert.equal(blocked.status, 409);
  assert.equal(blocked.body.error.code, 'already_claimed');

  const ownGift = await ana(`/api/rooms/${listRoom.code}/gifts`, { method: 'POST', body: { title: 'Propio' } });
  const own = await ana(`/api/gifts/${ownGift.body.gift.id}/claim`, { method: 'POST' });
  assert.equal(own.status, 422);
  assert.equal(own.body.error.code, 'own_gift');

  const release = await pedro(`/api/gifts/${anaGift.id}/release`, { method: 'POST' });
  assert.equal(release.status, 200);
  assert.equal(release.body.gift.claimedBy, null);

  const notMine = await ana(`/api/gifts/${anaGift.id}/release`, { method: 'POST' });
  assert.equal(notMine.status, 403);
});

test('editar un regalo tomado lo libera', async () => {
  const pedro = actor();
  await pedro(`/api/rooms/${listRoom.code}/join`, { method: 'POST', body: { name: 'Pedro', email: 'pedro@example.com' } });
  await pedro(`/api/gifts/${anaGift.id}/claim`, { method: 'POST' });

  const ana = actor();
  await ana(`/api/rooms/${listRoom.code}/join`, { method: 'POST', body: { name: 'Ana', email: 'ana@example.com' } });
  const edited = await ana(`/api/gifts/${anaGift.id}`, { method: 'PATCH', body: { title: 'Audífonos pro' } });
  assert.equal(edited.status, 200);
  assert.equal(edited.body.gift.claimedBy, null);

  const check = await pedro(`/api/rooms/${listRoom.code}`);
  const gift = check.body.gifts.find((g) => g.id === anaGift.id);
  assert.equal(gift.title, 'Audífonos pro');
  assert.equal(gift.claimedBy, null);

  const del = await ana(`/api/gifts/${anaGift.id}`, { method: 'DELETE' });
  assert.equal(del.status, 200);
});

test('salir de sesión invalida la cookie', async () => {
  const anon = actor();
  await anon('/api/rooms', { method: 'POST', body: { mode: 'lista', name: 'Sesión', hostName: 'X', hostEmail: 'x@example.com' } });
  const before = await anon('/api/me');
  assert.ok(before.body.me);
  const logout = await anon('/api/logout', { method: 'POST' });
  assert.equal(logout.status, 200);
  const me = await anon('/api/me');
  assert.equal(me.body.me, null);
});

/* ------------------------------------------------------------------ */
/* Modo amigo secreto                                                  */
/* ------------------------------------------------------------------ */
let secretRoom;

test('crear sala secreto con host', async () => {
  const host = actor();
  const res = await host('/api/rooms', {
    method: 'POST',
    body: { mode: 'secreto', name: 'Amigo invisible oficina', hostName: 'Caro', hostEmail: 'caro@example.com' },
  });
  assert.equal(res.status, 201);
  secretRoom = res.body.room;
  assert.equal(secretRoom.mode, 'secreto');
  assert.equal(res.body.draw.status, 'open');
  assert.equal(res.body.draw.iAmHost, true);
});

test('sorteo rechazado con menos de 3 personas', async () => {
  const host = actor();
  await host('/api/rooms', { method: 'POST', body: { mode: 'secreto', name: 'Chica', hostName: 'H', hostEmail: 'h@example.com' } });
  const roomsRes = await host('/api/me');
  const code = roomsRes.body.rooms[0].code;
  const draw = await host(`/api/rooms/${code}/draw`, { method: 'POST' });
  assert.equal(draw.status, 422);
  assert.equal(draw.body.error.code, 'not_enough_people');
});

test('listas de deseo: validación y visibilidad', async () => {
  const joins = [];
  for (const [name, email] of [['Dani', 'dani@example.com'], ['Ema', 'ema@example.com']]) {
    const a = actor();
    const res = await a(`/api/rooms/${secretRoom.code}/join`, { method: 'POST', body: { name, email } });
    assert.equal(res.status, 200);
    joins.push(a);
  }

  const caro = actor();
  await caro(`/api/rooms/${secretRoom.code}/join`, { method: 'POST', body: { name: 'Caro', email: 'caro@example.com' } });

  const empty = await caro(`/api/rooms/${secretRoom.code}/wishlist`, { method: 'PUT', body: { items: [] } });
  assert.equal(empty.status, 422);

  const tooMany = await caro(`/api/rooms/${secretRoom.code}/wishlist`, {
    method: 'PUT',
    body: { items: Array.from({ length: 11 }, (_, i) => ({ title: `Cosa ${i}` })) },
  });
  assert.equal(tooMany.status, 422);

  const ok = await caro(`/api/rooms/${secretRoom.code}/wishlist`, {
    method: 'PUT',
    body: { items: [{ title: 'Taza', notes: 'Cerámica' }, { title: 'Libro', buyUrl: 'https://example.com/libro' }] },
  });
  assert.equal(ok.status, 200);
  assert.equal(ok.body.wish.length, 2);

  for (const [i, a] of joins.entries()) {
    const res = await a(`/api/rooms/${secretRoom.code}/wishlist`, {
      method: 'PUT',
      body: { items: [{ title: `Regalo de ${i}` }, { title: 'Segunda opción' }, { title: 'Tercera opción' }] },
    });
    assert.equal(res.status, 200);
  }

  const view = await joins[0](`/api/rooms/${secretRoom.code}`);
  assert.equal(view.body.wish.length, 3);
  assert.ok(view.body.wish.every((w) => w.items.length >= 1));
  assert.equal(view.body.draw.canDraw, false, 'no es host: no puede lanzar');
});

test('solo el host puede sortear', async () => {
  const dani = actor();
  await dani(`/api/rooms/${secretRoom.code}/join`, { method: 'POST', body: { name: 'Dani', email: 'dani@example.com' } });
  const res = await dani(`/api/rooms/${secretRoom.code}/draw`, { method: 'POST' });
  assert.equal(res.status, 403);
  assert.equal(res.body.error.code, 'not_host');
});

let drawResult;

test('el host lanza el sorteo y se notifica a todos', async () => {
  const caro = actor();
  await caro(`/api/rooms/${secretRoom.code}/join`, { method: 'POST', body: { name: 'Caro', email: 'caro@example.com' } });
  const res = await caro(`/api/rooms/${secretRoom.code}/draw`, { method: 'POST' });
  assert.equal(res.status, 200);
  assert.equal(res.body.status, 'drawn');
  assert.equal(res.body.notified, 3);
  drawResult = res.body;

  const twice = await caro(`/api/rooms/${secretRoom.code}/draw`, { method: 'POST' });
  assert.equal(twice.status, 409);
  assert.equal(twice.body.error.code, 'already_drawn');

  const late = actor();
  const lateJoin = await late(`/api/rooms/${secretRoom.code}/join`, {
    method: 'POST',
    body: { name: 'Tarde', email: 'tarde@example.com' },
  });
  assert.equal(lateJoin.status, 409);
  assert.equal(lateJoin.body.error.code, 'room_closed');
});

test('asignaciones: privadas, sin autosorteo y completas', async () => {
  const people = [
    ['Caro', 'caro@example.com'],
    ['Dani', 'dani@example.com'],
    ['Ema', 'ema@example.com'],
  ];
  const receivers = [];
  const givers = [];
  for (const [name, email] of people) {
    const a = actor();
    await a(`/api/rooms/${secretRoom.code}/join`, { method: 'POST', body: { name, email } });
    const view = await a(`/api/rooms/${secretRoom.code}`);
    assert.equal(view.body.draw.status, 'drawn');
    const mine = view.body.draw.myAssignment;
    assert.ok(mine, `${name} debe ver su asignación`);
    assert.notEqual(mine.receiver.name, name, 'nadie se saca a sí mismo');
    assert.ok(mine.items.length >= 1, 'la lista del receptor viene incluida');
    receivers.push(mine.receiver.name);
    givers.push(name);
  }
  assert.equal(new Set(receivers).size, people.length, 'cada receptor aparece una vez');
  assert.deepEqual([...receivers].sort(), [...givers].sort());

  const host = actor();
  await host(`/api/rooms/${secretRoom.code}/join`, { method: 'POST', body: { name: 'Caro', email: 'caro@example.com' } });
  const all = await host(`/api/rooms/${secretRoom.code}/assignments`);
  assert.equal(all.status, 200);
  assert.equal(all.body.assignments.length, 3);
  assert.ok(all.body.assignments.every((a) => a.receiver.name !== a.giver.name));

  const other = actor();
  await other(`/api/rooms/${secretRoom.code}/join`, { method: 'POST', body: { name: 'Dani', email: 'dani@example.com' } });
  const denied = await other(`/api/rooms/${secretRoom.code}/assignments`);
  assert.equal(denied.status, 403);
});

test('bandeja de correo de desarrollo', async () => {
  const anon = actor();
  const inbox = await anon('/api/dev/mail');
  assert.equal(inbox.status, 200);
  assert.equal(inbox.body.count, 3, 'un correo por participante');
  assert.ok(inbox.body.mail.every((m) => m.subject.includes('Amigo invisible oficina')));

  const one = await anon(`/api/dev/mail/${inbox.body.mail[0].id}`);
  assert.equal(one.status, 200);
  assert.ok(one.body.mail.body.includes('Te tocó regalarle a'));

  const cleared = await anon('/api/dev/mail', { method: 'DELETE' });
  assert.equal(cleared.status, 200);
  const empty = await anon('/api/dev/mail');
  assert.equal(empty.body.count, 0);
});

/* ------------------------------------------------------------------ */
/* Casos borde, abuso y concurrencia                                     */
/* ------------------------------------------------------------------ */
async function fixtureRoom(mode, label, hostName = 'Host') {
  const host = actor();
  const name = `Sala ${label}`;
  const hostEmail = `${label}-host@example.com`;
  const res = await host('/api/rooms', {
    method: 'POST',
    body: { mode, name, hostName, hostEmail },
  });
  assert.equal(res.status, 201);
  return { host, me: res.body.me, room: res.body.room };
}

async function fixtureJoin(room, name, email) {
  const client = actor();
  const res = await client(`/api/rooms/${room.code}/join`, {
    method: 'POST',
    body: { name, email },
  });
  assert.equal(res.status, 200);
  return { client, me: res.body.me };
}

async function fixtureSecretFive(label) {
  const { host, me: hostMe, room } = await fixtureRoom('secreto', label, 'Ana');
  const people = [{ client: host, me: hostMe }];
  for (const [name, slug] of [['Bruno', 'bruno'], ['Carla', 'carla'], ['Diego', 'diego'], ['Elisa', 'elisa']]) {
    people.push(await fixtureJoin(room, name, `${label}-${slug}@example.com`));
  }
  for (const person of people) {
    const wish = await person.client(`/api/rooms/${room.code}/wishlist`, {
      method: 'PUT',
      body: { items: [{ title: `Regalo de ${person.me.name}` }] },
    });
    assert.equal(wish.status, 200);
  }
  return { host, room, people };
}

test('JSON malformado devuelve 400 bad_json', async () => {
  const anon = actor();
  const res = await anon('/api/rooms', {
    method: 'POST',
    rawBody: '{"mode":"lista",',
  });
  assert.equal(res.status, 400);
  assert.equal(res.body.error.code, 'bad_json');
});

test('título numérico en un regalo devuelve 422 bad_field', async () => {
  const { host, room } = await fixtureRoom('lista', 'title-numerico');
  const res = await host(`/api/rooms/${room.code}/gifts`, {
    method: 'POST',
    body: { title: 123 },
  });
  assert.equal(res.status, 422);
  assert.equal(res.body.error.code, 'bad_field');
});

test('items string en wishlist devuelve 422 bad_field', async () => {
  const { host, room } = await fixtureRoom('secreto', 'items-string');
  const res = await host(`/api/rooms/${room.code}/wishlist`, {
    method: 'PUT',
    body: { items: 'no soy una lista' },
  });
  assert.equal(res.status, 422);
  assert.equal(res.body.error.code, 'bad_field');
});

test('ids no numéricos en regalos devuelven 404 gift_not_found', async () => {
  const anon = actor();
  const cases = [
    ['/api/gifts/no-es-numero', 'PATCH'],
    ['/api/gifts/no-es-numero', 'DELETE'],
    ['/api/gifts/no-es-numero/claim', 'POST'],
    ['/api/gifts/no-es-numero/release', 'POST'],
  ];
  for (const [pathname, method] of cases) {
    const res = await anon(pathname, {
      method,
      ...(method === 'PATCH' ? { body: { title: 'Intento' } } : {}),
    });
    assert.equal(res.status, 404, `${method} ${pathname}`);
    assert.equal(res.body.error.code, 'gift_not_found', `${method} ${pathname}`);
  }
});

test('título de 121 y notas de 501 caracteres devuelven too_long', async () => {
  const { host, room } = await fixtureRoom('lista', 'longitudes');
  const longTitle = await host(`/api/rooms/${room.code}/gifts`, {
    method: 'POST',
    body: { title: 'x'.repeat(121) },
  });
  assert.equal(longTitle.status, 422);
  assert.equal(longTitle.body.error.code, 'too_long');

  const longNotes = await host(`/api/rooms/${room.code}/gifts`, {
    method: 'POST',
    body: { title: 'Válido', notes: 'n'.repeat(501) },
  });
  assert.equal(longNotes.status, 422);
  assert.equal(longNotes.body.error.code, 'too_long');
});

test('una sesión no puede crear regalos en otra sala', async () => {
  const roomA = await fixtureRoom('lista', 'aislamiento-a', 'Host A');
  const roomB = await fixtureRoom('lista', 'aislamiento-b', 'Host B');
  const res = await roomA.host(`/api/rooms/${roomB.room.code}/gifts`, {
    method: 'POST',
    body: { title: 'Intruso' },
  });
  assert.equal(res.status, 403);
  assert.equal(res.body.error.code, 'not_joined');

  const view = await roomB.host(`/api/rooms/${roomB.room.code}`);
  assert.equal(view.body.gifts.length, 0);
});

test('una sesión no puede reclamar regalos de otra sala', async () => {
  const roomA = await fixtureRoom('lista', 'claim-a', 'Host A');
  const roomB = await fixtureRoom('lista', 'claim-b', 'Host B');
  const created = await roomB.host(`/api/rooms/${roomB.room.code}/gifts`, {
    method: 'POST',
    body: { title: 'Regalo de B' },
  });
  assert.equal(created.status, 201);

  const res = await roomA.host(`/api/gifts/${created.body.gift.id}/claim`, { method: 'POST' });
  assert.equal(res.status, 403);
  assert.equal(res.body.error.code, 'not_joined');

  const view = await roomB.host(`/api/rooms/${roomB.room.code}`);
  assert.equal(view.body.gifts.find((g) => g.id === created.body.gift.id).claimedBy, null);
});

test('un host no puede sortear la sala de otro', async () => {
  const roomA = await fixtureRoom('lista', 'draw-a', 'Host A');
  const roomB = await fixtureRoom('secreto', 'draw-b', 'Host B');
  await fixtureJoin(roomB.room, 'Dos', 'draw-b-dos@example.com');
  await fixtureJoin(roomB.room, 'Tres', 'draw-b-tres@example.com');

  const res = await roomA.host(`/api/rooms/${roomB.room.code}/draw`, { method: 'POST' });
  assert.equal(res.status, 403);
  assert.equal(res.body.error.code, 'not_host');

  const view = await roomB.host(`/api/rooms/${roomB.room.code}`);
  assert.equal(view.body.draw.status, 'open');
});

test('anti-XSS: la API conserva el título y rechaza imageUrl javascript:', async () => {
  const { host, room } = await fixtureRoom('lista', 'anti-xss');
  const title = '<img src=x onerror=alert(1)>';
  const created = await host(`/api/rooms/${room.code}/gifts`, {
    method: 'POST',
    body: { title },
  });
  assert.equal(created.status, 201);
  assert.equal(created.body.gift.title, title);

  const view = await host(`/api/rooms/${room.code}`);
  assert.equal(view.body.gifts.find((g) => g.id === created.body.gift.id).title, title);

  const rejected = await host(`/api/rooms/${room.code}/gifts`, {
    method: 'POST',
    body: { title: 'Otro', imageUrl: 'javascript:alert(1)' },
  });
  assert.equal(rejected.status, 422);
  assert.equal(rejected.body.error.code, 'bad_url');
});

test('carrera de claims: exactamente un ganador y sin doble dueño', async () => {
  const { host, room } = await fixtureRoom('lista', 'claim-race');
  const created = await host(`/api/rooms/${room.code}/gifts`, {
    method: 'POST',
    body: { title: 'Regalo disputado' },
  });
  assert.equal(created.status, 201);
  const giftId = created.body.gift.id;
  const first = await fixtureJoin(room, 'Primero', 'claim-race-primero@example.com');
  const second = await fixtureJoin(room, 'Segundo', 'claim-race-segundo@example.com');

  const [firstClaim, secondClaim] = await Promise.all([
    first.client(`/api/gifts/${giftId}/claim`, { method: 'POST' }),
    second.client(`/api/gifts/${giftId}/claim`, { method: 'POST' }),
  ]);
  const claims = [firstClaim, secondClaim];
  assert.deepEqual(claims.map((r) => r.status).sort((a, b) => a - b), [200, 409]);
  const loser = claims.find((r) => r.status === 409);
  assert.equal(loser.body.error.code, 'already_claimed');

  const winnerIndex = firstClaim.status === 200 ? 0 : 1;
  const winner = [first, second][winnerIndex];
  const views = await Promise.all([
    first.client(`/api/rooms/${room.code}`),
    second.client(`/api/rooms/${room.code}`),
  ]);
  const finalGifts = views.map((view) => view.body.gifts.find((g) => g.id === giftId));
  assert.ok(finalGifts.every((gift) => gift.claimed === true));
  assert.equal(finalGifts[winnerIndex].claimedBy?.id, winner.me.id, 'el ganador se ve a sí mismo');
  assert.equal(finalGifts[1 - winnerIndex].claimedBy, null, 'el perdedor no ve quién lo tomó');
  assert.equal(finalGifts.filter((gift) => gift.claimedByMe).length, 1);
});

test('quién tomó un regalo es privado: solo lo ve quien lo tomó', async () => {
  const { host, room } = await fixtureRoom('lista', 'claim-private');
  const gift = await host(`/api/rooms/${room.code}/gifts`, {
    method: 'POST',
    body: { title: 'Regalo privado' },
  });
  const giftId = gift.body.gift.id;
  const taker = await fixtureJoin(room, 'Tomador', 'claim-private-taker@example.com');
  const watcher = await fixtureJoin(room, 'Mirón', 'claim-private-watcher@example.com');
  await taker.client(`/api/gifts/${giftId}/claim`, { method: 'POST' });

  const asTaker = await taker.client(`/api/rooms/${room.code}`);
  const asWatcher = await watcher.client(`/api/rooms/${room.code}`);
  const asHost = await host(`/api/rooms/${room.code}`);

  const takerGift = asTaker.body.gifts.find((g) => g.id === giftId);
  const watcherGift = asWatcher.body.gifts.find((g) => g.id === giftId);
  const hostGift = asHost.body.gifts.find((g) => g.id === giftId);

  assert.equal(takerGift.claimedBy?.name, 'Tomador');
  assert.equal(takerGift.claimedByMe, true);
  for (const [label, view] of [['mirón', watcherGift], ['dueño', hostGift]]) {
    assert.equal(view.claimed, true, `${label} ve que está tomado`);
    assert.equal(view.claimedBy, null, `${label} no ve quién lo tomó`);
    assert.equal(view.claimedByMe, false);
  }
  // El nombre sí aparece como participante de la sala; lo que no debe viajar es el vínculo regalo → persona.
  assert.ok(!JSON.stringify(watcherGift).includes('Tomador'), 'el vínculo no viaja al mirón');
  assert.ok(!JSON.stringify(hostGift).includes('Tomador'), 'el vínculo no viaja al dueño');
  assert.equal(asWatcher.body.participants.some((p) => p.name === 'Tomador'), true);
});

test('sorteo de 5: derangement completo y asignaciones estables', async () => {
  const { host, room, people } = await fixtureSecretFive('draw5');
  const draw = await host(`/api/rooms/${room.code}/draw`, { method: 'POST' });
  assert.equal(draw.status, 200);
  assert.equal(draw.body.notified, 5);

  const first = await host(`/api/rooms/${room.code}/assignments`);
  assert.equal(first.status, 200);
  const assignments = first.body.assignments;
  assert.equal(assignments.length, 5);

  const expectedIds = people.map((person) => person.me.id).sort((a, b) => a - b);
  const giverIds = assignments.map((a) => a.giver.id);
  const receiverIds = assignments.map((a) => a.receiver.id);
  assert.equal(new Set(giverIds).size, 5, 'cada giver aparece una vez');
  assert.equal(new Set(receiverIds).size, 5, 'nadie se repite como receptor');
  assert.deepEqual([...giverIds].sort((a, b) => a - b), expectedIds);
  assert.deepEqual([...receiverIds].sort((a, b) => a - b), expectedIds);
  assert.ok(assignments.every((a) => a.giver.id !== a.receiver.id), 'nadie se autoasigna');

  const second = await host(`/api/rooms/${room.code}/assignments`);
  assert.equal(second.status, 200);
  assert.deepEqual(second.body.assignments, assignments, 'leer no vuelve a sortear');
});

test('cookie de sesión inventada devuelve me null', async () => {
  const res = await actor('reg_session=token-inventado')('/api/me');
  assert.equal(res.status, 200);
  assert.equal(res.body.me, null);
  assert.deepEqual(res.body.rooms, []);
});

test('logout dos veces no rompe', async () => {
  const { host } = await fixtureRoom('lista', 'logout-doble');
  const first = await host('/api/logout', { method: 'POST' });
  assert.equal(first.status, 200);
  assert.equal(first.body.ok, true);
  const second = await host('/api/logout', { method: 'POST' });
  assert.equal(second.status, 200);
  assert.equal(second.body.ok, true);
  const me = await host('/api/me');
  assert.equal(me.body.me, null);
});

test('GET /api/me sin sesión devuelve rooms vacío', async () => {
  const res = await actor()('/api/me');
  assert.equal(res.status, 200);
  assert.equal(res.body.me, null);
  assert.deepEqual(res.body.rooms, []);
});

test('sorteo de 5 genera 5 correos y DELETE los borra todos', async () => {
  const anon = actor();
  const clearedBefore = await anon('/api/dev/mail', { method: 'DELETE' });
  assert.equal(clearedBefore.status, 200);
  const before = await anon('/api/dev/mail');
  assert.equal(before.body.count, 0);

  const { host, room } = await fixtureSecretFive('mail5');
  const draw = await host(`/api/rooms/${room.code}/draw`, { method: 'POST' });
  assert.equal(draw.status, 200);
  assert.equal(draw.body.notified, 5);

  const inbox = await anon('/api/dev/mail');
  assert.equal(inbox.body.count, 5);
  assert.equal(inbox.body.mail.length, 5);
  assert.equal(new Set(inbox.body.mail.map((mail) => mail.recipient)).size, 5);
  assert.ok(inbox.body.mail.every((mail) => mail.subject.includes(room.name)));

  const cleared = await anon('/api/dev/mail', { method: 'DELETE' });
  assert.equal(cleared.status, 200);
  assert.equal(cleared.body.ok, true);
  const empty = await anon('/api/dev/mail');
  assert.equal(empty.body.count, 0);
  assert.deepEqual(empty.body.mail, []);
});

test('HEAD se atiende como GET en la API', async () => {
  const anon = actor();
  const res = await anon('/api/health', { method: 'HEAD' });
  assert.equal(res.status, 200);
});

test('una sala de amigo secreto exige correo del anfitrión', async () => {
  const anon = actor();
  const res = await anon('/api/rooms', {
    method: 'POST',
    body: { mode: 'secreto', name: 'Sin host', hostName: 'X' },
  });
  assert.equal(res.status, 422);
  assert.equal(res.body.error.code, 'host_required');
});

test('correos mal formados se rechazan', async () => {
  const anon = actor();
  const { room } = await fixtureRoom('lista', 'email-validation');
  for (const bad of ['a..b@bad..example.com', 'sin arroba', '@example.com', 'x@y']) {
    const res = await anon(`/api/rooms/${room.code}/join`, {
      method: 'POST',
      body: { name: 'Mail', email: bad },
    });
    assert.equal(res.status, 422, `debería rechazar ${bad}`);
    assert.equal(res.body.error.code, 'bad_email');
  }
});

test('ruta API desconocida devuelve 404 not_found', async () => {
  const res = await actor()('/api/nada');
  assert.equal(res.status, 404);
  assert.equal(res.body.error.code, 'not_found');
});

test('método incorrecto devuelve 405 method_not_allowed', async () => {
  const res = await actor()('/api/rooms', { method: 'GET' });
  assert.equal(res.status, 405);
  assert.equal(res.body.error.code, 'method_not_allowed');
});

/* ------------------------------------------------------------------ */
/* Runner                                                              */
/* ------------------------------------------------------------------ */
const server = spawn(process.execPath, ['server.js'], {
  cwd: ROOT,
  env: { ...process.env, PORT: String(PORT), HOST: '127.0.0.1', BASE_URL: BASE, REGALITOS_DATA: DATA },
  stdio: ['ignore', 'pipe', 'pipe'],
});
let serverLog = '';
server.stdout.on('data', (d) => { serverLog += d; });
server.stderr.on('data', (d) => { serverLog += d; });

try {
  await waitForServer();
  for (const { name, fn } of tests) {
    try {
      await fn();
      passed += 1;
      console.log(`  ✓ ${name}`);
    } catch (err) {
      failures.push({ name, err });
      console.log(`  ✗ ${name}\n      ${err.message}\n${err.stack?.split('\n').slice(1, 3).join('\n')}`);
    }
  }
} finally {
  server.kill('SIGTERM');
  await new Promise((r) => server.once('exit', r));
  rmSync(DATA, { recursive: true, force: true });
}

console.log(`\n${passed}/${tests.length} pruebas OK`);
if (failures.length) {
  if (serverLog.trim()) console.log(`\nSalida del servidor:\n${serverLog.trim().split('\n').slice(-15).join('\n')}`);
  process.exitCode = 1;
}
