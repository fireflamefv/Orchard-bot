# Tiger Market ticket bot

A self-hosted Discord ticket and application bot with private ticket channels, staff access, member controls, close confirmation, transcripts, and application reviews. Its analytics dashboard is protected by Discord OAuth and governed by a per-server Developer Role and Management Roles.

## Features

- Support, Report, Billing, Miscellaneous, and Bug Report ticket panels
- Reason blacklist for ticket openings: complete-phrase, case-insensitive matching on the ticket reason; members who match receive a DM and no ticket is opened
- Ticket blacklist role: members with the configured role cannot open tickets (DM: “You are blacklisted from opening a ticket.”)
- Application blacklist role: members with the configured role cannot start or submit applications (DM: “You are blacklisted from submitting an application.”)
- “Top ticket reasons” statistics on the ticket configuration page (reasons are recorded for new tickets; older tickets are reported as not recorded)
- Applications managed on the web: panel channel, review channels, accepted roles, an editable application panel embed (title, text, colour, banner, footer and dropdown options), panel posting, and a Submissions queue (pending/accepted/denied/cancelled) with answer review and Accept / Deny decisions (with an optional reason)
- Application forms with staff Accept / Deny review buttons
- One active ticket per member
- Private ticket channels visible only to the opener and designated staff
- Staff can add and remove ticket participants
- Ticket forms gather information before opening a ticket
- Close confirmation and optional transcript archive channel
- Slash commands registered automatically at startup
- Staff AFK: `/afk [reason]` marks a member away, prefixes their nickname with `AFK | `, clears on their next message, and lists active staff on the dashboard with a manual clear
- Global dashboard search (`Ctrl`/`Cmd` + `K`): tickets, staff, applications and dashboard pages, filtered server-side
- Staff activity timeline on every staff profile: ticket, AFK, application and management events with filters, date ranges and pagination
- File-backed persistence with no database service required

## Setup

1. Install **Node.js 20 or newer**.
2. Clone the repository, then run `npm install`.
3. Copy `.env.example` to `.env` and set `DISCORD_TOKEN`, `DISCORD_CLIENT_ID`, `DISCORD_CLIENT_SECRET` and `DASHBOARD_PUBLIC_URL` (see “Access modes” for the exact redirect URL to register).
4. In the Discord Developer Portal, create a bot, enable the **Message Content Intent**, and invite it with the `bot` and `applications.commands` scopes.
5. Give the bot a role above the roles it must manage, with **Manage Channels**, **View Channels**, **Send Messages**, **Read Message History**, **Manage Roles**, and **Manage Nicknames** permissions (nicknames are only needed for the `AFK | ` prefix; without it AFK still works and the bot explains that the nickname was not changed).
   The **Server Members** privileged intent is optional: it makes `/afk` cleanup happen the moment a member leaves. Without it, the record is pruned the next time someone opens **Staff Management → Staff AFK**.
6. Run `npm start`.
7. Sign in to the dashboard with Discord, run `/setupdevrole` in the server as the owner to designate the Developer Role, then configure the ticket system on **Ticket Settings** and the application review settings on **Applications** — both save to the same config the bot reads and apply immediately.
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
- `/afk [reason]` — mark yourself AFK (again to change the reason); you are marked back when you next send a message
- `/setupdevrole` — designate (or replace) the server's Developer Role; owner-only until one exists

## Hosting

The bot stores its configuration and ticket state in `data/tickets.json`. Use persistent disk storage if deploying to a host such as Railway, Render, or a VPS. Run one bot process per data directory; backups, locks and the dashboard's in-memory sessions assume a single writer.

## Project layout

- `src/` — the Discord bot. `index.js` wires the client and handles commands and interactions; `ticketPanels.js` owns panel configuration; `applications.js` runs application flows; `transcript.js` renders HTML transcripts and `transcriptArchive.js` stores them; `store.js` is the JSON ticket store; `blacklist.js`, `cooldowns.js`, `afk.js` and the role-management modules hold the remaining rules.
- `dashboard/server.js` — the Express app, started inside the bot process.
- `dashboard/routes/` — one router per feature area, mounted under `/api`.
- `dashboard/lib/` — shared server code: Discord OAuth, guild scoping, JSON stores, analytics, report scheduling.
- `dashboard/public/` — the dashboard itself: `index.html`, `css/style.css` and `js/` page modules. The page modules are classic scripts wrapped in an IIFE so their top-level names never collide; `js/app.js` holds the shared shell and helpers.
- `test/` — `node:test` suites, run in sequence by `npm test`.
- `scripts/` — operator tools: Developer Role recovery and a static dashboard preview.
- `data/` (or `$ORCHARD_DATA_DIR`) — runtime state; never committed.

Deployment and live-verification steps live in [REDEPLOYMENT.md](REDEPLOYMENT.md).

## Ticket analytics website

`npm start` also launches the analytics website for the ticket system — no database required. It binds to **127.0.0.1** by default and can be exposed publicly (`DASHBOARD_BIND`), but every page and API requires a Discord sign-in by a current member holding the Developer Role or a Management Role. If the port is already in use, the bot keeps running and the website is simply not served.

