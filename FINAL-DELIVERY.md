# Orchard upgrade — delivery and operations

## Scope and navigation

This upgrade extends the existing bot and purple-themed dashboard; it does not replace the ticket, application, panel, transcript or tracker flows. It adds no giveaway feature or database service.

- **Settings → Management sign-in**: individual `manager` and `admin` accounts, with scrypt-hashed passwords and server-side management authorization. Accounts are independent of Discord roles and currently grant management access across every server the bot can access. Existing dashboard pages and APIs retain their older local/shared-token access rules; individual sign-in does **not** protect all older pages.
- **Tickets → Cooldowns** (`admin`): global and per-ticket-type durations, bypass roles, remaining-time notices, active recorded cooldowns and manual clearing. One-open-ticket and blacklist rules still apply. The cooldown starts with the saved opening of a successful ticket; configuring a duration can also affect previously opened tickets.
- **Staff Management → Staff Profiles** (`manager`/`admin`): recorded individual metrics and history, plus private notes with edit history and attributed management audit. Notes are not included in ordinary staff views, exports or Discord reports.
- **Analytics → Staff Comparisons** (`manager`/`admin`): date-range comparisons and trend, based on individually attributable timestamped evidence. **Analytics → Weekly Reports**: admin configuration and manager/admin manual sends, plus optional scheduled Discord delivery.
- **Analytics → Ticket Activity Heatmap** (`manager`/`admin`): timezone-aware recorded creation and closure dates, daily/weekly/monthly view and ticket-event drilldown.
- **System → Embed Builder** (`manager`/`admin`): approximate live preview, server-side validation, reorderable fields, server-specific templates, attributed action audit and checked Discord sends with mentions disabled.

See README for detailed limits, navigation and semantics.

## Installation and deployment

1. Run Node.js 20 or newer and `npm install`. Existing dependencies are Discord.js, Express and dotenv; no new dependency was added for this upgrade.
2. Back up the **entire persistent data directory**, including backups, before deployment. Existing data remains in use. Do not copy `.env` or runtime data into Git.
3. Deploy the branch and restart/redeploy the bot host. A Git push alone does not update a running host. Use one bot/dashboard process per data directory; queues are process-local and management sessions are in memory.
4. Configure `.env` using `.env.example`. By default the dashboard binds to loopback; use SSH forwarding when remote. Public binding needs a separate strong `DASHBOARD_ACCESS_TOKEN`. Individual management sign-in in public mode additionally requires HTTPS via a trusted loopback reverse proxy and `MANAGEMENT_TRUST_LOOPBACK_PROXY=true`; the proxy must overwrite `X-Forwarded-Proto`, forward the correct host and restrict direct backend access. The server does not itself terminate TLS.
5. Provision individual accounts on the bot host; passwords are read on standard input, not arguments. For a Unix-like shell:

   ```sh
   read -r -s -p 'Management password: ' ORCHARD_MANAGEMENT_PASSWORD; echo
   printf '%s\n' "$ORCHARD_MANAGEMENT_PASSWORD" | node scripts/management-account.js set alice admin
   unset ORCHARD_MANAGEMENT_PASSWORD
   ```

   Use a unique password of at least 16 characters and replace `alice`. Use `manager` instead of `admin` as needed. `node scripts/management-account.js list` lists accounts; `node scripts/management-account.js disable alice` revokes one. Account reset, disable or restart invalidates sessions. Do not share individual credentials.
6. Configure cooldowns and report destination in the dashboard, and test in the test Discord server before relying on them.

## Discord access

The bot uses Guilds, Guild Messages, Direct Messages and Message Content intents. Enable the privileged **Message Content Intent** in the Discord Developer Portal. Invite with `bot` and `applications.commands` scopes. Existing ticket/application functions need appropriate channel-management, view, send, history and role-management permissions, and the bot role must be above roles it manages. Report and embed destinations require **View Channel**, **Send Messages** and **Embed Links** for the bot. Dashboard management identity does not grant Discord permissions; the bot checks its own destination permissions. No live Discord delivery or real-server interaction was performed in this workspace; exercise ticket opening/closing, bypass roles, reports and embeds on the test server.

## Persistence and recovery

All paths are under `ORCHARD_DATA_DIR` if set, otherwise `data/`. Use persistent, access-controlled storage and protect backups:

