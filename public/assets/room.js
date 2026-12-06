import { api, el, showError, toast, initials, safeUrl, relativeTime, copyText, showAccessCode, revealCodeField } from './api.js';

const code = location.pathname.split('/').filter(Boolean).pop().toUpperCase();
const MAX_WISH = 10;

const $ = (id) => document.getElementById(id);
const dom = {
  loading: $('loading'),
  name: $('room-name'),
  modeBadge: $('room-mode'),
  code: $('room-code'),
  copy: $('copy-link'),
  whoami: $('whoami'),
  joinPanel: $('join-panel'),
  joinCopy: $('join-copy'),
  joinForm: $('join-form'),
  joinError: $('join-error'),
  accessPanel: $('access-panel'),
  accessEmail: $('access-email'),
  rotateOwn: $('rotate-own'),
  hostCodes: $('host-codes'),
  hostCodesList: $('host-codes-list'),
  listaView: $('lista-view'),
  giftForm: $('gift-form'),
  giftError: $('gift-error'),
  myGifts: $('my-gifts'),
  myListCount: $('my-list-count'),
  allGifts: $('all-gifts'),
  claimedSummary: $('claimed-summary'),
  secretoView: $('secreto-view'),
  revealSlot: $('reveal-slot'),
  wishBlock: $('my-wish-block'),
  wishForm: $('wish-form'),
  wishRows: $('wish-rows'),
  wishCount: $('wish-count'),
  wishError: $('wish-error'),
  wishLists: $('wish-lists'),
  people: $('people'),
  readyCount: $('ready-count'),
  drawPanel: $('draw-panel'),
};

let state = null;
let wishDirty = false;
let giftDirty = false;
let joinDirty = false;
let drawing = false;
let giftSaving = false;
let wishRowSeq = 0;

/* ---------------- helpers de vista ---------------- */

function isEditing() {
  const active = document.activeElement;
  return wishDirty || giftDirty || joinDirty || drawing || giftSaving
    || dom.wishForm.contains(active)
    || dom.giftForm.contains(active)
    || dom.joinForm.contains(active);
}

function avatar(name, size = '') {
  return el('div', { class: `avatar ${size}`.trim(), 'aria-hidden': 'true', text: initials(name) });
}

function personRow(participant, extra) {
  return el('div', { class: 'person' }, [
    avatar(participant.name),
    el('div', {}, [
      el('div', { class: 'person-name', text: participant.name }),
      extra ? el('div', { class: 'person-sub', text: extra }) : null,
    ]),
  ]);
}

function giftCard(gift, { mine = false } = {}) {
  const image = safeUrl(gift.imageUrl);
  const buy = safeUrl(gift.buyUrl);
  const claimed = Boolean(gift.claimed);

  const actions = [];
  if (buy) {
    actions.push(
      el('a', { class: 'btn btn-sm btn-ghost', href: buy, target: '_blank', rel: 'noopener noreferrer', text: 'Ver tienda' }),
    );
  }
  if (!mine && !gift.isMine && !claimed) {
    actions.push(
      el('button', {
        class: 'btn btn-sm',
        type: 'button',
        text: 'Tomar',
        'aria-label': `Tomar el regalo ${gift.title}`,
        onClick: () => claimGift(gift, true),
      }),
    );
  }
  if (!mine && !gift.isMine && gift.claimedByMe) {
    actions.push(
      el('button', {
        class: 'btn btn-sm btn-ghost',
        type: 'button',
        text: 'Soltarlo',
        'aria-label': `Soltar el regalo ${gift.title}`,
        onClick: () => claimGift(gift, false),
      }),
    );
  }
  if (mine) {
    actions.push(
      el('button', {
        class: 'btn btn-sm btn-danger',
        type: 'button',
        text: 'Quitar',
        'aria-label': `Quitar ${gift.title} de mi lista`,
        onClick: () => deleteGift(gift),
      }),
    );
  }

  return el('article', { class: `gift${claimed ? ' is-claimed' : ''}` }, [
    el('div', { class: 'gift-top' }, [
      image ? el('img', { class: 'gift-thumb', src: image, alt: '', loading: 'lazy' }) : null,
      el('div', { style: 'min-width:0' }, [
        el('h3', { class: 'gift-title', text: gift.title }),
        gift.notes ? el('p', { class: 'gift-notes', text: gift.notes }) : null,
      ]),
    ]),
    claimed
      ? el('span', { class: 'claimed-tag' }, [
          el('span', { 'aria-hidden': 'true', text: '✓' }),
          gift.claimedByMe ? 'Lo tomaste tú' : 'Tomado',
        ])
      : el('span', { class: 'person-sub', text: gift.isMine ? 'Tu regalo' : 'Disponible' }),
    actions.length ? el('div', { class: 'gift-actions' }, actions) : null,
  ]);
}

