# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Project Overview

Attorney marketing website for a Russian criminal/family law practice in St. Petersburg. Consists of a static HTML/CSS/JS frontend and a lightweight Node.js/Express backend API for lead capture and download tracking, with email notifications for new inquiries.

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
- `POST /api/feedback` — validates name + phone, appends to `feedback.json`, sends email notification
- `GET /api/feedback` — returns all stored inquiries
- `POST /api/downloads` — increments download count in `downloads.json`
- `GET /api/downloads` — returns download statistics

**Data storage** — flat JSON files (`feedback.json`, `downloads.json`), gitignored. The server reads and writes them on each request using `fs/promises`.

**Email notifications** — uses Nodemailer with Yandex SMTP (smtp.yandex.ru:465 SSL). Credentials via env vars: `EMAIL_USER`, `EMAIL_PASS`, and `NOTIFY_EMAIL` (recipient, falls back to `EMAIL_USER`).

**Frontend** (`public/`) — vanilla HTML/CSS/JS, no build step:
- `main.js` — modal form open/close, form submission to `/api/feedback`, download button tracking
- `variables.css` — all CSS custom properties (colors, fonts, spacing, shadows)
- `navigation.css` — header/burger menu styles
- `blog.css` — blog-specific styles

All HTML pages share a common header, footer, contact sidebar, and Yandex.Metrika analytics snippet. Schema.org JSON-LD is embedded in each page for SEO.

**PM2** (`processes.config.js`) — app name `jully_server`, logs to `app_out.log` / `app_error.log`.

## Adding a blog article

When the user provides article text and a date, do the following without asking:

1. **Determine category** from content:
   - Criminal law mentions → `Уголовное право`
   - Family/divorce/alimony/children → `Семейное право`
   - Administrative/KoAP → `КоАП`
   - Consumer protection → `Защита потребителей`
   - VPN/Telegram/legal news → `Новости`

2. **Generate URL slug** — transliterate Russian title to latin, lowercase, replace spaces with hyphens, remove punctuation. Example: «Как подать заявление» → `kak-podat-zayavlenie`.

3. **Create article file** at `public/blog/<slug>.html` using the exact template from any existing article (e.g. `vpn-ugolovnaya-otvetstvennost.html`). Keep the article text provided by the user — format with `<h2>` for section headings and structure paragraphs/lists naturally. Set `article:published_time`, `datePublished`, `dateModified` and the visible date to the user-provided date. Estimate read time (roughly 1 min per 300 words). Add 2 related articles with relevant links.

4. **Update blog listing** — add a new card to `public/blog.html` in the correct `<section>` by category, placing it first (newest) within that section's `<div class="blog-grid">`.

5. **Update sitemap** — add the new URL entry to `public/sitemap.xml` near the other blog URLs with the correct date.

The article HTML file is ~600 lines: full `<head>` with all meta/OG/twitter/JSON-LD tags, header nav, breadcrumbs, article body, CTA block, related articles, modal, toast, contact sidebar, footer, and Yandex.Metrika.
