# Orchard ticket bot

A self-hosted Discord ticket and application bot with private ticket channels, staff access, member controls, close confirmation, transcripts, and application reviews.

## Features

- Support, Report, Billing, Miscellaneous, and Bug Report ticket panels
- Reason blacklist for ticket openings: complete-phrase, case-insensitive matching on the ticket reason; members who match receive a DM and no ticket is opened
- Ticket blacklist role: members with the configured role cannot open tickets (DM: “You are blacklisted from opening a ticket.”)
- Application blacklist role: members with the configured role cannot start or submit applications (DM: “You are blacklisted from submitting an application.”)
- “Top ticket reasons” statistics on the ticket configuration page (reasons are recorded for new tickets; older tickets are reported as not recorded)
- Applications managed on the web: panel channel, review channels, accepted roles, panel text, panel posting, and a Submissions queue (pending/accepted/denied/cancelled) with answer review
- Application forms with staff Accept / Deny review buttons
- One active ticket per member
- Private ticket channels visible only to the opener and designated staff
- Staff can add and remove ticket participants
- Ticket forms gather information before opening a ticket
- Close confirmation and optional transcript archive channel
- Slash commands registered automatically at startup
- File-backed persistence with no database service required

## Setup

1. Install **Node.js 20 or newer**.
2. Clone the repository, then run `npm install`.
3. Copy `.env.example` to `.env`, and set `DISCORD_TOKEN`.
4. In the Discord Developer Portal, create a bot, enable the **Message Content Intent**, and invite it with the `bot` and `applications.commands` scopes.
5. Give the bot a role above the roles it must manage, with **Manage Channels**, **View Channels**, **Send Messages**, **Read Message History**, and **Manage Roles** permissions.
6. Run `npm start`.
7. Open the dashboard (see “Analytics website” below) and configure the ticket system on **Ticket Settings** and the application review settings on **Applications** — both save to the same config the bot reads and apply immediately.
8. Configure the Bug Report ticket category on the dashboard under Ticket Settings.
9. Open the dashboard → Ticket Settings to configure the reason blacklist (role + phrases) and review the “Top ticket reasons” statistics. Blacklist changes apply immediately.
10. Use the ticket and application panels to let members submit requests.

For rapid command updates during development, set `GUILD_ID` in `.env`. Otherwise, global slash commands can take up to an hour to appear.

## Commands

- `/ticket panel` — post another ticket panel
- `/ticket transcript` — download an HTML transcript of the current ticket
- `/close` — close the current ticket
- `/closerequest` — request that the current ticket be closed
- `/add` and `/remove` — manage ticket participants (staff)
- `/application panel` — post another application panel
- `/application list` — list configured application types

## Hosting

The bot stores its configuration and ticket state in `data/tickets.json`. Use persistent disk storage if deploying to a host such as Railway, Render, or a VPS.

## Ticket analytics website

`npm start` also launches a local analytics website for the ticket system — no hosting or database required. By default it binds to **127.0.0.1 only**, opens automatically in your default browser, and stops cleanly with the bot. Public binding is an explicit opt-in described below. If the port is already in use, the bot keeps running and the website is simply not served.

**Pages**: Home; Analytics, Staff Comparisons, Ticket Activity Heatmap and Weekly Reports; Tickets → Configuration, Ticket Panels, Ticket Management, Staff Tracker and Cooldowns; Staff Management → Staff Profiles; Applications → Configuration, Application Panels and Submissions; System → Embed Builder, Categories, Activity Logs, Exports and Settings.

**What it shows**

