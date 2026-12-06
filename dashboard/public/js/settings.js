/* IIFE — module scope (top-level names never collide across classic scripts). */
(function () {
'use strict';
/* Orchard — Settings page (theme, refresh interval, default range, timezone, storage info) */
const O8 = () => window.Orchard;

async function renderSettings() {
  const { $, api, escapeHtml, toast } = O8();
  const infoEl = $('#systemInfo');
  infoEl.innerHTML = '<div class="skeleton skeleton-block"></div>';
  try {
    const data = await api('/api/settings');
    const s = data.settings;
    const i = data.info;
    const bot = i.bot;
    infoEl.innerHTML = `<div class="info-grid">
      <div class="info-item"><div class="info-label">Bot connection</div><div class="info-value">${bot.connected ? `🟢 Online as ${escapeHtml(bot.tag || 'unknown')} · ${escapeHtml(String(bot.guilds ?? '—'))} guild(s)` : '🔴 Not connected'}${bot.uptimeSeconds != null ? ` · up ${escapeHtml(String(Math.floor(bot.uptimeSeconds / 60)))} min` : ''}</div></div>
      <div class="info-item"><div class="info-label">Website</div><div class="info-value">${escapeHtml(window.location.host)} — Discord sign-in required for every page and API (${escapeHtml((i.dashboard && i.dashboard.bind) || '127.0.0.1')} bind). <button type="button" class="btn" id="settingsSignOut" style="margin-left:6px">Sign out</button></div></div>
      <div class="info-item"><div class="info-label">Port configuration</div><div class="info-value">Set the <code>DASHBOARD_PORT</code> environment variable in .env (default 3000), then restart the bot. The port shown here reflects BIND time.</div></div>
      <div class="info-item"><div class="info-label">Tickets stored</div><div class="info-value">${escapeHtml(String(i.storage.ticketsCount ?? '—'))} ticket record(s) in ${escapeHtml(i.storage.ticketsFile)}</div></div>
      <div class="info-item"><div class="info-label">Activity events</div><div class="info-value">${escapeHtml(String(i.storage.activityCount ?? '—'))} logged event(s) in ${escapeHtml(i.storage.activityFile)}</div></div>
      <div class="info-item"><div class="info-label">Transcripts archived</div><div class="info-value">${escapeHtml(String(i.storage.transcriptsCount ?? '—'))} file(s) in ${escapeHtml(i.storage.transcriptsDir)}</div></div>
      <div class="info-item"><div class="info-label">Settings persisted in</div><div class="info-value">data/dashboard-settings.json (theme, refresh interval, default range, timezone)</div></div>
      <div class="info-item"><div class="info-label">Data ownership</div><div class="info-value">Ticket history &amp; analytics live in data/tickets.json and data/ticket-activity.json. Nothing leaves this machine; deleting a ticket channel never deletes its record.</div></div>
    </div>`;
    const signOut = document.getElementById('settingsSignOut');
    if (signOut) signOut.addEventListener('click', () => document.getElementById('managementLogout')?.click());
  } catch (err) {
    infoEl.innerHTML = `<div class="empty-state"><h3>Could not load system info</h3><div>${escapeHtml(err.message)}</div></div>`;
    toast(err.message, 'error');
  }
}

function bindSettingsControls() {
  const { $, apiPut, toast, applyTheme, syncSegmentedTheme, state, restartRefreshTimer } = O8();

  document.querySelectorAll('.seg-btn[data-theme-choice]').forEach(btn => {
    btn.addEventListener('click', () => {
      syncSegmentedTheme(btn.dataset.themeChoice);
      applyTheme(btn.dataset.themeChoice); // preview immediately; persisted on Save
    });
  });

  $('#saveSettingsBtn').addEventListener('click', async () => {
    const theme = document.querySelector('.seg-btn[data-theme-choice].active')?.dataset.themeChoice || 'dark';
    const refreshMs = Number.parseInt(document.getElementById('setRefresh').value, 10);
    const defaultRange = document.getElementById('setDefaultRange').value;
    const timezone = document.getElementById('setTimezone').value.trim();
    if (!timezone) { toast('Timezone cannot be empty.', 'error'); return; }
    const btn = document.getElementById('saveSettingsBtn');
    btn.disabled = true;
    try {
      const { settings } = await apiPut('/api/settings', { theme, refreshMs, defaultRange, timezone });
      applyTheme(settings.theme);
      state.refreshMs = settings.refreshMs;
      state.timezone = settings.timezone;
      state.defaultRange = settings.defaultRange;
      syncSegmentedTheme(settings.theme);
      restartRefreshTimer();
      toast('Settings saved.', 'success');
    } catch (err) {
      toast(err.message, 'error');
    } finally {
      btn.disabled = false;
    }
  });
}

window.renderSettings = renderSettings;
document.addEventListener('DOMContentLoaded', bindSettingsControls);
})();
