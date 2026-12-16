# Redeployment and live verification

Deployment target: `https://tigermarket.apps.bot-hosting.cloud/`
Registered OAuth redirect: `https://tigermarket.apps.bot-hosting.cloud/api/management-auth/callback`
Branch: `arena/3c43c416-orchard-bot` (based on `feat/ticket-analytics` @ `9a9c038`)

Nothing here has been executed against the live host from this workspace. The steps below are the sequence the operator must run; section 4 is the pass/fail checklist.

---

## 1. Before you restart

1. **Back up the data directory** (the `data/` folder, or `ORCHARD_DATA_DIR` if set) — copy it somewhere outside the host, including `.bak` files.
2. Note the current commit so you can roll back:
   ```sh
   git rev-parse HEAD
   ```
3. Leave `data/management-accounts.json` on disk if it exists. It is no longer read; deleting it is optional and only after a verified deployment. It is not a fallback login path anymore.

## 2. Deploy

1. On the host (or via the panel's git deploy), check out the branch and pull:
   ```sh
   git fetch origin
   git checkout arena/3c43c416-orchard-bot
   git pull --ff-only
   npm ci --omit=dev        # or `npm ci` if the host rebuilds dev deps
   ```
   No new npm dependency was added; this is only to keep `node_modules` in sync.
2. Set these environment variables **in the host panel's environment/secret settings** (not in a committed file):

   | Variable | Value |
   | --- | --- |
   | `DISCORD_TOKEN` | unchanged |
   | `DISCORD_CLIENT_ID` | the bot application ID (`DISCORD_APPLICATION_ID` is accepted too) |
   | `DISCORD_CLIENT_SECRET` | the OAuth2 client secret — **already stored as a host secret; do not paste it into chat, logs or files** |
   | `DASHBOARD_PUBLIC_URL` | `https://tigermarket.apps.bot-hosting.cloud` |
   | `DASHBOARD_BIND` | `0.0.0.0` (the host exposes a single port) |
   | `DASHBOARD_TRUST_PROXY` | `private` for a container/bridge proxy (covers loopback + RFC1918), `loopback` only if the proxy is the same process host, or the proxy's IP/CIDR list; `false` if reached directly over HTTPS |
   | `DASHBOARD_ASSUME_HTTPS` | *optional last resort* — `true` only if the proxy cannot send `X-Forwarded-Proto` and the port is firewalled from everything else |
   | `DASHBOARD_NO_OPEN` | `true` |
   | `DASHBOARD_DEV_ACCESS_CODE` | *optional* — only if you want the browser break-glass code. 32+ characters, e.g. `openssl rand -hex 24`. Leave unset for role-only sign-in. |
   | `DASHBOARD_LOGIN_WEBHOOK_URL` | *optional* — Discord webhook that receives one embed per sign-in (username, display name, avatar, role, server). Invalid URLs are ignored with a startup warning. |

   Remove any leftover `DASHBOARD_ACCESS_TOKEN` and `MANAGEMENT_TRUST_LOOPBACK_PROXY` — they are ignored now, and leaving them is confusing.

3. Restart the server/process from the panel.
4. Watch the startup log. Expected: the bot logs in and the dashboard reports its port. **Failure mode to expect if something is wrong:** `[dashboard] ... DISCORD_CLIENT_SECRET is not set` (or a similar configuration message) and no dashboard. That is the intended fail-closed behaviour — fix the environment, do not work around it. The bot itself keeps running.
5. In the Discord Developer Portal → your application → **OAuth2**, confirm the redirect URL is exactly
   `https://tigermarket.apps.bot-hosting.cloud/api/management-auth/callback`
   (same application as the bot, client secret copied from this page).

## 3. First sign-in (bootstrap)

1. Open `https://tigermarket.apps.bot-hosting.cloud/`. You should be redirected to `/login` and see the orange sign-in card.
2. Click **Sign in with Discord** and approve. You land back on the dashboard.
3. If you are the **server owner** and no Developer Role exists yet, run `/setupdevrole` in Discord, pick the role, and confirm. Then reload the dashboard. (Not the owner and no Developer Role yet? The owner must run it, or the host operator runs the recovery command in section 4.1.)
4. Anyone without the Developer Role or a Management Role is sent back to `/login` with a refusal notice (HTTP `403` for API clients) — test this with a second account or by removing your own Developer Role temporarily.

### 3.1 The page you see tells you which build is running

The old build shows **"This dashboard is protected by an access token"** with an `ACCESS TOKEN` field, or a **"Management sign-in"** username/password card. Those screens do not exist in this branch. If you still see them after restarting, the host is running old code (check the deployed commit and that the process actually restarted). The new build shows **"Tiger Market Dashboard — This dashboard is protected by Discord sign-in."** with a **Sign in with Discord** button and an info button for sign-in help.

If you set `DASHBOARD_DEV_ACCESS_CODE`: open the info button on `/login`, enter the code, and you are in. It cannot change role settings. Remove the variable and restart once normal Discord sign-in works.

### 3.2 Sign-in does nothing, or the access code is refused

Open this in the browser (no sign-in needed, it contains no secrets):

```
https://tigermarket.apps.bot-hosting.cloud/api/management-auth/health
```

| Field | Meaning | Fix |
| --- | --- | --- |
| `httpsDetected: false` | The app sees plain HTTP, so it refuses to start sign-in. | Read `peer` + `forwardedProto` from the same endpoint. If the header is `https` but the peer is not trusted, set `DASHBOARD_TRUST_PROXY=private` (or the peer's CIDR). If the header is `null`, the proxy is not sending it — fix the proxy, or use `DASHBOARD_ASSUME_HTTPS=true` with the port firewalled. |
| `breakGlassConfigured: false` | `DASHBOARD_DEV_ACCESS_CODE` is not in the running process. | Add it to the host environment and restart. Values in surrounding quotes are accepted. |
| `guilds: 0` | The bot has not finished connecting. | Wait for the bot to log in, then retry. |
| `expectedOrigin` / `redirectUri` | What the app expects. | The registered Discord redirect must match `redirectUri` exactly. |

After a failed browser sign-in the URL also names the cause: `reason=https`, `guild`, `state`, `access`, `throttle`, `discord`. The login page prints that explanation, and the info panel shows the live `HTTPS detected` / `code configured` status.

## 4. Live verification checklist (mocked tests do not cover these)

Mark each as you go. Use two Discord accounts: **A** = owner/developer, **B** = ordinary member with no management role.

| # | Check | Expected |
| --- | --- | --- |
| 1 | `curl -i https://tigermarket.apps.bot-hosting.cloud/api/status` with no cookie | `401`, JSON, no data |
| 2 | Open `/` logged out | redirected to `/login` |
| 3 | Sign in as A | dashboard loads over HTTPS; session cookie is `HttpOnly`, `Secure`, `SameSite=Lax` |
| 4 | Sign in as B (no roles) | sent back to `/login` with the refusal notice; API returns `403`; no dashboard data |
| 5 | Run `/setupdevrole` as A while a Developer Role exists | allowed (replacement) — pick the same role to leave state unchanged |
| 6 | Run `/setupdevrole` as B | refused |
| 7 | Remove A's Developer Role in Discord, reload dashboard | access ends within one request (no cached roles) |
| 8 | Restore A's role, then add a Management Role in **Settings** and give it to B | B now has full management access after re-signing in |
| 9 | As B (Management Role only), open **Settings** | role selectors are read-only/refused (`403` on save) |
| 10 | As A, save Management Roles in two tabs (older tab saves last) | older tab gets a conflict (`409`) and does not overwrite the newer selection |
| 11 | Open a dashboard link with `?guildId=<another server the bot is in>` | `400` "not authorized for this session" |
| 12 | Export staff/ticket CSV and JSON | downloads work; private notes are absent |
| 13 | Open a staff profile, add a private note | note is attributed to your Discord username; not visible in exports or Discord reports |
| 14 | Normal ticket flow: open, staff reply, close (as an ordinary member) | unchanged — one active ticket, cooldowns enforced, transcript produced |
| 15 | Application review: staff with only the configured staff role clicks Accept/Deny | still works (traditional flow preserved) |
| 16 | Application review as a Management Role holder without the staff role | works |
| 17 | Remove B's Management Role mid-session, click a review button | refused |
| 18 | Responsive pass: dashboard, Settings, Staff Profiles, Heatmap, and the `/login` card at ~390 px and ~1440 px | orange theme intact, no horizontal scroll, nav usable |
| 18b | If a developer access code is configured: use it from `/login`, then try to save Management Roles | signed in as "Developer access code"; role save refused; an activity-log entry "Developer access code sign-in" appears |
| 19 | Host-console recovery (optional, on a staging server): delete a throwaway Developer Role, then `node scripts/recover-developer-role.js --status`, then `node scripts/recover-developer-role.js <SERVER_ID> <ROLE_ID> --confirm` | status prints the current config; recovery verifies with Discord and audits `host-console`; no owner/staff bypass appears |

### 4.1 Where the recovery command actually runs

The recovery command is a **shell command on the machine that holds the bot's files and data**, not something in Discord and not something in the dashboard:

- It needs `node`, a checkout of this repo, a shell, and `DISCORD_TOKEN` in that shell's environment (a `.env` in the working directory is picked up).
- It must see the **same data directory the bot uses**. `ORCHARD_DATA_DIR` wins; otherwise the path is `./data` **relative to the directory you run from**, so `cd` into the repo root first. Run `node scripts/recover-developer-role.js --status` with no arguments to print the data directory it will actually use before changing anything.
- The bot does **not** need to be running: role configuration is read from disk on every request, so a successful write applies on the next dashboard sign-in.
- The bot's process console (the stdin log view in most hosting panels) is **not** a shell. If that is all your panel gives you, this command cannot run there. Either use the host's web terminal/file manager plus shell, or: stop the bot, download `data/management-roles.json` (keep a copy), run the command against that copy with `ORCHARD_DATA_DIR=/path/to/copy`, then upload the updated `management-roles.json` back and start the bot.
- None of this bypasses the role model: after recovery you still need to *hold* the chosen role in Discord. The bot's role hierarchy does not matter (the script stores the ID; it never assigns the role).
- It works before any Developer Role exists (the stored record starts at revision 1), and it preserves any configured Management Roles.
- If a Developer Role is already configured and actively held by someone, recovery replaces it globally and the audit will name `host-console`. That is a takeover, not a recovery — ask the holder first.

If any step fails, capture the response status and the server log line; do not claim the migration is verified until the checked items pass.

## 5. Rollback

```sh
git checkout <previous-commit>
npm ci --omit=dev
```
Restart. The previous version reads `data/` unchanged (the new files `management-roles.json` are simply ignored). If you had removed `management-accounts.json` and need the old login back, restore it from the pre-deployment backup.

## 6. Environment rotation

If `DISCORD_CLIENT_SECRET` ever leaks: reset it in the Developer Portal → OAuth2, update the host secret, restart. All dashboard sessions are memory-only, so a restart also signs everyone out. The secret is never written to disk by this application.