- Dashboard: created/closed/open totals, today/week/month creation, average first response and closing time, creation vs closure graph, category distribution, recent ticket and staff activity.
- Ticket Statistics: totals, per-day/week/month creation, average duration and first response time, category breakdown, filters.
- Staff Statistics: per-member tickets handled/closed, messages in tickets, average response and closing time, last activity, leaderboards, per-staff drill-down.
- Ticket History: search by ticket number, owner name/ID; filter by category/status/staff/date; pagination; detail modal with event history; transcript download (when archived).
- Categories: real per-category totals/open/closed/average closing time/percent of total for the configured categories (Support, Report, Billing, Miscellaneous, Bug Report).
- Activity Logs: ticket opened/closed, close requests submitted/accepted/denied, staff added/removed, member added/removed, transcript generated/failed, panel created, ticket and application settings changes — with search and filters. (Historical “FAQ settings changed” entries remain visible.)
- Exports: ticket stats, staff stats, ticket history, activity logs and category stats as **CSV or JSON**, filtered by the selected date range. Downloads are real files.
- Settings: dark (default) or light theme, refresh interval, default date filter, IANA timezone — saved to `data/dashboard-settings.json` and restored on boot. Port info and bot connection status are shown on the same page.

**Date filters**: Today, Yesterday, Last 7/30/90 days, This year, All time, and Custom (max 5 years) — supported analytics pages and exports use this filter. Staff comparisons use their own dates and weekly reports use their configured seven-day reporting period.

**Access modes**

