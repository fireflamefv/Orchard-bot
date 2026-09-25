# Orchard ticket bot

A self-hosted Discord ticket system inspired by polished support bots: a dropdown ticket panel, private channels, staff access, member controls, close confirmation, and text transcripts.

## Features

- A friendly Support / Report / Appeal panel
- An Appy-style application system with modal forms and staff Accept / Deny review buttons
- One active ticket per member, preventing duplicates
- Private ticket channels visible only to the opener and the designated staff role
- Staff can add and remove participants
- A ticket form gathers the right information before opening each ticket, then pins it for staff
- Close confirmation and optional transcript archive channel
- Slash commands registered automatically at startup
- File-backed persistence with no database service required

## Setup

1. Install **Node.js 20 or newer**.
2. Clone the repository, then run `npm install`.
3. Copy `.env.example` to `.env`, and set `DISCORD_TOKEN`.
4. In the [Discord Developer Portal](https://discord.com/developers/applications), create a bot, enable the **Message Content Intent**, and invite it with the `bot` and `applications.commands` scopes.
5. Give the bot a role above the roles it must manage, with **Manage Channels**, **View Channels**, **Send Messages**, **Read Message History**, and **Manage Roles** permissions.
6. Run `npm start`.
7. In Discord, run `/ticket setup`, select your staff role, default ticket category, panel channel, and optionally a private transcript channel.
8. Run `/application setup` to configure application reviews. Applicants use the panel to open a modal, and staff can accept or deny submissions from the review channel.\n9. Run `/setupwarns` as a member with the configured High Staff Role to configure the warning log channel, warning alert channel, Staff Role, and High Staff Role. The warning system uses `/warn @user [reason]` and `/unwarn @user [Warning ID]`, expires active warnings after 21 days, and automatically times out users for 10 minutes at 2 active warnings.\n10. To send each ticket type to a different category, run `/setup` and choose the ticket type and target category. Repeat for Support, Report, Billing, and Miscellaneous.

For rapid command updates during development, set `GUILD_ID` in `.env`. Otherwise, global slash commands can take up to an hour to appear.

## Commands

- `/ticket setup` — configure the system and publish a panel
- `/ticket panel` — publish another panel\n- `/setup` — select a category for one ticket type (Support, Report, Billing, or Miscellaneous)
- `/close` — close the current ticket
- `/add` and `/remove` — manage participants (staff)
- `/ticket transcript` — download the current ticket transcript
- `/application setup` — configure the application review role and channels and publish the panel
- `/application panel` — publish another application panel
- `/application list` — list configured application types\n- `/setupwarns` — configure the warning system (configured High Staff Role only)\n- `/warn @user [reason]` — issue an active warning (configured Staff Role or higher)\n- `/unwarn @user [Warning ID]` — remove an active warning (configured Staff Role or higher)

## Hosting

The bot stores its configuration and ticket state in `data/tickets.json`. Use persistent disk storage if deploying to a host such as Railway, Render, or a VPS.
