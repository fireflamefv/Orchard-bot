'use strict';
/**
 * routes/managementRoles.js — per-guild Developer Role / Management Roles configuration.
 *
 *   GET  /api/management-roles   any verified management member (developer or manager)
 *   PUT  /api/management-roles   the current Developer Role holder only
 *
 * Authorization is re-verified for every request by the OAuth verifier. The Developer Role itself
 * can never be changed here — that is Discord-only (/setupdevrole) or the trusted host recovery
 * command. Management roles are saved with optimistic concurrency so a stale tab cannot overwrite
 * a newer change.
 */
const express = require('express');
const roleStore = require('../../src/managementRoles');
const { asyncHandler } = require('../lib/http');

module.exports = function managementRolesRouter({ client, authenticate, developer } = {}) {
  if (typeof authenticate !== 'function' || typeof developer !== 'function') {
    throw new Error('Discord role authorization is required for /api/management-roles');
  }
  const router = express.Router();
  router.use(authenticate);
  router.use((req, res, next) => { res.set('Cache-Control', 'no-store'); next(); });

  /** Live role list for the guild, excluding @everyone. Never trusts client-supplied names. */
  async function availableRoles(guildId) {
    const guild = client?.guilds?.cache?.get?.(guildId);
    if (!guild || typeof guild.roles?.fetch !== 'function') {
      throw Object.assign(new Error('Server roles are unavailable.'), { statusCode: 503 });
    }
    const list = await guild.roles.fetch().catch(() => null);
    if (!list || typeof list.values !== 'function') {
      throw Object.assign(new Error('Server roles are unavailable.'), { statusCode: 503 });
    }
    return [...list.values()]
      .filter(r => r && r.id !== guildId && roleStore.validId(r.id))
      .map(r => ({ id: r.id, name: String(r.name || r.id), managed: Boolean(r.managed) }))
      .sort((a, b) => a.name.localeCompare(b.name));
  }

  router.get('/', asyncHandler(async (req, res) => {
    const config = roleStore.get(req.managementGuildId);
    if (!config) return res.status(404).json({ error: 'Developer Role is not configured.' });
    const roles = await availableRoles(req.managementGuildId);
    return res.json({
      guildId: req.managementGuildId,
      developerRoleId: config.developerRoleId,
      managementRoleIds: config.managementRoleIds,
      revision: config.revision,
      roles,
      isDeveloper: req.managementUser.isDeveloper === true,
    });
  }));

  router.put(
    '/',
    developer,
    asyncHandler(async (req, res, next) => {
      const body = req.body;
      if (!body || typeof body !== 'object' || Array.isArray(body) ||
          Object.keys(body).some(key => !['guildId', 'managementRoleIds', 'revision'].includes(key))) {
        return res.status(422).json({ error: 'Invalid role selection.' });
      }
      const ids = body.managementRoleIds, revision = body.revision;
      if (!Array.isArray(ids) || ids.length > 100 || ids.some(id => !roleStore.validId(id)) ||
          new Set(ids).size !== ids.length || !Number.isSafeInteger(revision) || revision < 0) {
        return res.status(422).json({ error: 'Invalid role selection.' });
      }
      const config = roleStore.get(req.managementGuildId);
      if (!config) return res.status(404).json({ error: 'Developer Role is not configured.' });
      if (config.revision !== revision) return res.status(409).json({ error: 'Role settings changed; reload and try again.' });
      if (ids.includes(config.developerRoleId)) return res.status(422).json({ error: 'The Developer Role cannot also be a Management Role.' });
      const roles = await availableRoles(req.managementGuildId);
      const valid = new Set(roles.map(r => r.id));
      if (ids.some(id => !valid.has(id))) return res.status(422).json({ error: 'A selected role is unavailable in this server.' });
      // Fetching roles may take time; re-verify the caller and keep the validated payload.
      req.roleUpdate = { ids, revision, developerRoleId: config.developerRoleId };
      return next();
    }),
    // Re-run the Discord identity + role verification immediately before persisting, so a role
    // removed while this request was in flight cannot still write settings.
    authenticate,
    developer,
    asyncHandler(async (req, res) => {
      const result = await roleStore.change(req.managementGuildId, {
        developerRoleId: req.roleUpdate.developerRoleId,
        managementRoleIds: req.roleUpdate.ids,
        expectedRevision: req.roleUpdate.revision,
        actor: { id: req.managementUser.id, name: req.managementUser.username },
        action: 'roles',
      });
      return res.json({
        guildId: req.managementGuildId,
        developerRoleId: result.developerRoleId,
        managementRoleIds: result.managementRoleIds,
        revision: result.revision,
      });
    }),
  );

  return router;
};
