# AGENTS.md

Instructions for AI/coding agents working in this repository.

## Environment files

- `.env` and `.env.example` contain **only** `KEY=value` lines. No comments, no section banners, no blank-line prose, no trailing explanations.
- Keep both files in sync: same keys, same order. `.env.example` never holds a real secret.
- Never print, echo, log, or write the value of `DISCORD_CLIENT_SECRET` or `DASHBOARD_DEV_ACCESS_CODE`.
- When a change adds, removes, renames or revalues an environment variable, **say so explicitly in the reply**: list every key added, removed, renamed or revalued, and why. The file itself must not carry the explanation.
- If a key is removed because the code no longer reads it, report the removal instead of leaving a dead key in the file.
- If a key is added, also update the configuration list in `README.md`.

## Style

- Do not add explanatory comments to `.env` or `.env.example` to compensate. Documentation belongs in `README.md`, `REDEPLOYMENT.md` or the reply.

## Accuracy

- Distinguish mocked tests from live Discord or browser testing in every report.
- Do not claim a migration or feature is verified if any part is unintegrated or untested.