**Pages**: Home; Analytics, Staff Comparisons, Ticket Activity Heatmap and Weekly Reports; Tickets → Configuration, Ticket Panels, Ticket Management, Staff Tracker and Cooldowns; Staff Management → Staff Profiles; Applications → Configuration, Application Panels and Submissions; System → Autoresponder, Embed Builder, Categories, Activity Logs, Exports and Settings.

**What it shows**

- Dashboard: created/closed/open totals, today/week/month creation, average first response and closing time, creation vs closure graph, category distribution, recent ticket and staff activity.
- Ticket Statistics: totals, per-day/week/month creation, average duration and first response time, category breakdown, filters.
- Staff Statistics: per-member tickets handled/closed, messages in tickets, average response and closing time, last activity, leaderboards, per-staff drill-down.
- Ticket History: search by ticket number, owner name/ID; filter by category/status/staff/date; pagination; detail modal with event history; transcript download (when archived).
- Categories: real per-category totals/open/closed/average closing time/percent of total for the configured categories (Support, Report, Billing, Miscellaneous, Bug Report).
- Activity Logs: ticket opened/closed, close requests submitted/accepted/denied, staff added/removed, member added/removed, transcript generated/failed, panel created, ticket and application settings changes — with search and filters. (Historical “FAQ settings changed” entries remain visible.)
- Exports: ticket stats, staff stats, ticket history, activity logs and category stats as **CSV or JSON**, filtered by the selected date range. Downloads are real files.
- Settings: dark (default) or light theme, refresh interval, default date filter, IANA timezone — saved to `data/dashboard-settings.json` and restored on boot. Port info and bot connection status are shown on the same page.

**Sidebar**: the navigation is a slide-in drawer at every width. The ☰ button in the top bar toggles it, the ✕ at the top of the sidebar closes it, clicking anywhere outside the sidebar closes it (clicks inside, including navigation, do not), and <kbd>Esc</kbd> closes it. It is docked open on desktop and starts closed on screens 1024px and narrower, where it overlays the content with a dimmed backdrop and locks page scrolling while open. The slide uses a 300 ms eased transform and is disabled for `prefers-reduced-motion`. Focus moves back to the ☰ button when the drawer closes, and the hidden sidebar is marked `inert`/`aria-hidden` so it cannot be tabbed into.

**Date filters**: Today, Yesterday, Last 7/30/90 days, This year, All time, and Custom (max 5 years) — supported analytics pages and exports use this filter. Staff comparisons use their own dates and weekly reports use their configured seven-day reporting period.

**Access modes**

- **Discord OAuth protects every page and every API.** There is no shared token, no local account and no localhost exemption. The single opt-in exception is the operator **developer access code** (`DASHBOARD_DEV_ACCESS_CODE`, off by default) described below — it cannot change role configuration and every use is audited. A visitor signs in with Discord and must currently be a member of the server the bot is in and hold the configured **Developer Role** or one of its **Management Roles**. Membership and roles are re-checked against Discord on every request, so removing a role (or removing someone from the server) ends their access immediately.
- **Binding.** The site binds to `127.0.0.1` by default. Shared hosting that only exposes one port can set `DASHBOARD_BIND=0.0.0.0`; security does not depend on the bind address because the OAuth gate is always on. The allocated port is read from the host's `SERVER_PORT`; set `DASHBOARD_PORT` only to override it.
- **Fail closed.** If the OAuth environment is incomplete or the proxy setting is unsafe, the dashboard refuses to start and logs why. The bot keeps running. A misconfiguration can never expose an unauthenticated dashboard.
- **TLS.** The app does not terminate TLS itself. Terminate HTTPS at the hosting proxy and set `DASHBOARD_TRUST_PROXY=loopback` (or an explicit proxy IP list). Forwarded headers are ignored unless you name the proxy, so a direct visitor cannot spoof `X-Forwarded-Proto`.

**Configuration** (in `.env`)

- `DISCORD_TOKEN` — bot token (unchanged).
- `DISCORD_CLIENT_ID` — the Discord application ID (the same application as the bot).
- `DISCORD_CLIENT_SECRET` — the application's OAuth2 client secret. **Read-only from the environment; never printed or sent to the browser.** Missing ⇒ dashboard refuses to start.
- `DASHBOARD_PUBLIC_URL` — public base URL, e.g. `https://tigermarket.apps.bot-hosting.cloud`. The redirect URI is `DASHBOARD_PUBLIC_URL + /api/management-auth/callback`.
- `DISCORD_OAUTH_REDIRECT_URI` — alternative to `DASHBOARD_PUBLIC_URL`; must be the exact registered callback URL.
- `DASHBOARD_BIND` — bind address (default `127.0.0.1`, e.g. `0.0.0.0` on shared hosting).
- `DASHBOARD_TRUST_PROXY` — `false` (default), `loopback`, `private` (loopback + RFC1918/ULA, for TLS proxies on a container bridge network), `linklocal`, `uniquelocal`, or a comma-separated list of proxy IPs/CIDRs. `true` is refused because it would trust spoofable headers.
- `DASHBOARD_ASSUME_HTTPS` — `true` only when the host proxy cannot send `X-Forwarded-Proto` and the port is unreachable without it. Treats every request as HTTPS without trusting any header; the dashboard warns when combined with a public bind.
- `DASHBOARD_PORT` — website port (default `3000`, or the host-provided `SERVER_PORT`).
- `DASHBOARD_NO_OPEN` — `true` on a server to stop the browser opening automatically.
- `DASHBOARD_DEV_ACCESS_CODE` — optional emergency code for the sign-in page, minimum 32 characters. Unset means the page has no code path at all.
- `DASHBOARD_LOGIN_WEBHOOK_URL` — optional Discord webhook. When set, each successful sign-in posts one embed with the Discord display name and profile picture (author line and thumbnail), the `@username`, the authorizing role and the server name. Unset means no notifications. It is a credential: keep it in the host environment, never in the repository.
- `ORCHARD_DATA_DIR` — override the `data/` directory.

