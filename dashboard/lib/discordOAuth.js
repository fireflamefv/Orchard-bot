'use strict';
/**
 * dashboard/lib/discordOAuth.js — the ONLY dashboard authorization system.
 *
 * Authorization model (fail closed everywhere):
 *   1. The visitor signs in with Discord (OAuth2 authorization-code + PKCE).
 *   2. The callback resolves the Discord user, then verifies — server-side, against the live
 *      Discord API/cache — that the user is a current member of the selected guild AND currently
 *      holds the configured Developer Role or one of the configured Management Roles.
 *   3. Every protected request re-verifies membership + roles (a revoked role ends the session).
 *   4. The verified guild is stored server-side in the session. Requests may not name another
 *      guild; a conflicting explicit guildId is rejected rather than ignored.
 *
 * There is deliberately no shared-token path, no local account path, and no fallback when the
 * role configuration is missing: a guild with no Developer Role grants nobody dashboard access
 * (the Discord owner bootstraps it once with /setupdevrole).
 */
const express = require('express');
const crypto = require('node:crypto');
const managementRoles = require('../../src/managementRoles');

const SESSION_COOKIE = 'orchard_discord_session';
const STATE_COOKIE = 'orchard_oauth_state';
const SESSION_TTL_MS = 8 * 60 * 60 * 1000;
const STATE_TTL_MS = 5 * 60 * 1000;
const MAX_SESSIONS = 1000;
const MAX_PENDING = 1000;
const CALLBACK_PATH = '/api/management-auth/callback';
const TOKEN_URL = 'https://discord.com/api/oauth2/token';
const USER_URL = 'https://discord.com/api/users/@me';
const HEX64 = /^[a-f0-9]{64}$/;

const failure = (message, status = 403) => Object.assign(new Error(message), { status });

/** Raised for unusable configuration; the dashboard refuses to start instead of degrading. */
class OAuthConfigurationError extends Error {
  constructor(message) { super(message); this.name = 'OAuthConfigurationError'; }
}

/**
 * Resolve and validate the OAuth configuration. Throws OAuthConfigurationError with an
 * operator-actionable message. The secret is never echoed.
 */
