# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Project Overview

Attorney marketing website for a Russian criminal/family law practice in St. Petersburg. Consists of a static HTML/CSS/JS frontend and a lightweight Node.js/Express backend API for lead capture and download tracking, with Telegram notifications for new inquiries.

## Commands

```bash
# Development
npm run dev          # Start backend with nodemon (auto-reload) on port 30033
npm run dev:front    # Serve static frontend at port 3000 via `npx serve public`

# Production
npm start            # Start backend without auto-reload
npm run prod:start   # Start backend via PM2 (uses processes.config.js)
```

No test runner or linter is configured.

## Architecture

**Backend** (`server.js`) — Express on port 30033:
- `POST /api/feedback` — validates name + phone, appends to `feedback.json`, sends Telegram notification
- `GET /api/feedback` — returns all stored inquiries
- `POST /api/downloads` — increments download count in `downloads.json`
- `GET /api/downloads` — returns download statistics

**Data storage** — flat JSON files (`feedback.json`, `downloads.json`), gitignored. The server reads and writes them on each request using `fs/promises`.

**Telegram notifications** — bot token and chat ID are hardcoded in `server.js`. If moving to env vars, the variables are `TELEGRAM_BOT_TOKEN` and `TELEGRAM_CHAT_ID`.

**Frontend** (`public/`) — vanilla HTML/CSS/JS, no build step:
- `main.js` — modal form open/close, form submission to `/api/feedback`, download button tracking
- `variables.css` — all CSS custom properties (colors, fonts, spacing, shadows)
- `navigation.css` — header/burger menu styles
- `blog.css` — blog-specific styles

All HTML pages share a common header, footer, contact sidebar, and Yandex.Metrika analytics snippet. Schema.org JSON-LD is embedded in each page for SEO.

**PM2** (`processes.config.js`) — app name `jully_server`, logs to `app_out.log` / `app_error.log`.