```dotenv
DISCORD_CLIENT_ID=123456789012345678
DISCORD_CLIENT_SECRET=...            # secret environment variable on the host
DASHBOARD_PUBLIC_URL=https://tigermarket.apps.bot-hosting.cloud
DASHBOARD_BIND=0.0.0.0
DASHBOARD_TRUST_PROXY=loopback
```

Register exactly this redirect URL in the Discord Developer Portal → OAuth2 → Redirects:
`https://tigermarket.apps.bot-hosting.cloud/api/management-auth/callback`

**Files**

- `data/tickets.json` — source of truth for tickets (as before; analytics fields are additive).
- `data/ticket-activity.json` — append-only, deduplicated ticket activity log.
- `data/dashboard-settings.json` — website preferences.
- `data/management-roles.json` — per-server Developer Role, Management Roles, revision and audit.
- `data/management-notes.json` — private staff notes, prior versions and audit.
- `data/transcripts/` — local copies of HTML transcripts for dashboard download.

The primary JSON stores use atomic temp-file replacement with `.bak` backups. Recovery differs by store: security-sensitive role, cooldown, note, report and embed stores fail closed rather than automatically restoring an older state; some legacy stores can quarantine corrupt files and restore a backup or use defaults. Ticket records survive channel deletion, analytics fields are backfilled idempotently on every boot, and deleting `data/tickets.json` does not lose activity history. Statistics are fresh-baseline: tickets opened before the analytics system was deployed contribute their raw totals, but average response/closing times are computed only from tickets with recorded analytics data (shown as `N/A · no samples`, never as 0).

**Testing**

```bash
npm test
```

Thirty-one suites run in sequence. All of them use a **mocked Discord client/API and a throwaway data directory**; none contacts Discord and none touches the live bot or `data/`:

| Suite | Covers |
| --- | --- |
| `test/integration.test.js` | Full HTTP walk-through of the real Express app: OAuth start/callback (mocked Discord), guild isolation, legacy-token and anonymous rejection, dashboard/statistics/staff/history/categories/activity/exports/CSV+JSON, settings, restart persistence, EADDRINUSE, path traversal |
| `test/discord-oauth.test.js` | PKCE/state, state replay, cookie-less callback probe, session expiry, revoked roles, role changes mid-session |
| `test/discord-management.test.js` | Management-level resolution, guild pinning, fail-closed member lookups |
| `test/login-webhook.test.js` | Sign-in notification embed: username/display name/avatar, access-code logins, no secrets, webhook failure never blocks sign-in |
| `test/proxy-trust.test.js` | Proxy trust parsing (`loopback`/`private`/CIDR), refusal of spoofed `X-Forwarded-Proto`, forwarded-header trust and explicit assume-HTTPS |
| `test/break-glass.test.js` | Developer access code: off by default, constant-time compare, throttling, audit trail, guild pinning, no role-config writes, never echoed |
| `test/guild-scope.test.js` | Strict server scoping for ids, exports, transcripts, notes and mutations |
| `test/management-roles.test.js`, `-api`, `-concurrency` | Developer-only writes, revision conflicts (`409`), preserved multi-select, stale-tab overwrite refusal |
| `test/setup-dev-role-hardening.test.js` | Owner bootstrap, forged `/setupdevrole` interactions, cross-guild reuse, stale revisions, deleted roles |
| `test/interaction-authorization.test.js` | Application review buttons: staff flow preserved, Management Role authorization, revocation between render and click, cross-guild button reuse |
| `test/application-decisions.test.js` | Accept / Deny from the dashboard: role grant, stored reviewer and reason, edited review message, applicant DM, 409 on a second decision, cross-guild and missing-role refusals |
| `test/submission-decision-ui.test.js` | Submissions drawer in a DOM (jsdom): the decision panel, the request it sends, the refreshed state and the read-only state after a decision |
| `test/scoped-settings.test.js`, `test/staged-*.test.js` | Scoped settings stores and staged dashboard routes |
| `test/cooldown-bot.test.js` | Ticket selection, modals, bypass, clear, one-open-ticket rule, cooldowns, autoresponder (mocked Discord) |
| `test/sidebar.test.js` | Sidebar drawer in a DOM (jsdom): X button, hamburger, outside click, inside click, Escape, backdrop, scroll lock, desktop/mobile switching |
| `test/autoresponder-ui.test.js` | Autoresponder editor in a DOM (jsdom): modal flow, counters, scopes, embed/component/reaction builders, saving, stale-revision conflict |
| `test/recovery.test.js` | Host-console recovery: Discord verification, managed/unknown role refusal, audit attribution, no bypass |
| `test/afk.test.js` | AFK state machine (mocked Discord): prefix once, 32-character limit, reason updates, no double prefix, grace period, own-message return, mention notices, leave cleanup, manual clear, restart persistence |
| `test/staff-features-api.test.js` | Real routers over a mocked Discord client: AFK list/own status/manual clear/pruning/scoping, global search groups and filters, staff timeline categories, ranges and pagination |
| `test/staff-features-ui.test.js` | Search overlay and Staff AFK page in a DOM (jsdom): shortcut, debounce, grouped results, arrow keys/Enter, Escape/backdrop, clear, manual clear |
| `test/application-panel-editor.test.js` | Application panel embed: unchanged defaults, saved overrides, Discord limits, validation errors, persistence in the guild config and the posted message being edited in place |
| `test/application-panel-editor-ui.test.js` | Application panel editor in a DOM (jsdom): form loading, live preview, save payload, revert, reset to defaults, validation block and the posting guard |
| `test/panel-footer-icon.test.js` | Footer icon on both panels: validation (http(s), length, needs footer text), embed payload, panels saved before the field existed, and the ticket editor's field + preview in a DOM |

