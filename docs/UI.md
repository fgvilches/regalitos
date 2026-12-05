---
tags: [proyecto, regalitos, ui, css, accesibilidad]
---

# Interfaz

Parte de [[main]]. Sin framework ni build: HTML estático servido desde `public/`, módulos ES y un solo `style.css`.

## Archivos

| Archivo | Función |
|---|---|
| `public/index.html` + `assets/app.js` | Landing: crear sala (selector de modo) y entrar con código. |
| `public/room.html` + `assets/room.js` | Sala; renderiza según `room.mode` y si hay sesión. |
| `public/mail.html` + `assets/mail.js` | Bandeja de correo de desarrollo (`/dev/mail`). |
| `public/assets/api.js` | `api()`, `toast()`, `el()`, `safeUrl()`, iniciales y tiempo relativo. |
| `public/assets/style.css` | Sistema visual completo. |

Rutas: `/` landing, `/s/:code` sala (el servidor devuelve `room.html`), `/dev/mail` bandeja.

## Sistema visual

- Fondo con tres "blobs" difuminados sobre `#0b0813`; animación desactivada con `prefers-reduced-motion`.
- Tarjetas `backdrop-filter: blur(22px)` con borde translúcido y sombra amplia; radios 22px (14px en controles).
- Acento degradado violeta → melocotón → menta; texto principal `#f6f3ff`, secundarios `--muted`/`--faint` ajustados para contraste AA sobre el fondo oscuro.
- Mobile-first: una columna hasta 700px, grillas de 2–3 columnas después. Probado a 390px sin desbordes.

## Estados de la sala

- **Sin sesión:** panel de entrada con nombre y correo; el texto cambia según modo y si el sorteo ya ocurrió.
- **Lista, con sesión:** formulario para agregar regalo, "Mi lista" y "Regalos de la sala" agrupados por dueño. Botones: `Tomar`, `Soltarlo`, `Quitar`. El resumen dice "N de M tomados". Un regalo tomado muestra **"Tomado"** sin nombre; solo quien lo tomó ve "Lo tomaste tú" — el vínculo regalo → persona no se publica.
- **Secreto, antes del sorteo:** editor de 1–10 ítems (título, link, nota), lista de participantes con estado "listo/falta" y panel del anfitrión con el botón de sorteo (deshabilitado hasta que todos tengan lista).
- **Secreto, después del sorteo:** tarjeta grande "Te toca regalarle a X" con las opciones del receptor; el anfitrión además despliega todas las asignaciones. El editor de deseos se oculta.

## Decisiones

- **Sin `innerHTML` con datos de usuario.** Todo se construye con `el()` y `textContent`; los links pasan por `safeUrl()` (solo http/https).
- **Refresco suave cada 15 s** (sin websockets) y se salta si el usuario está escribiendo en el editor de deseos o en el formulario de regalo, para no pisar input.
- **Preferencias mínimas:** nombre y correo en `localStorage` para precargar formularios.
- **Errores visibles:** banner con `role="alert"` en cada formulario y toasts para acciones puntuales.
- **Atributo `hidden` reforzado** con `[hidden]{display:none!important}` porque los componentes usan `display:grid`.
