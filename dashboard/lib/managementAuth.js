'use strict';
/**
 * dashboard/lib/managementAuth.js — route guard for management APIs.
 *
 * The only accepted proof of management access is the server-set marker written by the Discord
 * OAuth verifier (dashboard/lib/discordOAuth.js) after it re-checked the live guild membership
 * and roles for that request:
 *
 *     req.discordRoleAuth === true && req.managementUser && req.managementGuildId
 *
 * There is no shared-token branch and no local-account branch. A request that lacks the marker
 * is unauthenticated, even if it presents cookies or query parameters from other systems.
 *
 * The one exception is the opt-in operator break-glass code (DASHBOARD_DEV_ACCESS_CODE), which the
 * OAuth verifier marks with req.managementViaBreakGlass. It grants management access but never the
 * ability to change role configuration, and it is disabled unless the operator sets a code.
 */

function requireManagement() {
  return (req, res, next) => {
    res.set('Cache-Control', 'no-store');
    if ((req.discordRoleAuth === true || req.managementViaBreakGlass === true) && req.managementUser && req.managementGuildId) {
      return next();
    }
    return res.status(401).json({ error: 'Sign in with Discord.' });
  };
}

/** Sessions live in the OAuth verifier; kept so shutdown code has a stable no-op hook. */
function clearSessions() { /* no process-wide session store here */ }

module.exports = { requireManagement, clearSessions };
