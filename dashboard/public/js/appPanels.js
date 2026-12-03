/* IIFE — module scope (top-level names never collide across classic scripts). */
(function () {
'use strict';
/* Orchard — Application Panels: preview + post the “Select an application” picker embed. */
const O8 = () => window.Orchard;

const state = { loaded: false, loading: false, posting: false, deleting: false, data: null };
const $ = id => document.getElementById(id);
const esc = value => O8().escapeHtml(value);

function chipForLatency(at) {
  if (!at) return 'Not posted yet';
  const diff = Date.now() - Date.parse(at);
  if (!Number.isFinite(diff)) return 'Posted (time unknown)';
  if (diff < 60000) return 'Posted just now';
  if (diff < 3600000) return `Posted ${Math.floor(diff / 60000)}m ago`;
  if (diff < 86400000) return `Posted ${Math.floor(diff / 3600000)}h ago`;
  return `Posted ${Math.floor(diff / 86400000)}d ago`;
}

function renderPreview(data) {
  const embedEl = $('appPickerPreview');
  const embed = data.embed || {};
  if (embedEl) {
    const color = typeof embed.color === 'number' ? `#${embed.color.toString(16).padStart(6, '0')}` : '#a435ff';
    const desc = esc(embed.description || '').replace(/\n/g, '<br>');
    const title = embed.title ? `<div class="d-embed-title">${esc(embed.title)}</div>` : '';
    const footer = embed.footer && embed.footer.text ? `<div class="d-embed-footer">${esc(embed.footer.text)}</div>` : '';
    embedEl.style.borderLeftColor = color;
    embedEl.innerHTML = `${title}<div class="d-embed-desc">${desc}</div>${footer}`;
  }
  const choices = $('appPickerChoices');
  const options = (data.select && Array.isArray(data.select.options)) ? data.select.options : [];
  if (choices) {
    choices.innerHTML = options.length
      ? options.map(o => {
          const emoji = o.emoji && (o.emoji.name || o.emoji.id) ? `${esc(o.emoji.name || '🧩')} ` : '';
          return `<span class="picker-chip active" style="cursor:default" title="${esc(o.description || '')}">${emoji}${esc(o.label || o.value)}</span>`;
        }).join('')
      : '<span class="field-hint" style="margin:0">No enabled application types.</span>';
  }
  const status = $('appPanelsStatus');
  if (status) {
    const posted = Boolean(data.lastPosted);
    status.textContent = chipForLatency(posted ? data.lastPosted.at : null);
    status.classList.toggle('chip-green', posted);
    status.classList.toggle('chip-purple', !posted);
  }
  const meta = $('appPanelsMeta');
  if (meta) {
    meta.innerHTML = data.lastPosted
      ? `Last posted in <strong>&lt;#${esc(data.lastPosted.channelId || '?')}&gt;</strong> — message <span class="mono">${esc(String(data.lastPosted.messageId))}</span>${data.lastPosted.at ? ` · ${esc(O8().fmtDateTime(data.lastPosted.at))}` : ''}.`
      : 'The panel has not been posted from this installation yet (or it was deleted). Press Post to send it.';
  }
  const del = $('appPanelsDeleteBtn');
  if (del) del.disabled = !data.lastPosted;
}

async function loadPreview() {
  if (state.loading) return;
  state.loading = true;
  try {
    const data = await O8().api('/api/applications/preview');
    state.data = data;
    renderPreview(data);
    state.loaded = true;
  } catch (err) {
    if (err.status === 401) { window.location.assign('/login?next=' + encodeURIComponent(window.location.pathname)); return; }
    const embedEl = $('appPickerPreview');
    if (embedEl) embedEl.innerHTML = `<p class="muted-xs">Could not load the preview: ${esc(err.message)}</p>`;
    O8().toast(err.message, 'error');
  } finally {
    state.loading = false;
  }
}

async function postPanel() {
  if (state.posting) return;
  state.posting = true;
  const btn = $('appPanelsPostBtn');
  if (btn) btn.disabled = true;
  try {
    const res = await fetch('/api/applications/panel', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify({ guildId: state.data && state.data.guildId }),
    });
    const body = await res.json().catch(() => null);
    if (!res.ok || !body || body.ok === false) {
      O8().toast((body && body.error) || `Could not post the panel (${res.status})`, 'error');
      return;
    }
    O8().toast(`Application panel posted in #${body.channelName || 'the panel channel'}.`, 'success');
    await loadPreview();
  } catch (err) {
    O8().toast(err.message, 'error');
  } finally {
    state.posting = false;
    if (btn) btn.disabled = false;
  }
}

async function deletePanel() {
  if (state.deleting) return;
  if (!window.confirm('Delete the last posted application panel message from Discord? This cannot be undone.')) return;
  state.deleting = true;
  const btn = $('appPanelsDeleteBtn');
  if (btn) btn.disabled = true;
  try {
    const res = await fetch('/api/applications/panel/delete', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify({ guildId: state.data && state.data.guildId }),
    });
    const body = await res.json().catch(() => null);
    if (!res.ok || !body || body.ok === false) {
      O8().toast((body && body.error) || `Could not delete the panel (${res.status})`, 'error');
      return;
    }
    O8().toast(body.note || 'Application panel deleted.', 'success');
    await loadPreview();
  } catch (err) {
    O8().toast(err.message, 'error');
  } finally {
    state.deleting = false;
    if (btn) btn.disabled = false;
  }
}

function onClick(event) {
  const t = event.target.closest ? event.target.closest('button') : null;
  if (!t || !t.closest('#page-app-panels')) return;
  if (t.id === 'appPanelsPostBtn') return postPanel();
  if (t.id === 'appPanelsDeleteBtn') return deletePanel();
  if (t.id === 'appPanelsReloadBtn') return loadPreview();
  const navLink = t.closest('[data-nav-link]');
  if (navLink) {
    const navBtn = document.querySelector(`#nav [data-nav="${navLink.getAttribute('data-nav-link')}"]`);
    if (navBtn) navBtn.click();
  }
}

document.addEventListener('DOMContentLoaded', () => {
  const page = document.getElementById('page-app-panels');
  if (page) page.addEventListener('click', onClick);
});

async function renderAppPanels() {
  const active = document.activeElement;
  if (active && active.closest && active.closest('#page-app-panels') && state.loaded) return;
  await loadPreview();
}

window.renderAppPanels = renderAppPanels;
})();