**Not covered by the suite:** anything that needs a real Discord connection — the actual OAuth round-trip with Discord, live role/membership changes, `/setupdevrole` in a real server, real ticket creation and real button interactions. Run the live checklist in [REDEPLOYMENT.md](REDEPLOYMENT.md) after deploying.

**Honesty notes**

- Bot messages never count as staff responses; first response time is measured from ticket creation to the first recorded staff message by someone other than the ticket owner (staff = Manage Channels permission or configured staff/high-staff roles).
- Averages without recorded samples display `N/A`, not zero. This bot does not delete tickets when their channels are deleted (it has no delete flow), so "deleted tickets" is reported as `N/A — not tracked` rather than a fabricated number.
- Live-Discord verification (Message Content Intent, panel flows) still requires running the bot in your server.

### Discord sign-in, the Developer Role and Management Roles

The dashboard has exactly one authorization system: Discord OAuth. There is no shared dashboard token, no locally provisioned account and no localhost bypass.

**How sign-in works**

1. `GET /api/management-auth/start?guildId=<id>` creates a single-use `state` value, stores a PKCE verifier server-side and redirects to Discord with `scope=identify`.
2. `GET /api/management-auth/callback` checks the state cookie, exchanges the code with `DISCORD_CLIENT_SECRET`, resolves the user and verifies — against Discord — that the user is a current member of that server and currently holds the Developer Role or a Management Role.
3. A random session token is stored in memory and sent as an HttpOnly, SameSite=Lax cookie. Every later request re-checks membership and roles before serving anything, so a revoked role ends the session. A restart signs everyone out. (The only exception is a session opened with the optional developer access code, documented below.)

A guild with no Developer Role grants nobody dashboard access. That is deliberate: the guild **owner** bootstraps it once in Discord.

**`/setupdevrole`**

- Run it in the server. If no Developer Role is configured, only the **Discord server owner** may use it. Afterwards only a **current Developer Role holder** may replace it.
- Choose the role from the role selector, then confirm. Permissions and the role's existence are re-checked at confirmation; a stale setup is rejected rather than overwriting a newer change.
- Configuration is stored per guild in `data/management-roles.json` with atomic writes, `0600` permissions and an audit trail of who changed what.

**Sign-in page**

`/login` is a single Discord sign-in card: one **Sign in with Discord** button, an optional server field for multi-server hosts, and an info button that opens sign-in help. The help panel shows live diagnostics from `GET /api/management-auth/health` (HTTPS detected, whether a developer access code is configured, server count) — no secrets and no guild IDs — and a failed sign-in redirect names the cause (`reason=https|guild|state|access|throttle|discord`). The help panel explains the role requirement and, when the host set `DASHBOARD_DEV_ACCESS_CODE`, offers a **developer access code** field.

**Developer access code (optional break-glass)**

This is the one deliberate exception to role-only sign-in, and it is off unless the operator sets it:

- Grants a full management session for the server the bot is in, **without** a Discord role check — for when Discord sign-in itself is broken.
- **Cannot** change the Developer Role or Management Roles. That stays with a Discord Developer Role session or the host-console recovery command.
- Still guild-scoped, still same-origin and CSRF-checked, throttled to 5 attempts per 10 minutes per IP, and every successful use is written to the activity log as **Developer access code sign-in**.
- Compared in constant time; never echoed, logged or stored. The dashboard refuses to start if the value is shorter than 32 characters.

Generate one with `openssl rand -hex 24`, add it to the host environment, restart, then remove it (and restart again) once Discord sign-in works. Rotating it does not revoke existing sessions — restart to clear them.

**Single-server UI**

The dashboard is built for one Discord server: there is no server picker, no "Server ID" field and no "Load server" button anywhere. Sign-in resolves the server from the bot's guild, and every page loads that server automatically.

