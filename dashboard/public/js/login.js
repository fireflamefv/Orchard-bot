(function () {
'use strict';
/* Orchard sign-in page: Discord sign-in, optional operator access code, and failure explanations.
   No secret is ever echoed back or stored in the page. */

document.addEventListener('DOMContentLoaded', () => {
  const $ = id => document.getElementById(id);
  const banner = $('error');
  const dialog = $('helpDialog');
  const codeForm = $('codeForm');
  const codeInput = $('accessCode');
  const codeSubmit = $('codeSubmit');
  const codeStatus = $('codeStatus');
  const signinForm = $('signinForm');
  const signinButton = $('signinButton');
  const picker = $('serverPicker');
  const guildInput = $('guildId');

  // ── Why the last sign-in failed ─────────────────────────────────────────────
  // The server sends both a status and a precise reason; "403" alone cannot distinguish an
  // HTTPS/proxy problem from a missing role, which is what made this confusing before.
  const reasons = {
    https: 'The server did not detect an HTTPS request, so it refused to start sign-in. The host proxy is probably not forwarding X-Forwarded-Proto: https, or DASHBOARD_TRUST_PROXY does not trust that proxy.',
    throttle: 'Too many sign-in attempts. Wait a few minutes and try again.',
    guild: 'That server was not recognised. Leave the server field blank when the bot is in one server.',
    busy: 'Sign-in is temporarily busy. Try again in a moment.',
    state: 'That sign-in link expired or was already used. Click Sign in with Discord again.',
    access: 'That Discord account is not a current member of the server with the Developer Role or a Management Role.',
    discord: 'Discord rejected the sign-in. Check DISCORD_CLIENT_SECRET and that the redirect URL is registered exactly as shown in the help panel.',
  };
  const messages = {
    '400': reasons.guild,
    '403': reasons.access,
    '429': reasons.throttle,
    '503': 'Discord sign-in is temporarily unavailable. Try again shortly.',
  };
  const params = new URLSearchParams(window.location.search);
  const code = params.get('error');
  const reason = params.get('reason');
  if (banner && code) {
    banner.textContent = reasons[reason] || messages[code] || 'That sign-in did not complete. Please try again.';
    banner.setAttribute('data-show', '');
    // A refusal usually means "roles", so surface the explanation immediately.
    if (code === '403') openHelp(false);
  }

  // ── Server-side diagnostics: explains HTTPS detection and code availability ─
  async function loadHealth(showBanner) {
    const line = $('healthLine');
    try {
      const response = await fetch('/api/management-auth/health', { headers: { Accept: 'application/json' } });
      if (!response.ok) return null;
      const health = await response.json();
      if (line) {
        line.textContent = [
          `HTTPS detected: ${health.httpsDetected ? 'yes' : 'no'}`,
          `developer access code: ${health.breakGlassConfigured ? 'configured' : 'not configured'}`,
          `servers: ${health.guilds}`,
        ].join(' · ');
      }
      if (showBanner && health.httpsDetected === false && banner && !code) {
        banner.textContent = reasons.https;
        banner.setAttribute('data-show', '');
      }
      return health;
    } catch { return null; }
  }
  loadHealth(true);

  // ── Help dialog ─────────────────────────────────────────────────────────────
  function openHelp(resetStatus) {
    if (!dialog) return;
    loadHealth(false);
    if (resetStatus && codeStatus) { codeStatus.textContent = ''; codeStatus.className = 'status'; }
    if (typeof dialog.showModal === 'function') {
      if (!dialog.open) dialog.showModal();
    } else {
      dialog.setAttribute('open', '');
    }
    setTimeout(() => { (codeStatus && codeStatus.textContent ? codeSubmit : $('helpClose'))?.focus(); }, 0);
  }
  function closeHelp() {
    if (!dialog) return;
    if (typeof dialog.close === 'function' && dialog.open) dialog.close();
    else dialog.removeAttribute('open');
  }
  $('helpOpen')?.addEventListener('click', () => openHelp(true));
  $('helpClose')?.addEventListener('click', closeHelp);
  dialog?.addEventListener('click', event => { if (event.target === dialog) closeHelp(); });

  // ── Discord sign-in: show a busy state, drop an empty server field ──────────
  const signinMarkup = signinButton ? signinButton.innerHTML : '';
  signinForm?.addEventListener('submit', event => {
    // Navigate explicitly instead of submitting the form: `form-action` (CSP) also checks the
    // redirect target, and some proxies/browsers treat that as a form post to discord.com. A
    // top-level navigation to our own /start endpoint is never blocked. The form remains as a
    // no-JavaScript fallback.
    event.preventDefault();
    const params = new URLSearchParams();
    if (guildInput && guildInput.value.trim()) params.set('guildId', guildInput.value.trim());
    if (signinButton) signinButton.textContent = 'Redirecting to Discord…';
    if (picker) picker.open = false;
    const query = params.toString();
    window.location.assign('/api/management-auth/start' + (query ? '?' + query : ''));
  });
  // Restore the button when the page comes back from the bfcache (e.g. the Back button).
  window.addEventListener('pageshow', event => {
    if (event.persisted && signinButton) signinButton.innerHTML = signinMarkup;
  });
  // Keep the server field available when the URL already carries a guild hint.
  const hint = new URLSearchParams(window.location.search).get('guildId');
  if (hint && /^\d{5,25}$/.test(hint) && picker && guildInput) {
    picker.open = true;
    guildInput.value = hint;
  }

  // ── Developer access code (only valid when the host sets one) ───────────────
  function setStatus(text, kind) {
    if (!codeStatus) return;
    codeStatus.textContent = text;
    codeStatus.className = 'status' + (kind ? ' ' + kind : '');
  }

  codeForm?.addEventListener('submit', async event => {
    event.preventDefault();
    if (!codeInput || codeSubmit.disabled) return;
    const value = codeInput.value;
    if (!value) { setStatus('Enter the access code.', 'bad'); codeInput.focus(); return; }
    codeSubmit.disabled = true;
    setStatus('Checking…');
    try {
      const response = await fetch('/api/management-auth/break-glass', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
        body: JSON.stringify({ code: value, ...(guildInput && guildInput.value.trim() ? { guildId: guildInput.value.trim() } : {}) }),
      });
      let body = null;
      try { body = await response.json(); } catch { /* empty */ }
      if (response.ok && body && body.ok) {
        setStatus('Access granted. Opening the dashboard…', 'good');
        window.location.replace('/');
        return;
      }
      setStatus(
        response.status === 429 ? 'Too many attempts. Try again later.'
          : response.status === 503 ? (body && body.error) || 'The developer access code is not configured on this host.'
            : response.status === 403 ? (body && body.error && body.error !== 'Invalid access code.'
              ? body.error
              : 'Access code refused. Check the code on the bot host, or ask a Developer Role holder for the role.')
              : (body && body.error) || 'Could not verify the access code.',
        'bad',
      );
      codeInput.value = '';
      codeInput.focus();
    } catch {
      setStatus('Could not reach the server. Try again.', 'bad');
    } finally {
      codeSubmit.disabled = false;
    }
  });
})();
})();
