(function () {
'use strict';
document.addEventListener('DOMContentLoaded', () => {
  const form = document.getElementById('managementLoginForm');
  const status = document.getElementById('managementStatus');
  const logout = document.getElementById('managementLogout');
  const password = document.getElementById('managementPassword');
  function render(user, message) {
    status.textContent = message || (user ? `Signed in as ${user.username} (${user.role}).` : 'Not signed in to management.');
    form.hidden = Boolean(user); logout.hidden = !user;
    document.dispatchEvent(new CustomEvent('management-session-changed', { detail: { signedIn: Boolean(user) } }));
  }
  async function request(url, options) {
    const r = await fetch(url, options); const data = await r.json();
    if (!r.ok) throw new Error(data.error || 'Request failed');
    return data;
  }
  request('/api/management-auth/session').then(data => render(data.user)).catch(() => render(null));
  form.addEventListener('submit', async event => {
    event.preventDefault();
    const button = form.querySelector('button'); button.disabled = true;
    try {
      const data = await request('/api/management-auth/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ username: document.getElementById('managementUsername').value, password: password.value }) });
      render(data.user);
    } catch (error) { render(null, error.message); }
    finally { password.value = ''; button.disabled = false; }
  });
  logout.addEventListener('click', async () => {
    logout.disabled = true;
    try { await request('/api/management-auth/logout', { method: 'POST' }); render(null); }
    catch (error) { status.textContent = error.message; }
    finally { logout.disabled = false; }
  });
});
})();