**Sign-in notifications (optional)**

Set `DASHBOARD_LOGIN_WEBHOOK_URL` to a Discord webhook to get one embed per successful sign-in: the display name and profile picture in the author line, the same picture as the thumbnail, an `@username` field, a display-name field when the two differ, whether it was a Developer Role / Management Role / access-code sign-in, and the server name. Access-code sign-ins show none of the account fields, because there is no Discord account behind them. Mentions are disabled in the payload. Delivery is best-effort — a failing or slow webhook never blocks or fails sign-in, and nothing secret (client secret, session cookies, access code) is ever sent. Treat the webhook URL as a credential: anyone holding it can post to that channel.

**Management Roles (Settings page)**

Only the Developer Role holder can change Management Roles. Holders of any selected Management Role have **full management access** to the dashboard and to bot management actions, but cannot change role configuration. The multi-select keeps unsaved selections while the page refreshes and saves against a revision number, so a stale tab cannot overwrite a newer change (the server answers `409` and the tab keeps the user's selection).

**Recovering a deleted or unheld Developer Role**

If the role is deleted in Discord, or nobody who holds it can sign in, use the trusted host console. The command reads `DISCORD_TOKEN` from the environment, verifies the replacement role against Discord and never prints the token:

```sh
node scripts/recover-developer-role.js --status                    # inspect a server (optional SERVER_ID)
node scripts/recover-developer-role.js <SERVER_ID> <ROLE_ID> --confirm
```

Without `--confirm` nothing changes. Managed (integration) roles are refused, and the change is audited as `host-console:<user>`. It also works on a server where no Developer Role was ever configured (the record starts at revision 1), which covers the case where the server owner is unavailable. Run it from the repo root (or set `ORCHARD_DATA_DIR`) so it reads and writes the bot's real data directory; `--status` with no server ID prints the directory it will use. It is a shell command on the bot host — the bot's log console is not a shell. This is an operator recovery path, not an owner or staff bypass: afterwards the dashboard still requires a live Developer/Management role holder.

**Host settings**

- Terminate TLS at the hosting proxy; the app only speaks HTTP.
- Set `DASHBOARD_TRUST_PROXY=loopback` when the proxy process is on the same host, `private` when it reaches the app over a container/private bridge (the usual shared-hosting case), or list its IPs/CIDRs. Do **not** set `true`. `GET /api/management-auth/health` reports `peer`, `clientIp`, `forwardedProto` and `trustProxy` so you can pick the right value.
- Keep the backend port reachable only from that proxy (firewall/security group) so nobody can bypass TLS or forge forwarded headers.
- The proxy must preserve `Host` and set `X-Forwarded-Proto: https`. The app validates the browser `Origin` on state-changing requests.

### Ticket cooldowns

Sign in with Discord (Developer Role or a Management Role), then open **Tickets → Cooldowns**. Enable the feature, set the global duration in seconds, optionally set a separate duration for each configured ticket type, and choose bypass roles using the available role checkboxes or comma-separated Discord role IDs. Save the settings. A duration of zero disables that rule; the maximum is 365 days. The dashboard is always scoped to the server you signed in to; there is nothing else to select.

The global rule uses the member's latest recorded ticket opening of any type; each type-specific rule uses the latest recorded opening of that type. When both apply, the longer remaining wait wins. Enabling or changing a duration also applies it to previously recorded tickets, and ticket records without a usable opening timestamp cannot be counted. A configured bypass role bypasses cooldowns, but not the existing one-open-ticket restriction or ticket blacklist. Checks occur at panel selection and again under the existing creation lock at form submission. The member sees an ephemeral message with the remaining time. The dashboard's active list is based on ticket timestamps and does not look up each member's current roles, so a member who currently has a bypass role may still appear in that list.

Use **Clear** next to a member or enter a Discord user ID to clear all of that member's current cooldowns for the selected server. Clearing does not close an open ticket, and a later ticket starts a new cooldown. Changes and clears are recorded in the activity log with the management account identity. Cooldown settings and clear markers are stored per server in `data/ticket-cooldowns.json` with atomic writes and a backup; opening timestamps remain in `tickets.json`. Both files are needed for recovery. If the cooldown file is corrupt or missing while a backup exists, cooldown operations fail closed rather than silently resetting settings. An operator should inspect and restore the correct data deliberately; an older backup may undo recent changes or clears. No new dependency or Discord intent is required.

### Application panels

**Applications → Application Panels** edits the picker embed members see before they start an application: title, description (Discord markdown), accent colour, banner image URL, footer text and an optional footer icon URL, plus the label, description and emoji of each application in the dropdown. The page shows a live Discord-style preview, a character counter for the description, **Revert** (back to the last saved version) and **Reset to defaults**.

**Save & update Discord** writes the edit to the guild config (`data/tickets.json`, key `applicationPanel`) and rewrites the panel message that is already posted in the panel channel — nothing is reposted. If that message was deleted, the channel is missing, or the bot is offline, the save still succeeds and the page says exactly what happened; post a fresh panel when you are ready. Posting stays manual (**Post application panel** or `/application panel`), so pressing it twice leaves two panels.

Untouched fields keep their defaults: a server that never opens the editor renders exactly the panel it had before. The Support Staff and Media panel text on **Applications → Configuration** builds the default description; once you save a description here, that text no longer changes the panel — **Reset to defaults** rebuilds it from the current configuration. The editor changes only what the menu shows; application names inside the DM flow, the questions and the review messages are unaffected.

`GET`/`PUT /api/applications/panel` require the usual management session and are scoped to the signed-in server. Values are validated server-side (title 256, description 4,096, footer 2,048, banner and footer icon http(s) URLs of at most 512 characters, option label and description 100, emoji 64). Saving is recorded in the activity log as an application settings change.

The **footer icon** is the small round image Discord draws beside the footer text (`footer.iconURL` in the embed), separate from the banner. It is optional and needs footer text to show — the panel refuses an icon without text rather than silently dropping it. **Ticket Panels** has the same field next to its footer text, with the same rules.

### Staff profiles and private management notes

Sign in with Discord, then open **Staff Management → Staff Profiles**, or click a staff member's name in the Staff Tracker or Analytics team table. These profiles and their notes require an authorized Discord session for that server: the Developer Role or a Management Role. Access is limited to the server you signed in to. Note edits are attributed to your Discord username.

The profile is scoped to one server and presents overview, ticket statistics, performance history and management notes. Participation and solo counts use recorded staff IDs and staff-message authors; handled means recorded participation, first response or closure, while closed means the recorded closer. The current tracking system can add a ticket closer to staff IDs even if their staff status was not recorded, so historical counts may include such closers. Older tickets may also lack staff tracking. Counts describe recorded evidence and are not a measure of staff quality. Ticket messages are aggregate counts, not timestamped message histories. The average handling time is the opening-to-close duration of tickets closed by that person, not time the person personally worked. The earliest and latest dates are individually attributable recorded timestamps, not necessarily the actual first or last time the person participated. Current roles and identity come from Discord when available; unavailable values show **No data**. History groups tickets by their creation month in the dashboard timezone and reflects their currently recorded outcomes, not activity dates.

Managers can create, edit and delete notes, select an optional category, and inspect earlier versions of an edited note. Each action and the authenticated Discord identity, target and time are committed atomically with the note data to a private management activity log shown on the profile. The log never includes note text. Standard staff reports and CSV/JSON exports do not include the notes or their private activity log. Limits are 2,000 characters per note, 40 per category, 200 current notes per person, and 100 prior versions per note.

Notes and their private audit trail are stored by server in `data/management-notes.json` with a separate `.bak` and restrictive file permissions where supported. Protect the data directory and backups from untrusted host users. Deleting a note removes it and its versions from the live store but an older filesystem backup may still contain them; handle backup retention and any secure deletion separately. Corrupt or missing note storage with an existing backup fails closed; an operator must inspect backups and restore deliberately, since an old backup could resurrect deleted content. No new dependency or Discord intent is required.

### Staff AFK

Staff mark themselves away with `/afk` and an optional reason (up to 200 characters). There are only two states: AFK or not AFK. While away, the bot prefixes their server nickname with `AFK | ` (once — running `/afk` again only updates the reason), keeping the result inside Discord's 32-character nickname limit, and reminds them of the prefix if they have no custom nickname. If the bot is missing **Manage Nicknames** or sits below the member's highest role, AFK is still recorded and the confirmation says the nickname could not be changed.

AFK ends when the member sends their next message in the server (bots and webhooks are ignored, and there is a five-second grace period so `/afk` itself cannot immediately undo the state). The original nickname is restored only if nobody else changed it in the meantime, and the return is recorded. Mentioning an AFK member adds one line per mention — `@name is currently AFK. Reason: …` — with no pings, no loop for the AFK member's own messages and a per-member, per-channel one-minute cooldown.

**Staff Management → Staff AFK** lists the active staff member, their status, reason, the time since they went AFK and how long ago that was, and offers **Clear** (restores the nickname and records a manual clear attributed to your account). It also shows the recent history for the server and your own status, so a manager who is AFK sees it immediately. Everything is scoped to the server you signed in to, and only a Developer Role or Management Role can open the page or call the API.

Records are stored per server in `data/afk.json` (or `ORCHARD_DATA_DIR`) with the reason, the AFK timestamp, the original nickname and the applied nickname, so a restart — or a reason update — never loses the original name or creates a duplicate record. `GET /api/afk` and `POST /api/afk/:userId/clear` are the only endpoints; both require a dashboard session. Live departures are cleaned up when the optional **Server Members** intent is enabled; otherwise the next dashboard view prunes members who are no longer in the server.

### Global dashboard search

Press `Ctrl` + `K` (`Cmd` + `K` on macOS) or use the search icon in the header. Results are grouped into **Tickets** (number, channel, opener, type, panel, status, staff), **Staff** (username, Discord ID, AFK state), **Applications** (applicant, type, status, ID) and **Dashboard pages** (pages and tools such as Staff AFK or Autoresponder). Each row shows a title, a description, a status chip and its category.

Typing is debounced (180 ms), the previous request is aborted, and results render as soon as they arrive; empty queries, no results, failures and the loading state each have their own message. `↑`/`↓` move, `Enter` opens, `Esc`, the backdrop and the clear button close or reset the overlay. Choosing a ticket opens the ticket drawer on the Tickets → Ticket Management page, a staff member opens their profile, an application opens its submission and a page navigates to it.

Search runs entirely on the server through `GET /api/search?q=` (query capped at 80 characters, six results per group). The index is built from the signed-in server's tickets, applications, staff participants and AFK records after the normal management-session check, so nothing outside that server is ever sent to the browser, and the response never includes note text or other private data.

### Staff activity timeline

Every staff profile carries a vertical timeline under **Staff Management → Staff Profiles**. It records only actions that actually happened in the server: ticket claim, unclaim, assignment, opening, participation, closure, reopening, internal notes, priority and tag changes; going AFK, updating the reason, returning, manual clears and nickname failures; application reviews, accepts and denies; and management profile and note actions. Each entry shows an icon for its type, a description, the time in the dashboard timezone, and a link to the related ticket or application (tickets open the ticket drawer, applications open the submission).

Filters cover **All / Tickets / AFK / Applications / Management** and **Today / 7 days / 30 days / All time**, and 25 entries load at a time with **Load more**. Counts come from the same stores the rest of the dashboard uses — `data/ticket-activity.json` plus the AFK history in `data/afk.json` — so the timeline cannot invent events and is scoped to the signed-in server. The endpoint is `GET /api/staff-profiles/:staffId/timeline` and requires the same management session as the profile itself. Events recorded before this feature existed simply are not there.

### Autoresponder

Sign in with Discord (Developer Role or a Management Role), then open **System → Autoresponder**. The page is laid out like Dyno's module editor: a header with the response count and an enable switch, **Add Response**, a card per response, and a full-screen editor. The editor has a trigger with a live character count, four response-type buttons (Message, Embed, Components V2, Reaction), the response builder for the selected type, Allowed/Ignored Channels and Allowed/Ignored Roles pickers, a wildcard toggle, the variable reference and an **Advanced** section for the cooldown. Nothing is live until **Save changes**; the revision check rejects stale edits from another session, and saves are attributed in the management-only audit.

The module-wide excluded channels live under **Module settings and audit**. Excluding a parent channel also excludes its threads. Per-response scope: **Allowed Channels** (nothing selected means everywhere), **Ignored Channels**, **Allowed Roles** (any of) and **Ignored Roles**. Rules with role restrictions are skipped when the member's roles are unavailable.

Rules are ordered. The first enabled rule whose trigger and restrictions match is selected; later rules do not fire if the selected rule is cooling down or the bot cannot send. Matching is case-insensitive: without wildcard the trimmed message must equal the trigger, while wildcard matches it anywhere. `{*}` matches any non-empty message; put it last if it is a fallback. Unlike Dyno's documented ignored-rule edge case, a rule excluded by channel or role is skipped so a later eligible rule may match. Bots, webhooks, DMs and empty messages are ignored.

Responses support plain text (2,000 characters), full embeds, up to three emoji reactions (with an emoji picker), and **Components V2** messages built from text displays, sections, media galleries, separators, link buttons and containers. The component builder shows the Discord counters (40 components / 4,000 characters / 20 gallery images) and a live preview; containers may hold text, separators, galleries and link buttons, but cannot be nested. Embeds can be written in the editor (colour picker, title and title URL, description, collapsible author, image/thumbnail, footer, up to 25 fields) with a live preview, or copied as a snapshot from a saved Embed Builder template — later template changes do not update an existing rule automatically. The dashboard keeps at most 10 responses (Dyno's editor limit); the storage layer still accepts up to 100 for existing data. Emoji availability and Discord delivery are checked by Discord; reaction failures can occur after earlier reactions have already been added.

Text and embed text support `{user}`, `{username}`, `{server}`, `{channel}`, `{avatar}`, `{everyone}`, `{here}`, plus `{@username}`, `{&role}`, `{#channel}`. Named lookups use the bot's current guild cache and unresolved names remain unchanged. These placeholders produce text/links but **never ping**: all responses disable allowed mentions, including everyone, roles and users. Placeholders are not expanded inside embed URL fields. Responses are validated when saved and again after variable expansion; an oversized expanded response is not sent.

The per-rule, per-user cooldown is 0–86,400 seconds; even zero has a one-second minimum to suppress concurrent duplicates. Cooldowns are held in process memory and reset on restart; they are not a distributed rate limit. Rules are capped at 100 per server. The bot needs the **Message Content Intent** enabled, **View Channel** and **Send Messages** (or **Send Messages in Threads**) for text/components, **Embed Links** for embeds, and **Add Reactions** plus **Read Message History** for reactions. Only channels the bot can access are observed. Missing permissions prevent a send; Discord delivery failures are logged without message contents.

Settings and audit are saved per server in `data/autoresponder.json` (or `ORCHARD_DATA_DIR`), with restrictive permissions and an atomic backup. Triggering message contents are not saved. Missing/invalid primary storage with a backup fails closed and needs deliberate operator recovery. This is a single-process deployment; permissions and management accounts follow the existing dashboard security model. No live Discord delivery was verified by the test suite.

### Discord embed builder

Sign in with Discord, then open **System → Embed Builder**. Compose an embed and use the live preview. The editor supports title and title link, description, hex color, author name/link/icon, footer text/icon, image, thumbnail, and up to 25 inline or full-width fields with up/down reordering. Preview is approximate: Discord renders Markdown and images itself. Image URLs are loaded by the browser for the preview; use trusted URLs.

Save a named template, load or update it, or delete it; templates are isolated by server. Enter a text or announcement channel ID (or select a channel) and confirm to send. The server validates Discord field and aggregate text limits, URL schemes and colors, requires an authorized Discord session, checks the bot's **View Channel**, **Send Messages** and **Embed Links** permissions, and disables mentions. Dashboard authorization and the bot's own channel permissions are separate.

Templates and the management-only action audit are stored atomically in `data/embed-templates.json` with a restricted `.bak` (or under `ORCHARD_DATA_DIR`). They contain template content, so protect backups. Audit records attribute template changes and send attempts to the authenticated account without storing embed contents. A send is marked pending before contacting Discord, then sent or unconfirmed; pending/unconfirmed can mean the message was delivered despite an error or crash. **Check the channel before retrying** to avoid duplicates. Missing or invalid storage with a backup fails closed and needs operator recovery; do not silently restore an older backup. This storage shares the existing single-process write-queue deployment assumption.

### Ticket activity heatmap

Sign in with Discord, then open **Analytics → Ticket Activity Heatmap**. Choose a dashboard date range and the daily, weekly or monthly view; select a cell to list its recorded ticket opening and closure events. A single ticket can contribute both an opening and a closure. The legend represents the sum of recorded events, not unique tickets, and weekly/monthly periods at the edges may be partial. Select the server ID when the bot is in multiple servers. The dashboard's configured timezone determines calendar dates, including daylight-saving changes. Custom ranges and all-time are limited to five years; choose a shorter custom range if all-time exceeds that limit.

The heatmap reads existing ticket records and creates no additional storage. Counts are **recorded timestamps only**, not guaranteed complete historical totals. Missing/invalid creation and closure timestamps are reported in the coverage line. Reopening a ticket removes its stored `closedAt`, so earlier closure events can be missing; the map does not reconstruct them. A zero means no matching recorded events, not proof that nothing happened. A server with no usable timestamps displays No data. Only management accounts can use these server-scoped endpoints.

### Staff comparisons and weekly reports

Sign in with Discord. Under **Analytics → Staff Comparisons**, select 2–10 staff members and an inclusive date range (up to 366 local calendar days). The comparison table, equal-length previous-period changes, weekly trend chart and accompanying table use the dashboard timezone. Click a name to open that server's staff profile. Values are based only on individually attributable timestamped evidence: staff additions, first responses, closes and staff messages observed after this version is installed. Counts are recorded lower bounds, not total workload or a measure of quality. A first response and its message can produce two different evidence entries; the evidence trend is not a count of unique messages.

Older ticket-level message totals have no message timestamps and cannot be allocated to a date range. Missing evidence is shown as **No data**, not zero. Solo counts are **No data** because existing membership histories cannot establish that no other staff participated. Recorded staff IDs may include ticket closers whose staff status was not verified. Averages use only timed samples and show their sample sizes. Differences are shown only when both periods have recorded values. Future staff message events add only message ID, author ID and observation time to `staffMessageEvents` on the existing ticket record—never message content. This metadata accumulates with messages, so monitor `tickets.json` size and backups.

Under **Analytics → Weekly Reports**, any authorized manager (Developer Role or a Management Role) can configure the destination, enablement, day, local time, optional IANA timezone override and included sections. An empty timezone uses the dashboard timezone. Any authorized manager can send a manual report using the **saved** destination. Reports cover the seven complete local calendar days before the send date and compare against the preceding seven. The bot needs **View Channel**, **Send Messages** and **Embed Links** in the destination. Reports exclude private management notes. Statistics show up to eight staff with recorded evidence, sorted by ID, and explicitly identify incomplete data. Most-active rankings and staff-with-no-activity lists show **No data** because the bot cannot establish comparable complete event coverage or a complete current staff roster.

Automatic scheduling runs in the bot process. It reserves an attempt on disk before sending so restarts and repeated DST hours do not automatically duplicate a report. This is an **at-most-once** trade-off: if sending fails, or the process stops after reservation but before delivery, the attempt is not automatically retried; inspect the last-attempt status and send manually if appropriate. On a spring DST jump, a skipped scheduled local time runs at the next available time that day. A bot restarted later on the scheduled day catches up; a scheduled day missed entirely while offline is not backfilled. If an abrupt termination leaves `data/weekly-reports.json.scheduler.lock`, verify no scheduler is running before deleting it. Only one bot instance should use a data directory. Dates whose local midnight does not exist in a timezone are rejected rather than guessed.

Report configuration and automatic-attempt markers are stored per server in `data/weekly-reports.json`, with atomic writes and a backup. If the primary is corrupt or missing while a backup exists, operations fail closed; inspect and restore deliberately rather than silently reverting delivery markers. Configuration changes and manual sends are recorded in the existing activity log without note contents. No new dependency or Discord intent is required.