/* ---------------- datos ---------------- */

async function load({ silent = false } = {}) {
  try {
    const data = await api(`/api/rooms/${code}`);
    if (silent && isEditing()) return;
    state = data;
    render();
  } catch (err) {
    if (silent) return;
    dom.loading.hidden = false;
    dom.loading.setAttribute('role', 'alert');
    dom.loading.textContent =
      err.code === 'room_not_found' ? 'Esa sala no existe. Revisa el link con quien te lo mandó.' : err.message;
  }
  if (silent) return;
}

function render() {
  const { room, me } = state;
  dom.loading.hidden = true;
  dom.loading.removeAttribute('role');
  document.title = `${room.name} — Regalitos`;
  dom.name.textContent = room.name;
  dom.modeBadge.textContent = room.mode === 'lista' ? 'Lista compartida' : 'Amigo secreto';
  dom.modeBadge.className = `badge${room.mode === 'secreto' ? ' accent' : ''}`;
  dom.code.textContent = room.code;
  dom.copy.disabled = !room.url;

  dom.whoami.hidden = !me;
  if (me) {
    dom.whoami.replaceChildren(
      avatar(me.name, 'lg'),
      el('div', {}, [
        el('div', { class: 'person-name', text: me.name }),
        el('div', { class: 'person-sub', text: me.isHost ? 'Anfitrión · ' + me.email : me.email }),
      ]),
    );
  }

  dom.joinPanel.hidden = Boolean(me);
  if (!me) {
    dom.joinCopy.textContent =
      room.mode === 'lista'
        ? 'Deja tu nombre y correo para cargar tu lista y reservar regalos.'
        : room.status === 'drawn'
          ? 'El sorteo ya se hizo. Si estabas inscrito, entra con el mismo correo para ver qué te tocó.'
          : 'Deja tu nombre y correo para entrar a la sala y cargar tus opciones.';
    if (!joinDirty && !dom.joinForm.contains(document.activeElement)) {
      dom.joinForm.elements.name.value = localStorage.getItem('reg:name') || '';
      dom.joinForm.elements.email.value = localStorage.getItem('reg:email') || '';
    }
  }

  dom.accessPanel.hidden = !me;
  if (me) {
    dom.accessEmail.textContent = `Entras como ${me.name} · ${me.email}`;
    dom.hostCodes.hidden = !me.isHost;
    dom.hostCodesList.replaceChildren(
      ...state.participants.map((p) => el('div', { class: 'host-code-row' }, [
        el('span', { text: p.isHost ? `${p.name} (tú)` : p.name }),
        el('button', {
          class: 'btn btn-sm btn-ghost',
          type: 'button',
          text: 'Nuevo código',
          onclick: async (event) => {
            const btn = event.currentTarget;
            btn.disabled = true;
            try {
              const res = await api(`/api/rooms/${code}/participants/${p.id}/code`, { method: 'POST' });
              showAccessCode(res.accessCode, { title: `Código nuevo para ${p.name}` });
            } catch (err) {
              toast(err.message);
            } finally {
              btn.disabled = false;
            }
          },
        }),
      ])),
    );
  }

  dom.listaView.hidden = room.mode !== 'lista' || !me;
  dom.secretoView.hidden = room.mode !== 'secreto' || !me;

  if (room.mode === 'lista' && me) renderLista();
  if (room.mode === 'secreto' && me) renderSecreto();
}