- **Default (recommended): localhost-only.** The site binds to `127.0.0.1`, needs no login, and is never reachable from outside the machine. For a server/VPS, reach it with `ssh -L 3000:127.0.0.1:3000 user@server` and open `http://127.0.0.1:3000` locally.
- **Shared hosting / public port (opt-in, token-gated).** If your host only exposes one port and you cannot SSH in, set `DASHBOARD_BIND=0.0.0.0`, `DASHBOARD_ACCESS_TOKEN=<16+ random chars>` ((the allocated port is picked up automatically from the panel's `SERVER_PORT`; set `DASHBOARD_PORT` only to override it). Visitors must sign in at `/login`; sessions are HttpOnly cookies valid 7 days; the login is rate-limited; API routes answer `401` without a session. **The dashboard refuses to start publicly without a strong token.** This server does not provide TLS — where possible put nginx/caddy/Cloudflare in front with HTTPS, or keep using the SSH tunnel.

**Configuration** (in `.env`, all optional)

- `DASHBOARD_PORT` — website port (default `3000`, or the host-provided `SERVER_PORT` when set). Reachability depends on `DASHBOARD_BIND`.
- `DASHBOARD_NO_OPEN` — set to `true` to stop the browser opening automatically (also auto-disabled when `CI=true`).
- `ORCHARD_DATA_DIR` — override the `data/` directory (used by the test suite).
- `DASHBOARD_BIND` — bind address (default `127.0.0.1`). Non-loopback values require `DASHBOARD_ACCESS_TOKEN`.
- `DASHBOARD_ACCESS_TOKEN` — shared-hosting access token (min 16 chars; use 32+ random chars). Required iff `DASHBOARD_BIND` is non-loopback.
- `MANAGEMENT_TRUST_LOOPBACK_PROXY` — set to `true` only behind a trusted loopback HTTPS proxy that overwrites `X-Forwarded-Proto`; see management sign-in below.

**Files**

- `data/tickets.json` — source of truth for tickets (as before; analytics fields are additive).
- `data/ticket-activity.json` — append-only, deduplicated ticket activity log.
- `data/dashboard-settings.json` — website preferences.
- `data/transcripts/` — local copies of HTML transcripts for dashboard download.

The primary JSON stores use atomic temp-file replacement with `.bak` backups. Recovery differs by store: security-sensitive account, cooldown, note, report and embed stores fail closed rather than automatically restoring an older state; some legacy stores can quarantine corrupt files and restore a backup or use defaults. Ticket records survive channel deletion, analytics fields are backfilled idempotently on every boot, and deleting `data/tickets.json` does not lose activity history. Statistics are fresh-baseline: tickets opened before the analytics system was deployed contribute their raw totals, but average response/closing times are computed only from tickets with recorded analytics data (shown as `N/A · no samples`, never as 0).

**Testing**

```bash
npm test
```

Runs an integration suite (mocked Discord client, throwaway data directory, real HTTP against the real Express app): dashboard/statistics/staff/history/categories/activity/exports endpoints, CSV BOM and JSON validity, settings validation and persistence, restart persistence, EADDRINUSE handling, and path-traversal safety. It never touches the live bot or `data/`.

**Honesty notes**

- Bot messages never count as staff responses; first response time is measured from ticket creation to the first recorded staff message by someone other than the ticket owner (staff = Manage Channels permission or configured staff/high-staff roles).
- Averages without recorded samples display `N/A`, not zero. This bot does not delete tickets when their channels are deleted (it has no delete flow), so "deleted tickets" is reported as `N/A — not tracked` rather than a fabricated number.
- Live-Discord verification (Message Content Intent, panel flows) still requires running the bot in your server.

### Individual management sign-in (Phase 1 foundation)

Management accounts are distinct from the optional shared dashboard access token. A trusted operator on the bot host provisions accounts; passwords are hashed with scrypt and are never passed as command-line arguments. On a Unix-like host, create or reset an account using a no-echo prompt:

```sh
read -r -s -p 'Management password: ' ORCHARD_MANAGEMENT_PASSWORD; echo
printf '%s\n' "$ORCHARD_MANAGEMENT_PASSWORD" | node scripts/management-account.js set alice admin
unset ORCHARD_MANAGEMENT_PASSWORD
```

Use a unique password of at least 16 characters; replace `alice` with the individual username and use `admin` or `manager`. Run `node scripts/management-account.js list` to list account names and status, and `node scripts/management-account.js disable alice` to revoke an account. Setting an existing username resets its password and role and re-enables it. Account changes invalidate that account's existing sessions. The command reads `.env` and respects `ORCHARD_DATA_DIR`. Provisioning changes are logged with the host operator name, not the password; this is not proof of a Discord identity.

Sign in under **Settings → Management sign-in**. Sessions use random HttpOnly, SameSite=Strict cookies, expire after eight hours, and are invalidated by restart, password/role changes or account disablement. Only the host operator can provision accounts; `admin` and `manager` are dashboard roles, not Discord roles. Management-only endpoints apply `requireManagement()` or `requireManagement('admin')` on the server.

Existing dashboard pages and APIs keep their previous local/shared-token access behavior. **Individual management sign-in does not make those existing pages private** and does not replace the existing shared token in public mode. Limit access to the dashboard accordingly.

For a publicly bound dashboard, individual login and management endpoints require HTTPS. The app does not terminate TLS. Place it behind a trusted **loopback** HTTPS reverse proxy, restrict direct access to the backend, and set `MANAGEMENT_TRUST_LOOPBACK_PROXY=true`; the proxy must overwrite (not trust client-supplied) `X-Forwarded-Proto` with `https` and forward the correct `Host`. This option also requires HTTPS for individual sign-in when the dashboard itself binds to loopback. Without a trusted proxy, public HTTP management login is refused. The existing shared-token login remains a separate, older access mechanism; protect it with HTTPS as well.

Account hashes are held in `data/management-accounts.json` (and a `.bak` on changes), with file permissions restricted to the host account where supported. Protect the data directory and backups. Damaged account storage, or a missing primary when a backup exists, fails closed rather than automatically restoring an older backup that might re-enable a revoked account. An operator must inspect and restore data deliberately. If a provisioning command is interrupted and leaves `management-accounts.json.lock`, confirm no other provisioning command is running before removing the lock. Sessions are intentionally not stored on disk. No new dependency is required.

### Ticket cooldowns

Sign in with an individual **admin** account under Settings, then open **Tickets → Cooldowns**. Enable the feature, set the global duration in seconds, optionally set a separate duration for each configured ticket type, and choose bypass roles using the available role checkboxes or comma-separated Discord role IDs. Save the settings. A duration of zero disables that rule; the maximum is 365 days. For installations where the bot is in multiple servers, enter the server ID and click **Load server**. Accounts with the `manager` role cannot access this page's API; `admin` accounts can manage cooldowns in any server available to this bot.

The global rule uses the member's latest recorded ticket opening of any type; each type-specific rule uses the latest recorded opening of that type. When both apply, the longer remaining wait wins. Enabling or changing a duration also applies it to previously recorded tickets, and ticket records without a usable opening timestamp cannot be counted. A configured bypass role bypasses cooldowns, but not the existing one-open-ticket restriction or ticket blacklist. Checks occur at panel selection and again under the existing creation lock at form submission. The member sees an ephemeral message with the remaining time. The dashboard's active list is based on ticket timestamps and does not look up each member's current roles, so a member who currently has a bypass role may still appear in that list.

Use **Clear** next to a member or enter a Discord user ID to clear all of that member's current cooldowns for the selected server. Clearing does not close an open ticket, and a later ticket starts a new cooldown. Changes and clears are recorded in the activity log with the management account identity. Cooldown settings and clear markers are stored per server in `data/ticket-cooldowns.json` with atomic writes and a backup; opening timestamps remain in `tickets.json`. Both files are needed for recovery. If the cooldown file is corrupt or missing while a backup exists, cooldown operations fail closed rather than silently resetting settings. An operator should inspect and restore the correct data deliberately; an older backup may undo recent changes or clears. No new dependency or Discord intent is required.

### Staff profiles and private management notes

Sign in as an individual `manager` or `admin` under **Settings → Management sign-in**, then open **Staff Management → Staff Profiles**, or click a staff member's name in the Staff Tracker or Analytics team table. These profiles and their notes require the individual management session on the server; the shared dashboard token alone is not sufficient. For multiple servers, enter a server ID and load it. Management accounts currently authorize access to all servers visible to the bot; they are not linked to Discord identities or limited to particular servers.

The profile is scoped to one server and presents overview, ticket statistics, performance history and management notes. Participation and solo counts use recorded staff IDs and staff-message authors; handled means recorded participation, first response or closure, while closed means the recorded closer. The current tracking system can add a ticket closer to staff IDs even if their staff status was not recorded, so historical counts may include such closers. Older tickets may also lack staff tracking. Counts describe recorded evidence and are not a measure of staff quality. Ticket messages are aggregate counts, not timestamped message histories. The average handling time is the opening-to-close duration of tickets closed by that person, not time the person personally worked. The earliest and latest dates are individually attributable recorded timestamps, not necessarily the actual first or last time the person participated. Current roles and identity come from Discord when available; unavailable values show **No data**. History groups tickets by their creation month in the dashboard timezone and reflects their currently recorded outcomes, not activity dates.

Managers can create, edit and delete notes, select an optional category, and inspect earlier versions of an edited note. Each action and its management account identity, target and time are committed atomically with the note data to a private management activity log shown on the profile. The log never includes note text. Standard staff reports and CSV/JSON exports do not include the notes or their private activity log. Limits are 2,000 characters per note, 40 per category, 200 current notes per person, and 100 prior versions per note.

Notes and their private audit trail are stored by server in `data/management-notes.json` with a separate `.bak` and restrictive file permissions where supported. Protect the data directory and backups from untrusted host users. Deleting a note removes it and its versions from the live store but an older filesystem backup may still contain them; handle backup retention and any secure deletion separately. Corrupt or missing note storage with an existing backup fails closed; an operator must inspect backups and restore deliberately, since an old backup could resurrect deleted content. No new dependency or Discord intent is required.

### Autoresponder

An `admin` signs in under **Settings → Management sign-in**, then opens **System → Autoresponder**. The module is disabled initially. It applies to all accessible server channels by default; select excluded channels or paste their IDs. Excluding a parent channel also excludes its threads. Each rule can add its own excluded channel IDs and ignored or required role IDs. Rules with role restrictions are skipped when the member's roles are unavailable. Choose **Add rule**, enter a trigger and response, click **Apply rule to list**, then **Save settings**. Changes and enablement do not take effect until saved; the revision check rejects stale edits from another session. Settings saves are attributed in the management-only audit.

Rules are ordered. The first enabled rule whose trigger and restrictions match is selected; later rules do not fire if the selected rule is cooling down or the bot cannot send. Matching is case-insensitive: without wildcard the trimmed message must equal the trigger, while wildcard matches it anywhere. `{*}` matches any non-empty message; put it last if it is a fallback. Unlike Dyno's documented ignored-rule edge case, a rule excluded by channel or role is skipped so a later eligible rule may match. Bots, webhooks, DMs and empty messages are ignored.

Responses support plain text, embeds, up to three emoji reactions, and a **single Components V2 text-display** component. Embeds can be created with a title/description/color or copied as a snapshot from a saved Embed Builder template; later template changes do not update an existing rule automatically. Components V2 support is limited to text display, not Dyno's full component editor, buttons, media or containers. Emoji availability and Discord delivery are checked by Discord; reaction failures can occur after earlier reactions have already been added.

Text and embed text support `{user}`, `{username}`, `{server}`, `{channel}`, `{avatar}`, `{everyone}`, `{here}`, plus `{@username}`, `{&role}`, `{#channel}`. Named lookups use the bot's current guild cache and unresolved names remain unchanged. These placeholders produce text/links but **never ping**: all responses disable allowed mentions, including everyone, roles and users. Placeholders are not expanded inside embed URL fields. Responses are validated when saved and again after variable expansion; an oversized expanded response is not sent.

The per-rule, per-user cooldown is 0–86,400 seconds; even zero has a one-second minimum to suppress concurrent duplicates. Cooldowns are held in process memory and reset on restart; they are not a distributed rate limit. Rules are capped at 100 per server. The bot needs the **Message Content Intent** enabled, **View Channel** and **Send Messages** (or **Send Messages in Threads**) for text/components, **Embed Links** for embeds, and **Add Reactions** plus **Read Message History** for reactions. Only channels the bot can access are observed. Missing permissions prevent a send; Discord delivery failures are logged without message contents.

Settings and audit are saved per server in `data/autoresponder.json` (or `ORCHARD_DATA_DIR`), with restrictive permissions and an atomic backup. Triggering message contents are not saved. Missing/invalid primary storage with a backup fails closed and needs deliberate operator recovery. This is a single-process deployment; permissions and management accounts follow the existing dashboard security model. No live Discord delivery was verified by the test suite.

### Discord embed builder

After **Settings → Management sign-in**, open **System → Embed Builder**. Select the server when the bot belongs to more than one, compose an embed and use the live preview. The editor supports title and title link, description, hex color, author name/link/icon, footer text/icon, image, thumbnail, and up to 25 inline or full-width fields with up/down reordering. Preview is approximate: Discord renders Markdown and images itself. Image URLs are loaded by the browser for the preview; use trusted URLs.

Save a named template, load or update it, or delete it; templates are isolated by server. Enter a text or announcement channel ID (or select a channel) and confirm to send. The server validates Discord field and aggregate text limits, URL schemes and colors, checks the individual management session and the bot's **View Channel**, **Send Messages** and **Embed Links** permissions, and disables mentions. A management account is not a Discord role: dashboard access and the bot's channel access are separate.

Templates and the management-only action audit are stored atomically in `data/embed-templates.json` with a restricted `.bak` (or under `ORCHARD_DATA_DIR`). They contain template content, so protect backups. Audit records attribute template changes and send attempts to the authenticated account without storing embed contents. A send is marked pending before contacting Discord, then sent or unconfirmed; pending/unconfirmed can mean the message was delivered despite an error or crash. **Check the channel before retrying** to avoid duplicates. Missing or invalid storage with a backup fails closed and needs operator recovery; do not silently restore an older backup. This storage shares the existing single-process write-queue deployment assumption.

### Ticket activity heatmap

Sign in with an individual management account in **Settings → Management sign-in**, then open **Analytics → Ticket Activity Heatmap**. Choose a dashboard date range and the daily, weekly or monthly view; select a cell to list its recorded ticket opening and closure events. A single ticket can contribute both an opening and a closure. The legend represents the sum of recorded events, not unique tickets, and weekly/monthly periods at the edges may be partial. Select the server ID when the bot is in multiple servers. The dashboard's configured timezone determines calendar dates, including daylight-saving changes. Custom ranges and all-time are limited to five years; choose a shorter custom range if all-time exceeds that limit.

The heatmap reads existing ticket records and creates no additional storage. Counts are **recorded timestamps only**, not guaranteed complete historical totals. Missing/invalid creation and closure timestamps are reported in the coverage line. Reopening a ticket removes its stored `closedAt`, so earlier closure events can be missing; the map does not reconstruct them. A zero means no matching recorded events, not proof that nothing happened. A server with no usable timestamps displays No data. Only management accounts can use these server-scoped endpoints.

### Staff comparisons and weekly reports

Sign in under **Settings → Management sign-in**. Under **Analytics → Staff Comparisons**, load a server, select 2–10 staff members and an inclusive date range (up to 366 local calendar days). The comparison table, equal-length previous-period changes, weekly trend chart and accompanying table use the dashboard timezone. Click a name to open that server's staff profile. Values are based only on individually attributable timestamped evidence: staff additions, first responses, closes and staff messages observed after this version is installed. Counts are recorded lower bounds, not total workload or a measure of quality. A first response and its message can produce two different evidence entries; the evidence trend is not a count of unique messages.

Older ticket-level message totals have no message timestamps and cannot be allocated to a date range. Missing evidence is shown as **No data**, not zero. Solo counts are **No data** because existing membership histories cannot establish that no other staff participated. Recorded staff IDs may include ticket closers whose staff status was not verified. Averages use only timed samples and show their sample sizes. Differences are shown only when both periods have recorded values. Future staff message events add only message ID, author ID and observation time to `staffMessageEvents` on the existing ticket record—never message content. This metadata accumulates with messages, so monitor `tickets.json` size and backups.

Under **Analytics → Weekly Reports**, an `admin` account can configure the destination, enablement, day, local time, optional IANA timezone override and included sections. An empty timezone uses the dashboard timezone. A `manager` or `admin` can send a manual report using the **saved** destination. Reports cover the seven complete local calendar days before the send date and compare against the preceding seven. The bot needs **View Channel**, **Send Messages** and **Embed Links** in the destination. Reports exclude private management notes. Statistics show up to eight staff with recorded evidence, sorted by ID, and explicitly identify incomplete data. Most-active rankings and staff-with-no-activity lists show **No data** because the bot cannot establish comparable complete event coverage or a complete current staff roster.

Automatic scheduling runs in the bot process. It reserves an attempt on disk before sending so restarts and repeated DST hours do not automatically duplicate a report. This is an **at-most-once** trade-off: if sending fails, or the process stops after reservation but before delivery, the attempt is not automatically retried; inspect the last-attempt status and send manually if appropriate. On a spring DST jump, a skipped scheduled local time runs at the next available time that day. A bot restarted later on the scheduled day catches up; a scheduled day missed entirely while offline is not backfilled. If an abrupt termination leaves `data/weekly-reports.json.scheduler.lock`, verify no scheduler is running before deleting it. Only one bot instance should use a data directory. Dates whose local midnight does not exist in a timezone are rejected rather than guessed.

Report configuration and automatic-attempt markers are stored per server in `data/weekly-reports.json`, with atomic writes and a backup. If the primary is corrupt or missing while a backup exists, operations fail closed; inspect and restore deliberately rather than silently reverting delivery markers. Configuration changes and manual sends are recorded in the existing activity log without note contents. No new dependency or Discord intent is required.
