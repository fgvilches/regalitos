# Contrato de API — Regalitos

Servidor: `node server.js` en `http://127.0.0.1:4321` (config por `PORT`, `HOST`, `BASE_URL`).
Todo JSON. Identidad por cookie `reg_session` (HttpOnly, SameSite=Lax). Errores: `{ "error": { "code", "message" } }` con status 4xx/5xx.

## Objetos

```json
// room
{ "code": "K7QM2PXA", "mode": "lista" | "secreto", "name": "Navidad 2026",
  "status": "open" | "drawn", "hostName": "Felipe", "createdAt": "...", "drawnAt": null,
  "url": "http://127.0.0.1:4321/s/K7QM2PXA" }

// participant (público)
{ "id": 3, "name": "Pedrito", "initials": "PE", "isHost": false }

// gift (modo lista)
{ "id": 12, "title": "Audífonos", "notes": "Negros", "imageUrl": "https://...",
  "buyUrl": "https://...", "owner": { "id": 3, "name": "Pedrito", "initials": "PE" },
  "claimed": true,
  "claimedBy": { "id": 5, "name": "Ana", "initials": "AN" } | null,
  "claimedByMe": false, "isMine": true, "createdAt": "..." }

`claimed` dice si está tomado. `claimedBy` **solo** se llena cuando quien consulta es quien lo tomó; para el resto llega `null` y la interfaz muestra "Tomado" sin nombre.

// wishItem (modo secreto)
{ "id": 4, "title": "Libro de Cortázar", "notes": "", "imageUrl": null, "buyUrl": null, "position": 0 }
```

## Endpoints

### POST /api/rooms
Body: `{ "mode": "lista"|"secreto", "name": "...", "hostName": "...", "hostEmail": "..." }`
(`hostName`/`hostEmail` opcionales). Si se envía `hostEmail`, se crea al host como participante y se le abre sesión (cookie).
→ `201 { room, me, participants, gifts }` (lista) o `{ room, me, participants, wish, draw }` (secreto).

### POST /api/rooms/:code/join
Body: `{ "name": "...", "email": "...", "accessCode": "ABCD-EFGH"? }`.

- Correo nuevo: crea el participante y devuelve `accessCode` **una sola vez** en la respuesta.
- Correo existente con la cookie de esa persona: re-entra y actualiza el nombre.
- Correo existente sin cookie: exige `accessCode`. Sin él → `409 code_required`; erróneo → `401 bad_code` (8 fallos → `429 code_locked` por 15 min).
- Sala `secreto` en estado `drawn`: rechaza gente nueva (409 `room_closed`) pero acepta a los ya inscritos.

→ `200 { room, me, participants, gifts|wish+draw, accessCode? }` + cookie.

### POST /api/me/code
Regenera **mi** código de acceso (revoca mis otras sesiones, conserva la actual).
→ `200 { accessCode }`

### POST /api/rooms/:code/participants/:id/code
Solo anfitrión. Regenera el código de otra persona y revoca sus sesiones.
→ `200 { accessCode, participant }` · `403 not_host` · `404 participant_not_found`

### GET /api/rooms/:code
→ `200 { room, me|null, participants, gifts|wish+draw }`

### GET /api/me
→ `200 { me|null, rooms: [{ code, name, mode }] }`

### POST /api/logout
→ `200 { ok: true }`

### Modo lista — regalos
- `POST /api/rooms/:code/gifts` body `{ title, notes?, imageUrl?, buyUrl? }` → `201 { gift }` (solo dueño de la lista; requiere sesión y pertenencia a la sala)
- `PATCH /api/gifts/:id` body parcial → `200 { gift }` (solo el dueño; si ya está tomado, editarlo lo libera)
- `DELETE /api/gifts/:id` → `200 { ok: true }` (dueño; si estaba tomado, se libera)
- `POST /api/gifts/:id/claim` → `200 { gift }` — toma el regalo. No puedes tomar un regalo de tu propia lista (422 `own_gift`). Si ya está tomado por otro → 409 `already_claimed`. Si lo tomaste tú → idempotente.
- `POST /api/gifts/:id/release` → `200 { gift }` — suelta lo que tomaste (solo quien lo tomó).
- Lista ordenada por dueño y luego por creación.

`listRoomData` participa en `GET /api/rooms/:code`:
`{ participants: [{ ...participant, giftCount }], gifts: [gift...] }`
donde `giftCount` = cuántos regalos cargó esa persona.

### Modo secreto — listas de deseos y sorteo
- `PUT /api/rooms/:code/wishlist` body `{ items: [{ title, notes?, imageUrl?, buyUrl? }, ...] }` (1–10 ítems, reemplaza la lista propia) → `200 { wish: [wishItem...] }`
- `POST /api/rooms/:code/draw` (solo host, ≥ 3 participantes, todos con al menos 1 ítem de deseo, estado `open`) → `200 { ok, status: "drawn", notified: 3, mailProvider: "outbox"|"resend" }`
  Errores: 403 `not_host`, 409 `already_drawn`, 422 `not_enough_people`, 422 `missing_wishlists` (con `details: [nombres]`).
- `GET /api/rooms/:code/assignments` → solo host y solo tras el sorteo: `200 { assignments: [{ giver: participant, receiver: participant, wish: [wishItem...] }] }`

`secretRoomData` produce:
```json
{
  "participants": [ { "id":1, "name":"Ana", "initials":"AN", "isHost":true, "wishCount": 4, "ready": true } ],
  "wish": [ { "participantId": 3, "name": "Pedrito", "initials":"PE", "items": [wishItem...] } ],
  "draw": {
    "status": "open",
    "canDraw": true,
    "iAmHost": true,
    "drawnAt": null,
    "myAssignment": null
  }
}
```
Tras el sorteo, `myAssignment` = `{ "receiver": participant, "items": [wishItem...] }` solo para el participante autenticado; el host además ve `assignments` completos.
**Privacidad:** nadie ve el `myAssignment` de otro. `wish` (las listas de deseos) sí es público para los participantes de la sala.

## Correo
`sendMail({ to, subject, text, html, roomId })` → guarda siempre en `outbox` (tabla + `data/outbox/*.json`) y, si existe `RESEND_API_KEY`, además lo envía por Resend. Un fallo de Resend no interrumpe el sorteo.

La bandeja de desarrollo (`GET /dev/mail`, `GET /api/dev/mail`, `GET /api/dev/mail/:id`, `DELETE /api/dev/mail`) **solo existe cuando el servidor escucha en loopback** (`HOST=127.0.0.1|localhost|::1`). Se apaga con `REGALITOS_DEV_MAIL=0` y se fuerza con `REGALITOS_DEV_MAIL=1`; deshabilitada responde 404.

## Sorteo
Derangement aleatorio con `crypto.randomInt`: nadie se saca a sí mismo, todos aparecen exactamente una vez como receptor. Se persiste en `assignments(room_id, giver_id, receiver_id)` y el estado de la sala pasa a `drawn` de forma atómica. Si la sala ya está sorteada no se vuelve a sortear.

## Errores estándar
`room_not_found`, `code_required`, `bad_code`, `code_locked`, `host_required`, `not_joined`, `own_gift`, `already_claimed`, `not_owner`, `bad_mode`, `missing_field`, `bad_url`, `bad_email`, `too_long`, `not_host`, `already_drawn`, `not_enough_people`, `missing_wishlists`, `room_closed`, `bad_json`, `not_found`, `method_not_allowed`, `internal_error`.
