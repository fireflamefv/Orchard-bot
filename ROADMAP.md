# Orchard Bot — Redesign & Functionality Overhaul (reference-image guided)

Goal: make the website look and feel like a finished, professional SaaS product, matching the
supplied reference images (Tickety-style design language; Orchard branding kept), while remaining
fully functional and data-truthful.

## Phases (commit per phase)
1. **Design system + shell** — dark/light tokens, grouped sidebar with SVG icons, refined topbar,
   Overview redesigned (real tiles: Open / Closed Today / Closed This Week / Total All Time,
   quick config cards, recent tickets, 7-day activity chart). All existing pages restyled.
2. **Analytics restructure** — tabbed Analytics (Overview / Team / Operations) built from real
   events (first response, opened/closed, unclaimed/oldest, ticket flow). SLA / cohorts / feedback:
   new backend tracking added (opt-in instrumentation) or rendered as honest "No data" blocks.
3. **Ticket Management** — redesigned queue (Reference style: Open queue / Created (7d) /
   Closed (7d) / All-time tiles; search + filters; date range; panel/creator/claimer/closer filters),
   same detail drawer, CSV export hook.
4. **Ticket Panel Editor** — data-driven ticket configuration (types, names, emojis, descriptions,
   add/remove/reorder, panel title/description/colour/banner, per-type questions with short /
   paragraph / select / yes-no inputs, required toggles), live preview, save → validate → persist
   (data/ticket-panels.json) → re-render and re-post/update the Discord panel. Bot reads config at
   open time. Existing hardcoded types migrate automatically.
5. **Light + dark polish** — both themes pixel-checked against references (sidebar, inputs,
   dropdowns, tables, modals, hover states, category chips), responsive (desktop/laptop/tablet/mobile),
   reduced-motion support.
6. **Applications section (web)** — Configuration / Application Panels / Submissions pages wired to
   the existing application system (list, review, accept/deny from the web), or explicitly scoped out
   on request.

Non-goals: giveaway/claim features; invented statistics; copying Tickety trade dress or assets
(visual language only); public or private exposure without the Discord OAuth gate and server-side role checks.
