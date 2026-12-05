---
tags: [proyecto, regalitos, sqlite, datos]
---

# Datos y sorteo

Parte de [[main]]. Esquema definido en `src/db.js` (se aplica con `CREATE TABLE IF NOT EXISTS` al abrir la base; no hay migraciones numeradas todavía).

## Tablas

| Tabla | Rol |
|---|---|
| `rooms` | Una sala: `code` único de 8 caracteres, `mode` (`lista`/`secreto`), `name`, `status` (`open`/`drawn`), `drawn_at`. |
| `participants` | Persona dentro de una sala: `name`, `email`, `is_host`. Índice único `(room_id, lower(email))`: el correo identifica a la persona dentro de la sala. |
| `sessions` | Token de sesión → participante, con `expires_at`. |
| `gifts` | Modo lista: regalo de un `owner_id`, con `claimed_by` y `claimed_at`. |
| `wish_items` | Modo secreto: opciones de regalo de un participante, con `position` para el orden. |
| `assignments` | Resultado del sorteo: `(room_id, giver_id, receiver_id)`, PK en `(room_id, giver_id)`. |
| `outbox` | Correos enviados o guardados, con `provider` (`outbox`/`resend`). |

## Reglas que sostienen la integridad

- **Reclamo idempotente:** tomar un regalo dos veces con el mismo participante devuelve el mismo estado; reclamarlo cuando lo tiene otro responde 409.
- **Editar libera:** si el dueño cambia un regalo que ya estaba tomado, se limpia `claimed_by`. El que lo había tomado pudo haber visto otra versión.
- **Borrar arrastra:** `ON DELETE CASCADE` en salas y participantes; los regalos tomados de un participante borrado quedan liberados (`SET NULL`).
- **Sorteo atómico:** `BEGIN IMMEDIATE` → insertar asignaciones → `rooms.status='drawn'` → `COMMIT`. Si algo falla, rollback y la sala sigue `open`.
- **Un solo sorteo:** con `status='drawn'` el endpoint responde 409 y la sala deja de aceptar gente nueva (`room_closed`), salvo quienes ya estaban inscritos.

## Algoritmo de sorteo

`derangement(ids, randomInt)` en `src/secret.js`:

1. Fisher–Yates con `crypto.randomInt` sobre la lista de ids.
2. Se acepta la permutación solo si **ningún** `shuffled[i] === ids[i]` (nadie se saca a sí mismo).
3. Hasta 500 intentos; si no converge (caso raro, con pocas personas), rotación garantizada: `ids[i] → ids[i+1]`.

La lista de receptores es una permutación de la de dadores, así que cada persona aparece exactamente una vez como receptor. Requisitos previos: al menos 3 participantes y todos con al menos un ítem de deseo.

## Correo

`sendMail()` siempre escribe en `outbox` y en `data/outbox/`; además intenta Resend si hay `RESEND_API_KEY`. Un fallo de Resend no interrumpe el sorteo: se registra y el correo queda en la bandeja local.
