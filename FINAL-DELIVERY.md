# Orchard upgrade — delivery and operations

## Scope and navigation

This upgrade extends the existing bot and purple-themed dashboard; it does not replace the ticket, application, panel, transcript or tracker flows. It adds no giveaway feature or database service.

- **Discord sign-in is the only way into the dashboard.** The shared access token, the local account store (`management-accounts.json`, `scripts/management-account.js`) and every localhost bypass have been removed. The single opt-in exception is `DASHBOARD_DEV_ACCESS_CODE` (off unless set): a rate-limited, audited emergency code that opens a management session but cannot change role configuration. Every page and every API is gated by a server-side session; Discord sessions re-check guild membership and roles with Discord on each request, while a code session is guild-scoped, rate-limited and audited. A missing or unsafe OAuth configuration stops the dashboard from starting rather than serving anything unauthenticated.
- **Developer Role and Management Roles (Settings).** One Developer Role per server; any number of Management Roles. Both groups get full management access. Only a current Developer Role holder can change either configuration, and the server rejects stale writes (`409`) instead of overwriting a newer change.
- **`/setupdevrole`.** The Discord server owner bootstraps the Developer Role only while none exists; afterwards only a current Developer Role holder may replace it. A role selector plus confirmation, permission re-check at confirmation, and per-guild persistence with audit.
- **Host-console recovery** (`scripts/recover-developer-role.js`) for a deleted or unheld Developer Role, with Discord-side verification and no owner/staff bypass.
- **Tickets → Cooldowns**: global and per-ticket-type durations, bypass roles, remaining-time notices, active recorded cooldowns and manual clearing. One-open-ticket and blacklist rules still apply.
- **Staff Management → Staff Profiles**: recorded individual metrics and history, plus private notes with edit history attributed to the authenticated Discord user. Notes stay out of ordinary staff views, exports and Discord reports.
- **Analytics → Staff Comparisons** and **Weekly Reports**, **Ticket Activity Heatmap**, **System → Embed Builder**: unchanged feature set, now behind the Discord session instead of local accounts. Weekly-report configuration and manual sends require the Developer Role or a Management Role; there is no separate `admin` tier.

See README for detailed limits, navigation and semantics.

## Installation and deployment

1. Run Node.js 20 or newer and `npm install`. Dependencies remain Discord.js, Express and dotenv; no new dependency was added.
2. Back up the **entire persistent data directory**, including backups, before deployment. Do not copy `.env` or runtime data into Git.
3. Deploy the branch and restart/redeploy the bot host. A Git push alone does not update a running host. Use one bot/dashboard process per data directory; queues are process-local and sessions are held in memory (a restart signs everyone out).
4. Configure `.env` from `.env.example`:
   - `DISCORD_TOKEN`, `DISCORD_CLIENT_ID`, `DISCORD_CLIENT_SECRET`.
   - `DASHBOARD_PUBLIC_URL=https://orchardbot.apps.bot-hosting.cloud` (or `DISCORD_OAUTH_REDIRECT_URI`).
   - `DASHBOARD_BIND=0.0.0.0` only where the host requires a public port.
   - `DASHBOARD_TRUST_PROXY=loopback` when HTTPS terminates on the same host, otherwise `false` or the proxy's CIDRs.
   - The dashboard refuses to start if these are incomplete or if `DASHBOARD_TRUST_PROXY=true`.
5. In the Discord Developer Portal → your application → **OAuth2 → Redirects**, register exactly:
   `https://orchardbot.apps.bot-hosting.cloud/api/management-auth/callback`
6. Sign in with Discord, then run `/setupdevrole` in the server as its owner to designate the Developer Role, and choose Management Roles under **Settings**.
7. Configure cooldowns, report destinations and embed channels in the dashboard, and test in a test Discord server before relying on them.

Exact redeploy and live-verification steps: [REDEPLOYMENT.md](REDEPLOYMENT.md).

## Discord access

The bot uses Guilds, Guild Messages, Direct Messages and Message Content intents. Enable the privileged **Message Content Intent** in the Discord Developer Portal. Invite with `bot` and `applications.commands` scopes. Existing ticket/application functions need appropriate channel-management, view, send, history and role-management permissions, and the bot role must be above roles it manages. Report and embed destinations require **View Channel**, **Send Messages** and **Embed Links** for the bot. Dashboard authorization does not grant Discord permissions; the bot checks its own destination permissions. No live Discord delivery or real-server interaction was performed in this workspace.

## Persistence and recovery

All paths are under `ORCHARD_DATA_DIR` if set, otherwise `data/`. Use persistent, access-controlled storage and protect backups:

| Path | Purpose |
| --- | --- |
| `tickets.json` | Existing tickets/configuration, opening and closing times, aggregate analytics, and timestamped staff message metadata. |
| `ticket-activity.json` | Existing event/activity log and selected configuration/manual-report audit events. |
| `dashboard-settings.json` | Dashboard preferences including timezone. |
| `ticket-cooldowns.json` | Per-server cooldown settings and manual-clear markers. |
| `management-roles.json` | Per-server Developer Role, Management Roles, revision and role-change audit. |
| `management-notes.json` | Private notes, prior versions and private note audit. |
| `weekly-reports.json` | Report configuration and automatic attempt markers. |
| `embed-templates.json` | Server-specific embed templates and management-only template/send audit. |
| `transcripts/` | Existing archived transcripts. |

