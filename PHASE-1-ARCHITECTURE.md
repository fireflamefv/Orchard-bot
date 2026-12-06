# Orchard Bot: Phase 1 architecture and security review

This document records the integration points and limitations identified during the Phase 1 review. It is preserved as a historical record: its access-model section describes the state **before** the Discord OAuth migration. The current behaviour is documented in `README.md` and `REDEPLOYMENT.md` — Discord OAuth is now the only dashboard authorization, with no shared token and no loopback bypass.

## Runtime and existing features

- `src/index.js` creates the Discord.js client, registers slash commands, starts the dashboard, and handles ticket interactions, ticket message events, close requests, transcript generation and shutdown. `src/ticketPanels.js` validates and renders configured panels and ticket forms. `src/applications.js` owns application interactions, DM question flows, review decisions and timeout scheduling. `src/blacklist.js` contains shared blacklist helpers. `src/transcriptArchive.js` writes transcript archives.
- A ticket is checked at panel selection and again at modal submission. The modal path uses a per-guild/per-member in-process creation lock, checks for an existing open ticket, creates the Discord channel and then stores the ticket. Cooldown enforcement must account for both the lock and failures between channel creation and persistence; it must not replace the existing open-ticket check.
- The bot uses Guilds, GuildMessages, DirectMessages and MessageContent intents. Discord-side staff checks rely on Manage Channels and configured roles; these do not authenticate dashboard visitors.
- The Express dashboard starts inside the bot process (`dashboard/server.js`). Its API routes are under `dashboard/routes/`, and shared helpers are under `dashboard/lib/`. The browser is a single dashboard in `dashboard/public/index.html`, with navigation and shared utilities in `dashboard/public/js/app.js`, page-specific modules and a shared stylesheet. Existing pages include applications, panel editing, history, logs, exports, analytics and staff tracking.

## Persistence and concurrency

- `src/store.js` owns `data/tickets.json`, containing guild configuration, ticket records and application records. Writes use a temporary file, rename and backup. `updateData` serializes a read-modify-write operation, but several older APIs read before entering the write queue and can write a stale snapshot. New functionality must not assume those older methods are safe against concurrent updates. Any changes to shared state require concurrency testing and careful integration with existing writers.
- `src/ticketPanels.js` owns a separate `ticket-panels.json`. `dashboard/lib/safe-json.js` supplies a per-file serialized atomic JSON store with backup and recovery for dashboard-owned files, including `dashboard-settings.json` and `ticket-activity.json`. The data directory is configurable with `ORCHARD_DATA_DIR` and is ignored by Git.
- New credentials and management notes must not be stored in public assets, normal exports or activity details. Credential storage needs restrictive filesystem permissions, safe password hashing, secure provisioning and a tested corruption/recovery policy. Atomic writes alone do not supply access control.

## Dashboard access and privacy boundary

- Local mode binds to loopback and has no user authentication. Optional public mode requires a single shared access token and issues the same HMAC-derived session value to every visitor. It has no per-person identity or authorization levels.
- The shared token and loopback access therefore cannot determine whether a visitor is management, attribute actions to an individual, or enforce private notes. A separate individual-account layer and server-side checks are prerequisites for management-only features. Hiding controls is insufficient.
- Existing endpoints are currently behind the shared gate in public mode but have no individual-role checks. Introducing a management-only layer for new features must not be represented as making all existing dashboard data private from other shared-token users. Existing reports, transcripts, submissions, configuration and exports retain their current access model unless explicitly migrated.
- Public mode provides no TLS itself. Password-based account login over a network must require a trusted HTTPS termination arrangement; a loopback-only deployment or SSH tunnel is another option. Cookies and mutation endpoints require an explicit session, CSRF and origin strategy.
- Separate dashboard accounts are not automatically verified against Discord roles. Management account provisioning, revocation, permission assignment, session invalidation and audit attribution need explicit tests. Bot-side Discord permissions must still be checked independently for sending messages.

## Recorded analytics and proposed integration points

- `dashboard/lib/ticketSource.js` normalizes ticket records. `dashboard/lib/analytics.js` records ticket events, participant IDs, staff names, avatars, aggregate message counts, first responses and some activity timestamps. `dashboard/lib/stats.js`, `tz.js` and `http.js` provide date ranges, aggregation and timezone helpers. Routes `staff.js`, `staffTracker.js`, `tickets.js` and `dashboard.js` expose existing analytics.
- Staff participation and message counts are generally aggregate ticket fields, not per-message timestamped events. Consequently, historical weekly or arbitrary-range staff message activity cannot reliably be reconstructed, and ticket creation time is not necessarily the date of staff participation. Older records can also lack participation, first-response or closure information. New views and reports must communicate coverage and use `No data` when a value cannot be determined.
- First-recorded staff dates and staff-specific last-activity dates are not necessarily recorded. Live Discord member/role/avatar lookup can fail or be incomplete; those fields must not be invented. Staff roster completeness and no-activity claims must also account for unavailable guild membership data and intents.
- Heatmaps can use recorded `createdAt` and `closedAt`, bucketed in the configured dashboard timezone. Profiles, comparisons, reports and heatmap should reuse the existing dashboard and normalized data, with clearly defined per-metric date semantics.
- `dashboard/lib/activity.js` records ticket/admin events, and routes expose activity and CSV exports. Future management-note audits should record action, actor, target and time but never note contents; access to any sensitive audit metadata needs explicit authorization.

## Verification status

The pre-upgrade `npm test` suite passed before implementation; that baseline did not cover management authorization, private notes or the later features. The access model described above was subsequently replaced: individual accounts, the shared token and the loopback bypass were removed in favour of Discord OAuth with per-request membership and role checks. See `README.md` for the current model and `FINAL-DELIVERY.md` for the verification status of the delivered work.
