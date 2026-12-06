---
tags: [proyecto, regalitos, node, sqlite, web]
---

# Regalitos — documento base

App web para organizar regalos en grupo. Dos modalidades en la misma base de datos:

| Modo | Qué hace |
|---|---|
| **Lista** | Sala con link privado; cada persona carga sus regalos; cualquiera los "toma" (se marca que lo compra) y puede soltarlos. |
| **Amigo secreto** | Sala con participantes; cada uno deja 1–10 opciones; el anfitrión lanza el sorteo y a cada uno le llega por correo a quién le toca. |

## Principios

- **Cero dependencias en local.** Solo la stdlib de Node (HTTP, `node:sqlite`, `node:crypto`, `fetch`). El modo Postgres agrega una única dependencia, `pg`. No hay paso de build.
- **Identidad con código de acceso.** Nombre + correo + código personal (`XXXX-XXXX`, 40 bits, guardado con scrypt). La sesión vive en la cookie `reg_session` (HttpOnly, SameSite=Lax, Secure en producción, 120 días). Si se pierde la cookie, el correo + código devuelven la identidad; el anfitrión puede regenerar el código de cualquiera.
- **Privacidad del sorteo.** Cada participante solo ve su propia asignación. El anfitrión ve el mapa completo. Las listas de deseos sí son públicas dentro de la sala (es su propósito).
- **Correo honesto.** Sin proveedor conectado, los correos quedan en la bandeja local (`outbox` + `data/outbox/*.json`) y en `/dev/mail`. Con `RESEND_API_KEY` salen por Resend, y si falla no se pierde el sorteo.

## Piezas

- [[API]] — contrato HTTP completo (endpoints, formas JSON, códigos de error).
- [[DATOS]] — esquema SQLite y el algoritmo de sorteo.
- [[UI]] — páginas, estados y decisiones de diseño del frontend.
- `tests/e2e.mjs` — 40 pruebas end-to-end contra el servidor real.

## Arranque

```bash
node server.js              # http://127.0.0.1:4321
node tests/e2e.mjs          # suite completa
```

`PORT`, `HOST`, `BASE_URL`, `REGALITOS_DATA`, `REGALITOS_DEV_MAIL`, `RESEND_API_KEY`, `RESEND_FROM`.

## Estado

Implementado y verificado: ambos modos, sorteo con derangement, reclamos idempotentes, validaciones, bandeja de correo, vistas responsive (lista y secreto) y suite e2e en verde (44/44).

Concurrencia: claim, release, join, sorteo y wishlist se resuelven con `UPDATE` condicional o transacción (`BEGIN IMMEDIATE`), revalidando estado dentro de la transacción; `PRAGMA busy_timeout=5000` evita 500 por contención de SQLite.

## Límite conocido (importante)

La identidad es **nombre + correo + código de acceso**. El correo identifica, el código autentica: sin cookie y sin código, un `join` con un correo existente responde `409 code_required`. Ocho intentos fallidos bloquean el correo 15 minutos (`429 code_locked`). El código en claro solo se muestra al crearlo o al regenerarlo; el servidor guarda `scrypt(code, salt)`. Regenerar código cierra las sesiones de esa persona excepto la que lo pidió. Riesgo residual: quien comparta su código comparte su identidad; el anfitrión puede regenerarlo.

## Pendiente / ideas

- Verificación de correo para cerrar la suplantación por correo conocido.
- Botón de editar regalo en la UI (el endpoint existe).
- Rate limit para códigos de sala y para el join (contador persistido por participante, bloqueo de 15 min).
- Envío SMTP propio si no se quiere depender de Resend.
