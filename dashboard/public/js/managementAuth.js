(function () {
'use strict';
/* Tiger Market — Discord session panel. The dashboard has no other sign-in: identity, guild and role
   are decided server-side by /api/management-auth/session, which re-verifies Discord on every call. */
document.addEventListener('DOMContentLoaded', () => {
  const $ = id => document.getElementById(id);
  const status = $('managementStatus');
  const logout = $('managementLogout');
  let current = null;

  function render(user, guild, message) {
    current = user || null;
    if (status) {
      const level = user && user.isBreakGlass ? 'Developer access code · role settings locked'
        : user && user.level === 'developer' ? 'Developer Role' : user ? 'Management Role' : null;
      status.textContent = message || (user
        ? `Signed in as ${user.username}${level ? ` · ${level}` : ''}${guild && guild.name ? ` · ${guild.name}` : ''}.`
        : 'Not signed in with Discord.');
    }
    if (logout) logout.hidden = !user;
    document.dispatchEvent(new CustomEvent('management-session-changed', {
      detail: { signedIn: Boolean(user), user: user || null, guild: guild || null },
    }));
  }

  async function load() {
    try {
      const response = await fetch('/api/management-auth/session', { headers: { Accept: 'application/json' } });
      if (response.status === 401) { window.location.replace('/login'); return; }
      if (!response.ok) { render(null, null, 'Could not verify your Discord session. Reload the page.'); return; }
      const data = await response.json();
      render(data.user, data.guild);
    } catch {
      render(null, null, 'Could not reach the server. Reload the page.');
    }
  }

  if (logout) logout.addEventListener('click', async () => {
    logout.disabled = true;
    try {
      await fetch('/api/management-auth/logout', { method: 'POST', headers: { Origin: window.location.origin } });
    } catch { /* cookie is cleared server-side when reachable; the redirect still signs out locally */ }
    window.location.replace('/login');
  });

  window.OrchardSession = { get user() { return current; }, reload: load };
  load();
});
})();
