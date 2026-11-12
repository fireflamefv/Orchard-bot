# Orchard ticket bot

A self-hosted Discord ticket and application bot with private ticket channels, staff access, member controls, close confirmation, transcripts, and application reviews.

## Features

- Support, Report, Billing, Miscellaneous, and Bug Report ticket panels
- FAQ suggestions before ticket creation, with category-specific questions and pagination
- High Staff FAQ management for questions, answers, categories, status, ordering, and separate Bug Report Guidelines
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
7. Configure the ticket system and application review settings using the Control Panel in Discord.
8. Configure the Bug Report ticket category under Control Panel → Tickets.
9. Open Control Panel → FAQ Management to review the supplied defaults or add and edit FAQ entries. Only configured High Staff roles can manage FAQs.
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
- `/controlepannel` — create or update the server Control Panel

## Hosting

The bot stores its configuration and ticket state in `data/tickets.json`. Use persistent disk storage if deploying to a host such as Railway, Render, or a VPS.