function resolveOAuthConfig({ env = process.env, redirectUri } = {}) {
  const clientId = String(env.DISCORD_CLIENT_ID || env.DISCORD_APPLICATION_ID || '').trim();
  // Host panels often store values with surrounding quotes; accept both forms.
  const unquote = value => String(value || '').trim().replace(/^(['"])(.*)\1$/, '$2');
  const clientSecret = unquote(env.DISCORD_CLIENT_SECRET);
  const publicUrl = String(env.DASHBOARD_PUBLIC_URL || '').trim().replace(/\/+$/, '');
  const devAccessCode = unquote(env.DASHBOARD_DEV_ACCESS_CODE);
  const explicitRedirect = String(env.DISCORD_OAUTH_REDIRECT_URI || '').trim();
  const uri = String(redirectUri || explicitRedirect || (publicUrl ? publicUrl + CALLBACK_PATH : '')).trim();
  if (!/^\d{5,25}$/.test(clientId)) throw new OAuthConfigurationError('DISCORD_CLIENT_ID must be the numeric Discord application ID.');
  if (!clientSecret) throw new OAuthConfigurationError('DISCORD_CLIENT_SECRET is not set. Discord sign-in cannot work without it.');
  if (!uri) throw new OAuthConfigurationError('Set DASHBOARD_PUBLIC_URL (e.g. https://tigermarket.apps.bot-hosting.cloud) or DISCORD_OAUTH_REDIRECT_URI.');
  let parsed;
  try { parsed = new URL(uri); } catch { throw new OAuthConfigurationError('The OAuth redirect URI is not a valid absolute URL.'); }
  if (!['https:', 'http:'].includes(parsed.protocol)) throw new OAuthConfigurationError('The OAuth redirect URI must use https:// (http:// is allowed only for localhost testing).');
  if (parsed.username || parsed.password || parsed.hash || parsed.search) throw new OAuthConfigurationError('The OAuth redirect URI must not contain credentials, a query string or a fragment.');
  if (parsed.pathname !== CALLBACK_PATH) throw new OAuthConfigurationError(`The OAuth redirect URI path must be exactly ${CALLBACK_PATH}.`);
  if (parsed.protocol === 'http:' && !['127.0.0.1', 'localhost', '[::1]', '::1'].includes(parsed.hostname)) {
    throw new OAuthConfigurationError('The OAuth redirect URI must use HTTPS for anything other than localhost testing.');
  }
  if (devAccessCode && devAccessCode.length < 32) {
    throw new OAuthConfigurationError('DASHBOARD_DEV_ACCESS_CODE must be at least 32 characters (or unset). A short code would be a weak shared password for the whole dashboard.');
  }
  // Last resort for platforms whose proxy cannot send X-Forwarded-Proto: the operator asserts
  // every request already arrived over HTTPS. It trusts no header; it is a static decision.
  const assumeHttps = ['1', 'true', 'yes'].includes(String(env.DASHBOARD_ASSUME_HTTPS || '').trim().toLowerCase());
  // Optional sign-in notification webhook. A typo must not lock anyone out of the dashboard, so an
  // unusable value is reported to the operator and ignored rather than failing startup.
  const rawWebhook = String(env.DASHBOARD_LOGIN_WEBHOOK_URL || '').trim();
  let loginWebhookUrl = null;
  if (rawWebhook) {
    try {
      const hook = new URL(rawWebhook);
      if (hook.protocol === 'https:' && /(^|\.)discord(app)?\.com$/i.test(hook.hostname) && /^\/api\/webhooks\/\d{5,25}\/[\w-]+$/.test(hook.pathname)) {
        loginWebhookUrl = hook.href;
      }
    } catch { /* invalid URL: handled below */ }
  }
  return {
    clientId, clientSecret, redirectUri: parsed.href,
    secureCookies: parsed.protocol === 'https:',
    devAccessCode: devAccessCode || null,
    assumeHttps,
    loginWebhookUrl,
    loginWebhookRejected: Boolean(rawWebhook) && !loginWebhookUrl,
  };
}

/**
 * Translate DASHBOARD_TRUST_PROXY into an Express "trust proxy" value.
 * Only the loopback proxy or an explicit list of proxy IPs/CIDRs may be trusted:
 * a blanket `true` would let any direct visitor forge X-Forwarded-Proto and is refused.
 */
function resolveProxyTrust(env = process.env) {
  const raw = String(env.DASHBOARD_TRUST_PROXY || '').trim();
  const lower = raw.toLowerCase();
  if (!raw || lower === 'false') return false;
  if (lower === 'true') {
    throw new OAuthConfigurationError('DASHBOARD_TRUST_PROXY=true would trust spoofable X-Forwarded-* headers from anyone. Use "loopback", "private", or a comma-separated list of reverse-proxy IPs/CIDRs.');
  }
  // Named ranges understood by Express/proxy-addr. "private" covers container platforms where the
  // TLS proxy reaches the app over a private bridge network rather than loopback.
  const NAMES = new Set(['loopback', 'linklocal', 'uniquelocal']);
  if (lower === 'private') return ['loopback', 'uniquelocal'];
  if (NAMES.has(lower)) return lower;
  const tokens = raw.split(',').map(s => s.trim().toLowerCase()).filter(Boolean);
  const entries = tokens.flatMap(t => t === 'private' ? ['loopback', 'uniquelocal'] : [t]);
  const IPV4 = /^\d{1,3}(\.\d{1,3}){3}(\/\d{1,2})?$/;
  const IPV6 = /^[0-9a-f:]+(\/\d{1,3})?$/i;
  if (!entries.length || entries.some(e => !NAMES.has(e) && !IPV4.test(e) && !IPV6.test(e))) {
    throw new OAuthConfigurationError('DASHBOARD_TRUST_PROXY must be false, "loopback", "private", "linklocal", "uniquelocal", or a comma-separated list of reverse-proxy IPs/CIDRs.');
  }
  return entries;
}

function createDiscordOAuth({
  client,
  clientId,
  clientSecret,
  redirectUri,
  fetchImpl = globalThis.fetch,
  roleStore = managementRoles,
  secureCookies,
  // Opt-in break-glass code (DASHBOARD_DEV_ACCESS_CODE). Unset by default: Discord roles are then
  // the only way in. When set it grants a management session only for dashboard reads/writes that
  // do not change role configuration, is rate-limited, and is audited.
  devAccessCode = null,
  assumeHttps = false,
  trustProxy = false,
  loginWebhookUrl = null,
  loginWebhookFetch = globalThis.fetch,
  now = () => Date.now(),
}) {
  if (!roleStore || typeof roleStore.get !== 'function' || typeof roleStore.level !== 'function') {
    throw new OAuthConfigurationError('The management role store is required.');
  }
  let redirect;
  try { redirect = new URL(redirectUri); } catch { throw new OAuthConfigurationError('Invalid Discord OAuth redirect URI.'); }
  if (!clientId || !clientSecret) throw new OAuthConfigurationError('Discord OAuth client ID and secret are required.');
  if (!['https:', 'http:'].includes(redirect.protocol) || redirect.username || redirect.password || redirect.hash || redirect.search || redirect.pathname !== CALLBACK_PATH) {
    throw new OAuthConfigurationError('Discord OAuth configuration is invalid.');
  }
  if (redirect.protocol === 'http:' && !['127.0.0.1', 'localhost', '[::1]', '::1'].includes(redirect.hostname)) {
    throw new OAuthConfigurationError('Discord OAuth redirect must use HTTPS outside localhost.');
  }
  const secure = secureCookies == null ? redirect.protocol === 'https:' : Boolean(secureCookies);
  const sessions = new Map();
  const pending = new Map();
  const starts = new Map(); // best-effort per-IP throttle for /start and /callback

  function readCookie(req, name) {
    const raw = String(req.headers.cookie || '');
    for (const part of raw.split(';')) {
      const i = part.indexOf('=');
      if (i <= 0) continue;
      if (part.slice(0, i).trim() !== name) continue;
      const value = part.slice(i + 1).trim();
      return HEX64.test(value) ? value : null;
    }
    return null;
  }
  function originAllowed(req) {
    let origin;
    try { origin = new URL(req.get('origin')); } catch { return false; }
    if (origin.origin !== redirect.origin) return false;
    const expected = secure ? 'https:' : 'http:';
    return origin.protocol === expected;
  }
  function requestSecure(req) { return assumeHttps || !secure || req.secure === true; }
  /**
   * Browser navigations get a friendly redirect back to /login; programmatic clients keep the
   * plain status code. Security decisions never depend on this hint.
   */
  function respondError(req, res, status, message, reason) {
    if (/\btext\/html\b/.test(String(req.headers.accept || ''))) {
      const query = 'error=' + encodeURIComponent(String(status)) + (reason ? '&reason=' + encodeURIComponent(String(reason)) : '');
      return res.redirect('/login?' + query);
    }
    return res.status(status).send(message);
  }
  function throttle(key, limit = 30, windowMs = 5 * 60 * 1000) {
    const t = now();
    const hit = starts.get(key);
    if (!hit || hit.reset <= t) { starts.set(key, { count: 1, reset: t + windowMs }); return true; }
    hit.count += 1;
    if (starts.size > 5000) for (const [k, v] of starts) if (v.reset <= t) starts.delete(k);
    return hit.count <= limit;
  }
  function purge(map) { for (const [key, value] of map) if (value.expires <= now()) map.delete(key); }
  const digest = value => crypto.createHash('sha256').update(String(value), 'utf8').digest();
  /** Compare two secrets without leaking length or content through timing. */
  function secretMatches(supplied) {
    const expected = digest(devAccessCode || DUMMY_CODE);
    return crypto.timingSafeEqual(digest(supplied), expected);
  }
  const DUMMY_CODE = crypto.randomBytes(32).toString('hex');

  /**
   * Tell the configured channel that somebody signed in. Deliberately best-effort: a webhook
   * failure must never block or break sign-in, and nothing secret is ever included.
   */
  function avatarFor(user) {
    if (user.avatar) {
      const ext = String(user.avatar).startsWith('a_') ? 'gif' : 'png';
      return `https://cdn.discordapp.com/avatars/${user.id}/${user.avatar}.${ext}?size=128`;
    }
    let index = 0;
    try { index = Number(BigInt(user.id) % 6n); } catch { index = 0; }
    return `https://cdn.discordapp.com/embed/avatars/${index}.png`;
  }
  function notifyLogin({ user, guildName, level, via }) {
    if (!loginWebhookUrl) return;
    const displayName = (user && (user.global_name || user.display_name || user.username)) || 'Unknown';
    const username = (user && user.username) || displayName;
    const avatar = user && user.id ? avatarFor(user) : null;
    const isCode = via === 'code';
    const fields = [];
    if (!isCode) {
      fields.push({ name: 'Username', value: `@${username}`.slice(0, 1024), inline: true });
      if (displayName && displayName !== username) fields.push({ name: 'Display name', value: String(displayName).slice(0, 1024), inline: true });
    }
    fields.push({ name: 'Role', value: level === 'developer' ? 'Developer' : level === 'manager' ? 'Management' : 'Developer access code', inline: true });
    if (guildName) fields.push({ name: 'Server', value: String(guildName).slice(0, 100), inline: true });
    const payload = {
      username: 'Tiger Market Dashboard',
      allowed_mentions: { parse: [] },
      embeds: [{
        title: isCode ? 'Dashboard sign-in (access code)' : 'Dashboard sign-in',
        color: 0xF06D0F,
        // The display name and profile picture sit in the author line, so the embed reads like the
        // person who just signed in; the fields below spell out both names.
        ...(avatar ? { author: { name: String(displayName).slice(0, 256), icon_url: avatar } } : {}),
        description: isCode
          ? 'Developer access code used to open a dashboard session.'
          : `**${displayName}** signed in to the Tiger Market dashboard.`.slice(0, 4096),
        thumbnail: avatar ? { url: avatar } : undefined,
        fields,
        timestamp: new Date(now()).toISOString(),
        footer: { text: 'Tiger Market dashboard' },
      }],
    };
    // Fire and forget: sign-in must not depend on Discord accepting the webhook.
    Promise.resolve()
      .then(() => loginWebhookFetch(loginWebhookUrl, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload), signal: AbortSignal.timeout(5000),
      }))
      .catch(() => { /* best effort */ });
  }

  /**
   * Verify — right now — that the user is still a member of the guild and still holds an
   * authorized role. Returns the level ('developer' | 'manager') or null. Any error, missing
   * guild/member/role configuration means no access.
   */
  async function memberFor(guildId, userId) {
    const guild = client?.guilds?.cache?.get?.(guildId);
    if (!guild || guild.id !== guildId || typeof guild.members?.fetch !== 'function') return null;
    try {
      const record = roleStore.get(guildId);
      if (!record) return null;
      const member = await guild.members.fetch({ user: userId, force: true });
      if (!member || member.id !== userId || member.guild?.id !== guildId) return null;
      const level = roleStore.level(record, member, guild);
      if (!level) return null;
      return { level, record };
    } catch { return null; }
  }

  function sessionFor(req) {
    const key = readCookie(req, SESSION_COOKIE);
    if (!key) return { key: null, session: null };
    const session = sessions.get(key);
    if (!session) return { key, session: null };
    if (session.expires <= now()) { sessions.delete(key); return { key, session: null }; }
    return { key, session };
  }

  /** Cheap "is there a live session?" check for HTML pages — no Discord round-trip. */
  function hasSession(req) { return Boolean(sessionFor(req).session); }

  async function authenticate(req, res, next) {
    res.set('Cache-Control', 'no-store');
    try {
      if (!requestSecure(req)) return res.status(403).json({ error: 'HTTPS is required for dashboard access.' });
      const { key, session } = sessionFor(req);
      if (!session) return res.status(401).json({ error: 'Sign in with Discord.' });
      if (!['GET', 'HEAD', 'OPTIONS'].includes(req.method) && !originAllowed(req)) {
        return res.status(403).json({ error: 'Same-origin request required.' });
      }
      const explicitQuery = req.query?.guildId;
      const explicitBody = req.body?.guildId;
      if ((explicitQuery !== undefined && String(explicitQuery) !== session.guildId) ||
          (explicitBody !== undefined && String(explicitBody) !== session.guildId)) {
        return res.status(403).json({ error: 'Permission denied.' });
      }
      if (session.kind === 'breakGlass') {
        // No Discord identity to re-verify: keep the session tied to a guild the bot is still in.
        if (!client?.guilds?.cache?.has?.(session.guildId)) { sessions.delete(key); return res.status(403).json({ error: 'Permission denied.' }); }
        req.managementUser = {
          id: 'break-glass',
          username: 'Developer access code',
          role: 'admin',
          level: 'management',
          isDeveloper: false,
          isBreakGlass: true,
        };
        req.managementGuildId = session.guildId;
        req.managementViaBreakGlass = true;
        return next();
      }
      const auth = await memberFor(session.guildId, session.userId);
      if (!auth) { sessions.delete(key); return res.status(403).json({ error: 'Permission denied.' }); }
      req.managementUser = {
        id: session.userId,
        username: session.username,
        role: 'admin', // authorized management has full management access
        level: auth.level,
        isDeveloper: auth.level === 'developer',
      };
      req.managementGuildId = session.guildId;
      req.discordRoleAuth = true;
      return next();
    } catch (err) {
      console.error('[oauth] authorization check failed:', err.message);
      return res.status(503).json({ error: 'Authorization is temporarily unavailable.' });
    }
  }

  function developer(req, res, next) {
    if (req.managementUser?.isBreakGlass === true) {
      return res.status(403).json({ error: 'A developer access code cannot change role configuration. Sign in with the Discord Developer Role, or use the host-console recovery command.' });
    }
    if (req.managementUser?.isDeveloper !== true) return res.status(403).json({ error: 'Only the Developer Role may change role settings.' });
    return next();
  }

  const router = express.Router();
  router.use((req, res, next) => { res.set('Cache-Control', 'no-store'); res.set('Referrer-Policy', 'no-referrer'); next(); });
  router.use(express.json({ limit: '8kb' }));

  router.get('/start', (req, res) => {
    if (!requestSecure(req)) return respondError(req, res, 403, 'HTTPS is required. Set DASHBOARD_TRUST_PROXY if a trusted reverse proxy terminates TLS.', 'https');
    if (!throttle('start:' + (req.ip || 'unknown'))) return respondError(req, res, 429, 'Too many sign-in attempts. Try again later.', 'throttle');
    const available = client?.guilds?.cache ? [...client.guilds.cache.keys()] : [];
    const guildId = typeof req.query.guildId === 'string' && req.query.guildId ? req.query.guildId : (available.length === 1 ? available[0] : null);
    if (!roleStore.validId(guildId) || !client?.guilds?.cache?.has?.(guildId)) return respondError(req, res, 400, 'Choose a server the bot is in.', 'guild');
    purge(pending);
    if (pending.size >= MAX_PENDING) return respondError(req, res, 503, 'Sign-in is temporarily unavailable.', 'busy');
    const state = crypto.randomBytes(32).toString('hex');
    const verifier = crypto.randomBytes(32).toString('base64url');
    const challenge = crypto.createHash('sha256').update(verifier).digest('base64url');
    pending.set(state, { guildId, verifier, expires: now() + STATE_TTL_MS });
    res.cookie(STATE_COOKIE, state, { httpOnly: true, sameSite: 'lax', secure, path: CALLBACK_PATH, maxAge: STATE_TTL_MS });
    const query = new URLSearchParams({
      client_id: String(clientId), redirect_uri: redirect.href, response_type: 'code',
      scope: 'identify', state, code_challenge: challenge, code_challenge_method: 'S256',
    });
    return res.redirect('https://discord.com/oauth2/authorize?' + query.toString());
  });

  router.get('/callback', async (req, res) => {
    if (!requestSecure(req)) return respondError(req, res, 403, 'HTTPS is required.', 'https');
    if (!throttle('callback:' + (req.ip || 'unknown'))) return respondError(req, res, 429, 'Too many sign-in attempts. Try again later.', 'throttle');
    const state = typeof req.query.state === 'string' ? req.query.state : '';
    const saved = state ? pending.get(state) : null;
    // Only a request carrying the matching browser cookie consumes the pending state. A
    // cookie-less probe must not be able to invalidate the real user's in-flight sign-in.
    if (!saved || saved.expires <= now() || readCookie(req, STATE_COOKIE) !== state) {
      return respondError(req, res, 403, 'Sign-in expired or invalid. Start again.', 'state');
    }
    pending.delete(state); // single use: a replayed callback finds nothing here
    res.clearCookie(STATE_COOKIE, { httpOnly: true, sameSite: 'lax', secure, path: CALLBACK_PATH });
    if (typeof req.query.code !== 'string' || !req.query.code || req.query.code.length > 512) {
      return respondError(req, res, 403, 'Sign-in expired or invalid. Start again.', 'state');
    }
    try {
      const body = new URLSearchParams({
        client_id: String(clientId), client_secret: String(clientSecret), grant_type: 'authorization_code',
        code: req.query.code, redirect_uri: redirect.href, code_verifier: saved.verifier,
      });
      const tokenResponse = await fetchImpl(TOKEN_URL, {
        method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body, signal: AbortSignal.timeout(10000),
      });
      if (!tokenResponse.ok) throw new Error('Discord rejected the authorization code.');
      const token = await tokenResponse.json();
      if (!token || typeof token.access_token !== 'string' || !token.access_token || String(token.token_type || '').toLowerCase() !== 'bearer') throw new Error('Discord returned an unusable token.');
      const profileResponse = await fetchImpl(USER_URL, { headers: { Authorization: `Bearer ${token.access_token}` }, signal: AbortSignal.timeout(10000) });
      if (!profileResponse.ok) throw new Error('Discord identity lookup failed.');
      const user = await profileResponse.json();
      if (!roleStore.validId(user?.id) || typeof user.username !== 'string' || !user.username || user.username.length > 100) throw new Error('Discord returned an unusable identity.');
      const auth = await memberFor(saved.guildId, user.id);
      if (!auth) return respondError(req, res, 403, 'You do not have management access to that server.', 'access');
      purge(sessions);
      if (sessions.size >= MAX_SESSIONS) return respondError(req, res, 503, 'Sign-in is temporarily unavailable.', 'busy');
      const previous = readCookie(req, SESSION_COOKIE);
      if (previous) sessions.delete(previous);
      const key = crypto.randomBytes(32).toString('hex');
      sessions.set(key, { userId: user.id, username: user.username, guildId: saved.guildId, expires: now() + SESSION_TTL_MS });
      res.cookie(SESSION_COOKIE, key, { httpOnly: true, sameSite: 'lax', secure, path: '/', maxAge: SESSION_TTL_MS });
      notifyLogin({ user, guildName: client?.guilds?.cache?.get?.(saved.guildId)?.name, level: auth.level, via: 'discord' });
      return res.redirect('/');
    } catch (err) {
      console.error('[oauth] sign-in failed:', err.message);
      return respondError(req, res, 503, 'Discord sign-in failed. Try again.', 'discord');
    }
  });

  /**
   * Opt-in emergency entry: DASHBOARD_DEV_ACCESS_CODE. Disabled unless the operator set a code.
   * Never changes role configuration (see developer()), never bypasses guild scoping, and every
   * attempt is throttled; a success is written to the activity log.
   */
  router.post('/break-glass', async (req, res) => {
    res.set('Cache-Control', 'no-store');
    if (!requestSecure(req)) return res.status(403).json({ error: 'HTTPS is required.' });
    if (!originAllowed(req)) return res.status(403).json({ error: 'Same-origin request required.' });
    if (!throttle('breakglass:' + (req.ip || 'unknown'), 5, 10 * 60 * 1000)) {
      return res.status(429).json({ error: 'Too many attempts. Try again later.' });
    }
    if (!devAccessCode) {
      return res.status(503).json({ error: 'No developer access code is configured on this host.' });
    }
    const supplied = typeof req.body?.code === 'string' ? req.body.code : '';
    if (!supplied || supplied.length > 512 || !secretMatches(supplied)) {
      return res.status(403).json({ error: 'Invalid access code.' });
    }
    const available = client?.guilds?.cache ? [...client.guilds.cache.keys()] : [];
    const requested = typeof req.body?.guildId === 'string' && req.body.guildId ? req.body.guildId : null;
    const guildId = requested || (available.length === 1 ? available[0] : null);
    if (!roleStore.validId(guildId) || !client?.guilds?.cache?.has?.(guildId)) {
      return res.status(400).json({ error: 'Choose a server the bot is in.' });
    }
    purge(sessions);
    if (sessions.size >= MAX_SESSIONS) return res.status(503).json({ error: 'Sign-in is temporarily unavailable.' });
    const previous = readCookie(req, SESSION_COOKIE);
    if (previous) sessions.delete(previous);
    const key = crypto.randomBytes(32).toString('hex');
    sessions.set(key, { kind: 'breakGlass', guildId, expires: now() + SESSION_TTL_MS });
    res.cookie(SESSION_COOKIE, key, { httpOnly: true, sameSite: 'lax', secure, path: '/', maxAge: SESSION_TTL_MS });
    notifyLogin({
      user: { username: 'Developer access code', id: null },
      guildName: client?.guilds?.cache?.get?.(guildId)?.name,
      level: 'code', via: 'code',
    });
    try {
      await require('./activity').logActivity('break_glass_signin', {
        guildId, actorId: 'break-glass', actorName: 'Developer access code',
        details: `Guild ${guildId}: developer access code used to open a dashboard session`,
        dedupe: false,
      });
    } catch (error) {
      console.error('[oauth] could not audit the developer access code sign-in:', error.message);
    }
    return res.json({ ok: true });
  });

  /**
   * Unauthenticated diagnostics for the sign-in page: no secrets, no guild IDs, no session data.
   * Lets an operator see why a browser sign-in is being refused (TLS detection, code availability).
   */
  router.get('/health', (req, res) => {
    res.set('Cache-Control', 'no-store');
    res.json({
      ok: true,
      httpsDetected: requestSecure(req),
      assumeHttps,
      peer: req.socket?.remoteAddress || null,
      clientIp: req.ip || null,
      forwardedProto: req.get('x-forwarded-proto') || null,
      trustProxy,
      expectedOrigin: redirect.origin,
      redirectUri: redirect.href,
      breakGlassConfigured: Boolean(devAccessCode),
      guilds: client?.guilds?.cache?.size ?? 0,
    });
  });

  router.get('/session', authenticate, (req, res) => {
    const guild = client?.guilds?.cache?.get?.(req.managementGuildId);
    res.json({
      user: req.managementUser,
      guild: { id: req.managementGuildId, name: guild?.name || null },
      // Only the authorized server is exposed: a manager of one guild must not learn about others.
      guilds: guild ? [{ id: req.managementGuildId, name: guild.name || null }] : [],
    });
  });
  router.get('/admin-check', authenticate, (req, res) => res.json({ authorized: true }));
  router.post('/logout', (req, res) => {
    if (!originAllowed(req)) return res.status(403).json({ error: 'Same-origin request required.' });
    const key = readCookie(req, SESSION_COOKIE);
    if (key) sessions.delete(key);
    res.clearCookie(SESSION_COOKIE, { httpOnly: true, sameSite: 'lax', secure, path: '/' });
    return res.json({ ok: true });
  });

  function clear() { sessions.clear(); pending.clear(); starts.clear(); }

  return {
    router, authenticate, developer, hasSession, clear,
    sessionCookieName: SESSION_COOKIE,
    redirectUri: redirect.href,
  };
}

/** Read the environment, validate it, and build the verifier. Throws OAuthConfigurationError. */
function createFromEnvironment({ client, env = process.env, fetchImpl, roleStore } = {}) {
  const config = resolveOAuthConfig({ env });
  const proxyTrust = resolveProxyTrust(env);
  const oauth = createDiscordOAuth({
    client, clientId: config.clientId, clientSecret: config.clientSecret, redirectUri: config.redirectUri,
    fetchImpl, roleStore, devAccessCode: config.devAccessCode, assumeHttps: config.assumeHttps, trustProxy: proxyTrust,
    loginWebhookUrl: config.loginWebhookUrl,
  });
  return { oauth, proxyTrust, config };
}

module.exports = { createFromEnvironment, OAuthConfigurationError, createDiscordOAuth, resolveOAuthConfig, resolveProxyTrust };