function renderLista() {
  const { gifts, me } = state;
  const mine = gifts.filter((gift) => gift.owner.id === me.id);
  dom.myListCount.textContent = mine.length ? `${mine.length} regalo${mine.length === 1 ? '' : 's'}` : '';
  dom.myGifts.replaceChildren(
    ...(mine.length ? mine.map((gift) => giftCard(gift, { mine: true })) : [el('p', { class: 'empty', text: 'Tu lista está vacía. Agrega el primero arriba.' })]),
  );

  const claimed = gifts.filter((gift) => gift.claimed).length;
  dom.claimedSummary.textContent = gifts.length ? `${claimed} de ${gifts.length} tomados` : '';

  const byOwner = new Map();
  for (const gift of gifts) {
    if (!byOwner.has(gift.owner.id)) byOwner.set(gift.owner.id, { owner: gift.owner, gifts: [] });
    byOwner.get(gift.owner.id).gifts.push(gift);
  }
  const blocks = [...byOwner.values()].map(({ owner, gifts: list }) =>
    el('div', { class: 'owner-block' }, [
      el('div', { class: 'owner-label' }, [avatar(owner.name), el('span', { text: `${owner.name}${owner.id === me.id ? ' (tú)' : ''}` })]),
      el('div', { class: 'gift-grid' }, list.map((gift) => giftCard(gift, { mine: false }))),
    ]),
  );
  dom.allGifts.replaceChildren(
    ...(blocks.length ? blocks : [el('p', { class: 'empty', text: 'Todavía nadie cargó regalos.' })]),
  );
}

function makeWishRow(item = {}, number = 1) {
  const rowId = `wish-row-${++wishRowSeq}`;
  const row = el('div', { class: 'wish-row' }, [
    el('span', { class: 'num', 'aria-hidden': 'true', text: String(number) }),
    el('div', { class: 'body stack' }, [
      el('label', { class: 'sr-only', htmlFor: `${rowId}-title`, dataset: { wishLabel: 'title' }, text: `Regalo ${number} que te gustaría` }),
      el('input', {
        id: `${rowId}-title`,
        name: 'title',
        maxlength: 120,
        placeholder: 'Regalo que te gustaría',
        required: true,
        value: item.title || '',
      }),
      el('div', { class: 'grid-2' }, [
        el('label', { class: 'sr-only', htmlFor: `${rowId}-buy`, dataset: { wishLabel: 'buy' }, text: `Link de compra del regalo ${number}` }),
        el('input', { id: `${rowId}-buy`, name: 'buyUrl', type: 'url', maxlength: 1000, placeholder: 'Link (opcional)', value: item.buyUrl || '' }),
        el('label', { class: 'sr-only', htmlFor: `${rowId}-notes`, dataset: { wishLabel: 'notes' }, text: `Nota del regalo ${number}` }),
        el('input', { id: `${rowId}-notes`, name: 'notes', maxlength: 500, placeholder: 'Nota (opcional)', value: item.notes || '' }),
      ]),
    ]),
    el('button', {
      class: 'btn btn-sm btn-ghost wish-remove',
      type: 'button',
      text: '×',
      'aria-label': `Quitar regalo ${number}`,
      onClick: (event) => {
        const rows = [...dom.wishRows.querySelectorAll('.wish-row')];
        const current = event.currentTarget.closest('.wish-row');
        if (rows.length === 1) {
          current.querySelectorAll('input').forEach((input) => { input.value = ''; });
          current.querySelector('input').focus();
          wishDirty = true;
          showError(dom.wishError, '');
          return;
        }
        const index = rows.indexOf(current);
        current.remove();
        wishDirty = true;
        renumberWish();
        const remaining = [...dom.wishRows.querySelectorAll('.wish-row')];
        const target = remaining[Math.min(index, remaining.length - 1)];
        (target?.querySelector('input') || $('add-wish')).focus();
      },
    }),
  ]);
  return row;
}

function renumberWish() {
  [...dom.wishRows.querySelectorAll('.wish-row')].forEach((row, index) => {
    const number = index + 1;
    row.querySelector('.num').textContent = String(number);
    row.querySelector('[data-wish-label="title"]').textContent = `Regalo ${number} que te gustaría`;
    row.querySelector('[data-wish-label="buy"]').textContent = `Link de compra del regalo ${number}`;
    row.querySelector('[data-wish-label="notes"]').textContent = `Nota del regalo ${number}`;
    row.querySelector('.wish-remove').setAttribute('aria-label', `Quitar regalo ${number}`);
  });
}

function renderWishEditor() {
  const myWish = state.wish.find((entry) => entry.participantId === state.me.id);
  const items = myWish?.items?.length ? myWish.items : [{}];
  const drawn = state.draw.status === 'drawn';

  dom.wishRows.replaceChildren(...items.map((item, index) => makeWishRow(item, index + 1)));
  renumberWish();
  dom.wishForm.querySelectorAll('input, button').forEach((node) => {
    node.disabled = drawn;
  });
  dom.wishForm.hidden = false;
  $('wish-submit').textContent = drawn ? 'Lista cerrada por el sorteo' : 'Guardar mi lista';
  dom.wishCount.textContent = drawn
    ? 'El sorteo ya se hizo'
    : `${myWish?.items?.length || 0} de ${MAX_WISH} guardados`;
  wishDirty = false;
}

