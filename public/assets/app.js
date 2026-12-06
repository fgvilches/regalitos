import { api, showError, toast, showAccessCode, revealCodeField } from './api.js';

const form = document.getElementById('create-form');
const submit = document.getElementById('create-submit');
const errorBox = document.getElementById('create-error');
const pills = [...document.querySelectorAll('.mode-pill')];
const hostHint = document.getElementById('host-hint');

let mode = 'lista';

/* Preferencias recordadas */
const saved = {
  name: localStorage.getItem('reg:name') || '',
  email: localStorage.getItem('reg:email') || '',
};
document.getElementById('host-name').value = saved.name;
document.getElementById('host-email').value = saved.email;
document.getElementById('join-name').value = saved.name;
document.getElementById('join-email').value = saved.email;

/* Selector de modo */
function setMode(next) {
  mode = next;
  for (const pill of pills) {
    const active = pill.dataset.mode === next;
    pill.classList.toggle('is-active', active);
    pill.setAttribute('aria-checked', String(active));
    pill.tabIndex = active ? 0 : -1;
  }
  hostHint.textContent =
    next === 'lista'
      ? 'Con tu correo entras directo como anfitrión y armas tu lista.'
      : 'Con tu correo quedas inscrito como anfitrión; el sorteo reparte las asignaciones y cada uno las ve al entrar a la sala.';
}

pills.forEach((pill) => {
  pill.addEventListener('click', () => setMode(pill.dataset.mode));
  pill.addEventListener('keydown', (event) => {
    const keys = ['ArrowRight', 'ArrowLeft', 'ArrowDown', 'ArrowUp', 'Home', 'End'];
    if (!keys.includes(event.key)) return;
    const index = pills.indexOf(pill);
    let nextIndex = index;
    if (event.key === 'ArrowRight' || event.key === 'ArrowDown') nextIndex = (index + 1) % pills.length;
    if (event.key === 'ArrowLeft' || event.key === 'ArrowUp') nextIndex = (index - 1 + pills.length) % pills.length;
    if (event.key === 'Home') nextIndex = 0;
    if (event.key === 'End') nextIndex = pills.length - 1;
    pills[nextIndex].focus();
    setMode(pills[nextIndex].dataset.mode);
    event.preventDefault();
  });
});
setMode(mode);

/* Crear sala */
form.addEventListener('submit', async (event) => {
  event.preventDefault();
  showError(errorBox, '');
  const data = new FormData(form);
  const body = {
    mode,
    name: String(data.get('name') || '').trim(),
    hostName: String(data.get('hostName') || '').trim(),
    hostEmail: String(data.get('hostEmail') || '').trim(),
  };
  if (!body.name || !body.hostName || !body.hostEmail) {
    showError(errorBox, 'Completa nombre de sala, tu nombre y tu correo.');
    return;
  }
  submit.disabled = true;
  submit.textContent = 'Creando…';
  try {
    const result = await api('/api/rooms', { method: 'POST', body });
    localStorage.setItem('reg:name', body.hostName);
    localStorage.setItem('reg:email', body.hostEmail);
    const go = () => { location.href = `/s/${result.room.code}`; };
    if (result.accessCode) showAccessCode(result.accessCode, { title: 'Guarda tu código de anfitrión', onClose: go });
    else go();
  } catch (err) {
    showError(errorBox, err.message);
    submit.disabled = false;
    submit.textContent = 'Crear sala';
  }
});

/* Entrar con código */
const joinForm = document.getElementById('join-form');
const joinError = document.getElementById('join-error');

joinForm.addEventListener('submit', async (event) => {
  event.preventDefault();
  showError(joinError, '');
  const data = new FormData(joinForm);
  const code = String(data.get('code') || '').trim().toUpperCase();
  const name = String(data.get('name') || '').trim();
  const email = String(data.get('email') || '').trim();
  const accessCode = String(data.get('accessCode') || '').trim();
  if (!code || !name || !email) {
    showError(joinError, 'Necesitas el código, tu nombre y tu correo.');
    return;
  }
  try {
    const res = await api(`/api/rooms/${encodeURIComponent(code)}/join`, {
      method: 'POST',
      body: { name, email, ...(accessCode ? { accessCode } : {}) },
    });
    localStorage.setItem('reg:name', name);
    localStorage.setItem('reg:email', email);
    if (res.accessCode) showAccessCode(res.accessCode, { onClose: () => { location.href = `/s/${code}`; } });
    else location.href = `/s/${code}`;
  } catch (err) {
    if (err.code === 'room_not_found') showError(joinError, 'Ese código no existe. Revísalo con quien creó la sala.');
    else if (err.code === 'code_required' || err.code === 'bad_code') {
      revealCodeField(joinForm);
      showError(joinError, err.message);
    } else showError(joinError, err.message);
  }
});

/* Código desde la URL: /?code=XXXX */
const urlCode = new URLSearchParams(location.search).get('code');
if (urlCode) {
  document.getElementById('join-code').value = urlCode.toUpperCase();
  toast('Ingresa tu nombre y correo para entrar');
}
