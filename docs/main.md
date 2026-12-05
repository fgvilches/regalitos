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

- **Cero dependencias.** Solo la stdlib de Node (HTTP, `node:sqlite`, `node:crypto`, `fetch`). Se arranca con `node server.js` y no hay paso de build.
- **Identidad liviana.** Nombre + correo, sesión en cookie `reg_session` (HttpOnly, SameSite=Lax, 120 días). El correo es la llave para volver a entrar; si se repite en la sala, se reusa el participante.
- **Privacidad del sorteo.** Cada participante solo ve su propia asignación. El anfitrión ve el mapa completo. Las listas de deseos sí son públicas dentro de la sala (es su propósito).
- **Correo honesto.** Sin proveedor conectado, los correos quedan en la bandeja local (`outbox` + `data/outbox/*.json`) y en `/dev/mail`. Con `RESEND_API_KEY` salen por Resend, y si falla no se pierde el sorteo.

## Piezas

- [[API]] — contrato HTTP completo (endpoints, formas JSON, códigos de error).
- [[DATOS]] — esquema SQLite y el algoritmo de sorteo.
- [[UI]] — páginas, estados y decisiones de diseño del frontend.
- `tests/e2e.mjs` — 35 pruebas end-to-end contra el servidor real.

## Arranque

```bash
node server.js              # http://127.0.0.1:4321
node tests/e2e.mjs          # suite completa
```

`PORT`, `HOST`, `BASE_URL`, `REGALITOS_DATA`, `REGALITOS_DEV_MAIL`, `RESEND_API_KEY`, `RESEND_FROM`.

## Estado

Implementado y verificado: ambos modos, sorteo con derangement, reclamos idempotentes, validaciones, bandeja de correo, vistas responsive (lista y secreto) y suite e2e en verde (35/35).

Concurrencia: claim, release, join, sorteo y wishlist se resuelven con `UPDATE` condicional o transacción (`BEGIN IMMEDIATE`), revalidando estado dentro de la transacción; `PRAGMA busy_timeout=5000` evita 500 por contención de SQLite.

## Límite conocido (importante)

La identidad es **nombre + correo**, sin verificación. Quien conozca el correo de otra persona puede volver a entrar a la sala con ese correo y heredar su identidad — incluido el rol de anfitrión si es el correo del host. Es una consecuencia del diseño pedido (cookie + mail), no un olvido; para cerrarlo hace falta verificación de correo (magic link) o un código personal por participante.

## Pendiente / ideas

- Verificación de correo para cerrar la suplantación por correo conocido.
- Botón de editar regalo en la UI (el endpoint existe).
- Rate limit para códigos de sala y para el join.
- Envío SMTP propio si no se quiere depender de Resend.