function wishListBlock(entry) {
  return el('div', { class: 'glass card' }, [
    el('div', { class: 'owner-label' }, [avatar(entry.name), el('span', { text: `${entry.name}${entry.participantId === state.me.id ? ' (tú)' : ''}` })]),
    entry.items.length
      ? el('div', { style: 'margin-top:10px' }, entry.items.map((item) => {
          const buy = safeUrl(item.buyUrl);
          return el('div', { class: 'wish-row' }, [
            el('span', { class: 'num', text: String(item.position + 1) }),
            el('div', { class: 'body' }, [
              el('div', { text: item.title }),
              item.notes ? el('div', { class: 'person-sub', text: item.notes }) : null,
              buy ? el('a', { href: buy, target: '_blank', rel: 'noopener noreferrer', text: 'Ver tienda' }) : null,
            ]),
          ]);
        }))
      : el('p', { class: 'empty', text: 'Todavía sin opciones' }),
  ]);
}

function renderReveal() {
  const { myAssignment } = state.draw;
  if (!myAssignment) {
    dom.revealSlot.replaceChildren();
    return;
  }
  dom.revealSlot.replaceChildren(
    el('section', { class: 'reveal', 'aria-labelledby': 'reveal-title' }, [
      el('h2', { id: 'reveal-title', text: 'Te toca regalarle a' }),
      el('div', { class: 'who', text: myAssignment.receiver.name }),
      el('p', { class: 'hint', text: 'Estas son las ideas que dejó. Búscalas cuando quieras; nadie más ve esta pantalla.' }),
      el('div', { class: 'gift-grid', style: 'width:100%;text-align:left' }, myAssignment.items.map((item) => {
        const buy = safeUrl(item.buyUrl);
        return el('article', { class: 'gift' }, [
          el('h3', { class: 'gift-title', text: item.title }),
          item.notes ? el('p', { class: 'gift-notes', text: item.notes }) : null,
          buy ? el('a', { class: 'btn btn-sm btn-ghost', href: buy, target: '_blank', rel: 'noopener noreferrer', text: 'Ver tienda' }) : null,
        ]);
      })),
    ]),
  );
}

function renderDrawPanel() {
  const { draw, participants } = state;
  if (!draw.iAmHost) {
    dom.drawPanel.hidden = true;
    return;
  }
  dom.drawPanel.hidden = false;
  const assignmentsOpen = dom.drawPanel.querySelector('details')?.open === true;
  dom.drawPanel.replaceChildren();

  if (draw.status === 'drawn') {
    dom.drawPanel.append(
      el('h2', { text: 'Sorteo hecho' }),
      el('p', {
        class: 'hint',
        text: draw.delivered
          ? `Se avisó por correo a ${participants.length} ${participants.length === 1 ? 'persona' : 'personas'} ${relativeTime(draw.drawnAt)}.`
          : `Sorteo hecho ${relativeTime(draw.drawnAt)} con ${participants.length} ${participants.length === 1 ? 'persona' : 'personas'}. El correo no está configurado: cada uno ve su asignación al entrar a la sala.`,
      }),
      el('details', { class: 'assignments' }, [
        el('summary', { text: 'Ver todas las asignaciones' }),
        el('div', { id: 'assign-list' }, [el('p', { class: 'hint', text: 'Cargando…' })]),
      ]),
    );
    const details = dom.drawPanel.querySelector('details');
    const slot = dom.drawPanel.querySelector('#assign-list');
    const loadAssignments = async () => {
      if (slot.dataset.loading) return;
      slot.dataset.loading = 'true';
      try {
        const data = await api(`/api/rooms/${code}/assignments`);
        slot.replaceChildren(
          ...data.assignments.map((row) =>
            el('div', { class: 'assign-row' }, [
              el('span', { text: row.giver.name }),
              el('span', { class: 'arrow', text: '→' }),
              el('span', { text: row.receiver.name }),
            ]),
          ),
        );
      } catch (err) {
        slot.replaceChildren(el('p', { class: 'hint', text: err.message }));
      } finally {
        delete slot.dataset.loading;
      }
    };
    details.addEventListener('toggle', () => {
      if (details.open) loadAssignments();
    });
    if (assignmentsOpen) {
      details.open = true;
      loadAssignments();
    }
    return;
  }

  const missing = participants.filter((p) => !p.ready);
  const minPeople = draw.minPeople || 3;
  const blockers = [];
  if (participants.length < minPeople) {
    const faltan = minPeople - participants.length;
    blockers.push(
      `Falta${faltan === 1 ? '' : 'n'} ${faltan} persona${faltan === 1 ? '' : 's'}: el sorteo necesita al menos ${minPeople} y hay ${participants.length}. Comparte el link de la sala.`,
    );
  }
  if (missing.length) {
    const nombres = missing.map((p) => p.name).join(', ');
    blockers.push(
      `Falta la lista de ${nombres}. Cada persona necesita al menos una idea (no tiene que ser exacta: "un libro", "algo para la cocina").`,
    );
  }

  dom.drawPanel.append(
    el('h2', { text: 'Lanzar el sorteo' }),
    blockers.length
      ? el('ul', { class: 'draw-blockers', id: 'draw-blockers' }, blockers.map((b) => el('li', { text: b })))
      : el('p', {
          class: 'hint',
          id: 'draw-blockers',
          text: `Todo listo: ${participants.length} personas con su lista. El sorteo reparte las asignaciones y no se puede deshacer; cada uno las ve al entrar a la sala.`,
        }),
    el('div', { class: 'gift-actions', style: 'margin-top:12px' }, [
      el('button', {
        class: 'btn btn-primary',
        type: 'button',
        text: 'Lanzar sorteo',
        disabled: !state.draw.canDraw,
        title: blockers.length ? blockers.join(' ') : 'Todo listo para sortear',
        'aria-describedby': 'draw-blockers',
        onClick: launchDraw,
      }),
    ]),
  );
}