Stores use atomic replacement and backup files. Recovery is store-specific: roles, cooldowns, private notes, reports and embed templates fail closed when invalid, or when their primary file is missing and a backup exists; inspect and restore deliberately. Older backups can restore an old Developer Role, deleted notes, cleared cooldowns or old delivery state. Removing a role from the active store does not erase older backups. Do not delete lock files until confirming the corresponding process/command is stopped. Weekly reports may leave `weekly-reports.json.scheduler.lock` after an abrupt shutdown. Message event metadata increases ticket-store size over time.

OAuth sessions are memory-only: there is no session file to protect or recover, and no account password store left to leak.

## Interpretation and known limitations

- Historical aggregate staff message counts have no timestamps and cannot support reconstructed weekly/date-range counts. Missing information appears as **No data**; recorded metrics are lower bounds and not staff-quality ratings. Participation may include a closer whose staff status was not independently verified. Profile history groups tickets by creation month rather than staff action date.
- Reopening a ticket removes its stored `closedAt`, so the heatmap cannot reconstruct all earlier closure events. Zeros are counts of stored evidence, not proof that nothing happened. Heatmap ranges are limited to five years.
- Scheduled reports reserve before sending for at-most-once scheduling. Failure or interruption after reservation requires an operator to inspect Discord and send manually if appropriate; a whole scheduled day missed while offline is not backfilled. Embed sends are audited as pending before delivery; check Discord before retrying an unknown outcome. Preview loads user-supplied remote image URLs in the browser and does not reproduce all Discord Markdown.
- A narrow crash window remains between Discord ticket-channel creation and saving the ticket record. The cooldown active list cannot infer current bypass-role membership without live role lookups.
- Authorizing each request costs one Discord member lookup; if Discord is unreachable the dashboard returns `503` rather than trusting a cached role set. Sessions end on restart.
- If the Developer Role is deleted *and* the server owner is unreachable, only the host console can restore access.

## Verification

`npm test` runs nineteen suites and exits 0. All of them use a **mocked Discord client/API** and a throwaway data directory: they cover the OAuth state/PKCE/CSRF flow, legacy token and anonymous rejection, live-role re-checks and revocation, guild isolation for ids/exports/transcripts/notes/mutations, Developer-only role writes with revision conflicts, `/setupdevrole` owner bootstrap and forged interactions, application-review authorization (staff flow preserved, Management Roles authorized, revocation between render and click, cross-guild button reuse), scoped settings, cooldown/one-open-ticket flows, private-note privacy, and host-console recovery, and the optional developer access code (disabled by default, throttled, audited, unable to write role configuration).

Also run: `node --check` on every changed JavaScript file, and `git diff --check`.

**Not verified here:** there is no browser or Discord connection in this workspace. The actual OAuth round-trip with Discord, a real `/setupdevrole`, real role revocation, live ticket creation and the responsive layout must be checked by a human in the deployed environment using [REDEPLOYMENT.md](REDEPLOYMENT.md). Mocked tests are not a substitute for that live pass.

## Changed files

Files changed from the pre-upgrade baseline (`5b377bf`) through Phases 1–7, plus the OAuth/roles migration:

- Docs: `README.md`, `.env.example`, `FINAL-DELIVERY.md`, `REDEPLOYMENT.md`, `PHASE-1-ARCHITECTURE.md`, `package.json`.
- OAuth and authorization: `dashboard/lib/discordOAuth.js`, `dashboard/lib/discordManagement.js`, `dashboard/lib/discordDashboardGate.js`, `dashboard/lib/managementAuth.js`, `dashboard/lib/publicAccess.js`, `dashboard/lib/guildScope.js`, `dashboard/lib/panelResync.js`, `dashboard/lib/staffProfiles.js`, `dashboard/routes/managementRoles.js`, `scripts/recover-developer-role.js`, `src/discordManagement.js`, `src/managementRoles.js`, `src/setupDevRole.js`, `src/index.js`, `src/applications.js`.
- Feature libraries: `dashboard/lib/activity.js`, `analytics.js`, `embedBuilder.js`, `managementNotes.js`, `performance.js`, `safe-json.js`, `ticketHeatmap.js`, `weeklyReports.js`; `dashboard/routes/cooldowns.js`, `embeds.js`, `heatmap.js`, `performance.js`, `staffProfiles.js`; `dashboard/server.js`.
- Frontend: `dashboard/public/discord-login.html` (Discord sign-in card with sign-in help and the optional access code), `js/login.js`, `index.html`, `css/style.css`, `js/managementAuth.js`, `js/managementRoles.js`, `js/login.js`, `js/app.js`, `js/settings.js`, plus the feature page scripts.
- Tests: `test/break-glass.test.js`, `test/integration.test.js`, `discord-oauth.test.js`, `discord-management.test.js`, `interaction-authorization.test.js`, `management-roles.test.js`, `management-roles-api.test.js`, `management-roles-concurrency.test.js`, `setup-dev-role-hardening.test.js`, `guild-scope.test.js`, `scoped-settings.test.js`, `staged-guild-routes.test.js`, `staged-discord-dashboard.test.js`, `recovery.test.js`, and the existing feature suites.
- Removed: `dashboard/lib/managementAccounts.js`, `scripts/management-account.js`, `test/management-accounts*.test.js`, and every reference to the shared `DASHBOARD_ACCESS_TOKEN`.