| Path | Purpose |
| --- | --- |
| `tickets.json` | Existing tickets/configuration, opening and closing times, aggregate analytics, and new timestamped staff message metadata. |
| `ticket-activity.json` | Existing event/activity log and selected configuration/manual-report audit events. |
| `dashboard-settings.json` | Dashboard preferences including timezone. |
| `ticket-cooldowns.json` | Per-server cooldown settings and manual-clear markers. |
| `management-accounts.json` | Individual account hashes and revisions. |
| `management-notes.json` | Private notes, prior versions and private note audit. |
| `weekly-reports.json` | Report configuration and automatic attempt markers. |
| `embed-templates.json` | Server-specific embed templates and management-only template/send audit. |
| `transcripts/` | Existing archived transcripts. |

Stores use atomic replacement and backup files. Recovery is store-specific: accounts, cooldowns, private notes, reports and embed templates fail closed when invalid, or when their primary file is missing and a backup exists; inspect and restore deliberately. Older backups can restore revoked accounts, deleted notes, cleared cooldowns or old delivery state. Removing a note from the active store does not erase older backups. Do not delete lock files until confirming the corresponding process/command is stopped. Weekly reports may leave `weekly-reports.json.scheduler.lock` after an abrupt shutdown; account provisioning may leave `management-accounts.json.lock`. Message event metadata increases ticket-store size over time.

## Interpretation and known limitations

- Historical aggregate staff message counts have no timestamps and cannot support reconstructed weekly/date-range counts. Missing information appears as **No data**; recorded metrics are lower bounds and not staff-quality ratings. Participation may include a closer whose staff status was not independently verified. Profile history groups tickets by creation month rather than staff action date. Date-range solo handling and most-active/no-activity report rankings are unavailable where the existing records cannot prove them.
- Reopening a ticket removes its stored `closedAt`, so the heatmap cannot reconstruct all earlier closure events. Zeros are counts of stored evidence, not proof that nothing happened. Heatmap ranges are limited to five years.
- Scheduled reports reserve before sending for at-most-once scheduling. Failure or interruption after reservation requires an operator to inspect Discord and send manually if appropriate; a whole scheduled day missed while offline is not backfilled. Embed sends are audited as pending before delivery and then sent or unconfirmed; check Discord before retrying an unknown outcome. Preview loads user-supplied remote image URLs in the browser and does not reproduce all Discord Markdown.
- A narrow crash window remains between Discord ticket-channel creation and saving the ticket record. The cooldown active list cannot infer current bypass-role membership without live role lookups. A server restart invalidates management sessions.

## Verification

`npm test` covers existing dashboard/API regressions, authentication and CSRF, individual account revocation and storage failure, cooldown persistence and mocked interactions, note privacy and audit, date/DST calculations, comparisons and scheduled reports, heatmap drilldown and guild isolation, and embed validation/templates/permissions/audit with mocked Discord. JavaScript syntax checks and `git diff --check` passed. Headless browser checks used isolated demo data and covered all 19 navigation pages at desktop and mobile widths, plus heatmap drilldown, embed template actions and delayed-response logout cleanup. Demo data is never production evidence. No real Discord send, production deployment or live Discord ticket flow was verified.

## Changed files

Files changed from the pre-upgrade baseline (`5b377bf`) through Phases 1–6, plus Phase 7:

- `PHASE-1-ARCHITECTURE.md`, `README.md`, `.env.example`, `FINAL-DELIVERY.md`, `package.json`.
- `dashboard/lib/activity.js`, `analytics.js`, `embedBuilder.js`, `managementAccounts.js`, `managementAuth.js`, `managementNotes.js`, `performance.js`, `safe-json.js`, `staffProfiles.js`, `ticketHeatmap.js`, `weeklyReports.js`.
- `dashboard/routes/cooldowns.js`, `embeds.js`, `heatmap.js`, `performance.js`, `staffProfiles.js`; `dashboard/server.js`.
- `dashboard/public/css/style.css`, `dashboard/public/index.html`; `dashboard/public/js/analytics.js`, `app.js`, `cooldowns.js`, `embedBuilder.js`, `managementAuth.js`, `performance.js`, `staffProfiles.js`, `staffTracker.js`, `ticketHeatmap.js`.
- `scripts/management-account.js`; `src/cooldowns.js`, `src/index.js`, `src/store.js`.
- `test/cooldown-bot.test.js`, `embed-builder.test.js`, `heatmap.test.js`, `integration.test.js`, `performance.test.js`.

Phase 7 fixes missing-primary credential-store recovery, adds the Secure flag to the shared dashboard cookie when HTTPS is detected, and prevents a delayed embed-template response from repopulating the editor after sign-out.