function renderSecreto() {
  renderReveal();
  if (state.draw.status === 'open') {
    dom.wishBlock.hidden = false;
    renderWishEditor();
  } else {
    dom.wishBlock.hidden = true;
    dom.wishRows.replaceChildren();
    dom.wishCount.textContent = 'Cerrada por el sorteo';
  }

  dom.wishLists.replaceChildren(
    ...state.wish.map((entry) => wishListBlock(entry)),
  );

  dom.people.replaceChildren(
    ...state.participants.map((p) =>
      personRow(p, p.ready ? `${p.wishCount} ${p.wishCount === 1 ? 'opción' : 'opciones'}` : 'Falta su lista'),
    ),
  );
  const ready = state.participants.filter((p) => p.ready).length;
  dom.readyCount.textContent = `${ready} de ${state.participants.length} listos`;
  renderDrawPanel();
}

/* ---------------- acciones ---------------- */

async function claimGift(gift, claim) {
  try {
    await api(`/api/gifts/${gift.id}/${claim ? 'claim' : 'release'}`, { method: 'POST' });
    toast(claim ? `Tomaste ${gift.title}` : `Soltaste ${gift.title}`);
    await load();
  } catch (err) {
    toast(err.message);
    await load();
  }
}

async function deleteGift(gift) {
  if (!confirm(`¿Quitar «${gift.title}» de tu lista?`)) return;
  try {
    await api(`/api/gifts/${gift.id}`, { method: 'DELETE' });
    toast('Regalo quitado');
    await load();
  } catch (err) {
    toast(err.message);
  }
}

async function launchDraw(event) {
  if (drawing) return;
  if (!confirm('¿Lanzar el sorteo ahora? No se puede deshacer.')) return;
  const button = event?.currentTarget;
  drawing = true;
  if (button) {
    button.disabled = true;
    button.textContent = 'Lanzando…';
  }
  try {
    const result = await api(`/api/rooms/${code}/draw`, { method: 'POST' });
    toast(result.delivered ? `Sorteo listo: ${result.notified} ${result.notified === 1 ? 'correo enviado' : 'correos enviados'}` : 'Sorteo listo. Cada uno ve su asignación en la sala.');
    await load();
  } catch (err) {
    if (err.code === 'missing_wishlists' && Array.isArray(err.details)) {
      toast(`Faltan listas: ${err.details.join(', ')}`);
    } else {
      toast(err.message);
    }
    await load();
  } finally {
    drawing = false;
    if (button?.isConnected) {
      button.disabled = false;
      button.textContent = 'Lanzar sorteo';
    }
  }
}

/* ---------------- eventos ---------------- */

