import { api, el, toast, relativeTime } from './api.js';

const list = document.getElementById('mail-list');
const count = document.getElementById('count');
const placeholder = document.getElementById('mail-placeholder');
const view = document.getElementById('mail-view');
const subject = document.getElementById('mail-subject');
const meta = document.getElementById('mail-meta');
const body = document.getElementById('mail-body');

let activeId = null;

async function loadList() {
  try {
    const data = await api('/api/dev/mail');
    count.textContent = data.count ? `${data.count} correo${data.count === 1 ? '' : 's'}` : '';
    list.replaceChildren(
      ...(data.mail.length
        ? data.mail.map((mail) =>
            el(
              'button',
              {
                type: 'button',
                class: `mail-item${mail.id === activeId ? ' is-active' : ''}`,
                onClick: () => openMail(mail.id),
              },
              [
                el('span', { class: 'mail-subject', text: mail.subject }),
                el('span', { class: 'mail-to', text: `${mail.recipient} · ${relativeTime(mail.sent_at)}` }),
              ],
            ),
          )
        : [el('p', { class: 'empty', text: 'Sin correos todavía.' })]),
    );
  } catch (err) {
    list.replaceChildren(el('p', { class: 'banner', text: err.message }));
  }
}

async function openMail(id) {
  try {
    const data = await api(`/api/dev/mail/${id}`);
    activeId = id;
    placeholder.hidden = true;
    view.hidden = false;
    subject.textContent = data.mail.subject;
    meta.textContent = `Para ${data.mail.recipient} · ${data.mail.sent_at} · ${data.mail.provider}`;
    body.textContent = data.mail.body;
    subject.focus();
    await loadList();
  } catch (err) {
    toast(err.message);
  }
}

document.getElementById('refresh').addEventListener('click', loadList);

document.getElementById('clear').addEventListener('click', async () => {
  if (!confirm('¿Vaciar todos los correos guardados?')) return;
  await api('/api/dev/mail', { method: 'DELETE' });
  activeId = null;
  view.hidden = true;
  placeholder.hidden = false;
  toast('Bandeja vacía');
  await loadList();
});

await loadList();
