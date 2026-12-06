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
  const messages = {
    '400': 'That server ID was not recognised. Leave the field blank if the bot is in one server.',
    '403': 'Sign-in was refused. That Discord account is not a current member of that server with the Developer Role or a Management Role.',
    '429': 'Too many sign-in attempts. Wait a few minutes and try again.',
    '503': 'Discord sign-in is temporarily unavailable. Try again shortly.',
  };
  const code = new URLSearchParams(window.location.search).get('error');
  if (banner && code) {
    banner.textContent = messages[code] || 'That sign-in did not complete. Please try again.';
    banner.setAttribute('data-show', '');
    // A refusal usually means "roles", so surface the explanation immediately.
    if (code === '403') openHelp(false);
  }

  // ── Help dialog ─────────────────────────────────────────────────────────────
  function openHelp(resetStatus) {
    if (!dialog) return;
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
  signinForm?.addEventListener('submit', () => {
    // An empty server field must not be submitted at all (multi-server hosts need a choice).
    if (guildInput && !guildInput.value.trim()) guildInput.removeAttribute('name');
    if (signinButton) {
      signinButton.disabled = true;
      signinButton.textContent = 'Redirecting to Discord…';
    }
    if (picker) picker.open = false;
    // If the browser cancels the navigation (e.g. back button), let the button work again.
    setTimeout(() => {
      if (!signinButton) return;
      signinButton.disabled = false;
      signinButton.innerHTML = signinMarkup;
    }, 6000);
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
          : response.status === 403 ? 'Access code refused. Check the code on the bot host, or ask a Developer Role holder for the role.'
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