dom.joinForm.addEventListener('submit', async (event) => {
  event.preventDefault();
  showError(dom.joinError, '');
  const data = new FormData(dom.joinForm);
  const name = String(data.get('name') || '').trim();
  const mail = String(data.get('email') || '').trim();
  const accessCode = String(data.get('accessCode') || '').trim();
  if (!name || !mail) {
    showError(dom.joinError, 'Necesitas nombre y correo.');
    return;
  }
  try {
    const res = await api(`/api/rooms/${code}/join`, {
      method: 'POST',
      body: { name, email: mail, ...(accessCode ? { accessCode } : {}) },
    });
    localStorage.setItem('reg:name', name);
    localStorage.setItem('reg:email', mail);
    joinDirty = false;
    if (res.accessCode) showAccessCode(res.accessCode);
    await load();
  } catch (err) {
    if (err.code === 'code_required' || err.code === 'bad_code') revealCodeField(dom.joinForm);
    showError(dom.joinError, err.message);
  }
});

dom.rotateOwn.addEventListener('click', async () => {
  const btn = dom.rotateOwn;
  btn.disabled = true;
  try {
    const res = await api('/api/me/code', { method: 'POST' });
    showAccessCode(res.accessCode, { title: 'Tu código nuevo' });
  } catch (err) {
    toast(err.message);
  } finally {
    btn.disabled = false;
  }
});

dom.giftForm.addEventListener('submit', async (event) => {
  event.preventDefault();
  if (giftSaving) return;
  showError(dom.giftError, '');
  const data = new FormData(dom.giftForm);
  const body = {
    title: String(data.get('title') || '').trim(),
    buyUrl: String(data.get('buyUrl') || '').trim() || undefined,
    imageUrl: String(data.get('imageUrl') || '').trim() || undefined,
    notes: String(data.get('notes') || '').trim() || undefined,
  };
  if (!body.title) {
    showError(dom.giftError, 'Ponle un título al regalo.');
    return;
  }
  const button = dom.giftForm.querySelector('button[type="submit"]');
  giftSaving = true;
  button.disabled = true;
  button.textContent = 'Agregando…';
  try {
    await api(`/api/rooms/${code}/gifts`, { method: 'POST', body });
    dom.giftForm.reset();
    giftDirty = false;
    toast('Agregado a tu lista');
    await load();
  } catch (err) {
    showError(dom.giftError, err.message);
  } finally {
    giftSaving = false;
    button.disabled = false;
    button.textContent = 'Agregar a mi lista';
  }
});

dom.joinForm.addEventListener('input', () => {
  joinDirty = true;
});

dom.giftForm.addEventListener('input', () => {
  giftDirty = true;
});

dom.wishRows.addEventListener('input', () => {
  wishDirty = true;
});

$('add-wish').addEventListener('click', () => {
  const count = dom.wishRows.querySelectorAll('.wish-row').length;
  if (count >= MAX_WISH) {
    toast(`Máximo ${MAX_WISH} regalos`);
    return;
  }
  dom.wishRows.append(makeWishRow());
  renumberWish();
  wishDirty = true;
  dom.wishRows.querySelector('.wish-row:last-child input')?.focus();
});

dom.wishForm.addEventListener('submit', async (event) => {
  event.preventDefault();
  showError(dom.wishError, '');
  const rows = [...dom.wishRows.querySelectorAll('.wish-row')];
  const items = rows
    .map((row) => ({
      title: row.querySelector('[name="title"]').value.trim(),
      buyUrl: row.querySelector('[name="buyUrl"]').value.trim() || undefined,
      notes: row.querySelector('[name="notes"]').value.trim() || undefined,
    }))
    .filter((item) => item.title);
  if (!items.length) {
    showError(dom.wishError, 'Agrega al menos un regalo con título.');
    return;
  }
  const button = $('wish-submit');
  button.disabled = true;
  try {
    await api(`/api/rooms/${code}/wishlist`, { method: 'PUT', body: { items } });
    toast('Lista guardada');
    wishDirty = false;
    await load();
  } catch (err) {
    showError(dom.wishError, err.message);
  } finally {
    button.disabled = false;
  }
});

dom.copy.addEventListener('click', async () => {
  const link = state?.room?.url;
  if (!link) return;
  if (await copyText(link)) toast('Link copiado');
  else prompt('Copia el link de la sala:', link);
});

$('logout').addEventListener('click', async () => {
  try {
    await api('/api/logout', { method: 'POST' });
  } finally {
    location.href = '/';
  }
});

/* refresco suave, sin pisar lo que se está escribiendo */
setInterval(async () => {
  if (document.hidden || isEditing()) return;
  await load({ silent: true });
}, 15000);

await load();
