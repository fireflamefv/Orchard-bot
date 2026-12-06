'use strict';
// Authorization must be checked on each interaction, not only when its UI was created.
const roles = require('./managementRoles');
async function level(interaction) {
  const guild = interaction?.guild, guildId = interaction?.guildId, userId = interaction?.user?.id;
  if (!guild || guild.id !== guildId || !roles.validId(guildId) || !roles.validId(userId) || typeof guild.members?.fetch !== 'function') return null;
  try {
    const record = roles.get(guildId);
    if (!record) return null;
    const member = await guild.members.fetch({ user: userId, force: true });
    if (!member || member.id !== userId || member.guild?.id !== guildId) return null;
    return roles.level(record, member, guild);
  } catch { return null; }
}
/** Convenience predicate: the author currently holds the Developer Role or a Management Role. */
async function isManagement(interaction) {
  try { return Boolean(await level(interaction)); } catch { return false; }
}
module.exports = { level, isManagement };
