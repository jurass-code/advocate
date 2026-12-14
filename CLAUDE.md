# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Project Overview

Attorney marketing website for a Russian criminal/family law practice in St. Petersburg. Consists of a static HTML/CSS/JS frontend and a lightweight Node.js/Express backend API for lead capture and download tracking, with email notifications for new inquiries.

## Commands

```bash
# Development
npm run dev          # Start backend with nodemon (auto-reload) on port 30033
npm run dev:front    # Serve static frontend at port 3000 via `npx serve public`
npm run watch        # Watch templates/ and auto-rebuild HTML

# Build
npm run build        # Render Pug and minify HTML/CSS/JS into dist/
npm run build:html   # Rebuild HTML from Pug templates only
npm run build:jino   # Build jino/ from the Git checkout on the hosting server
npm run start:jino   # Run the frontend with its editor locally
npm run test:jino    # Build and run editor tests in temporary repositories

# Production
npm start            # Start backend without auto-reload
npm run prod:start   # Start backend via PM2 (uses processes.config.js)
```

The editor tests use node:test. See JINO.md for hosting instructions.

## Architecture

**Backend** (`server.js`) — Express on port 30033:

- `POST /api/feedback` — validates name + phone + consent (GDPR checkbox), appends to `feedback.json`, sends email notification
- `GET /api/feedback` — returns all stored inquiries
- `POST /api/downloads` — increments download count in `downloads.json`
- `GET /api/downloads` — returns download statistics

**Data storage** — flat JSON files (`feedback.json`, `downloads.json`), gitignored. The server reads and writes them on each request using `fs/promises`.

**Email notifications** — uses Nodemailer with Yandex SMTP (smtp.yandex.ru:465 SSL). Credentials via env vars: `EMAIL_USER`, `EMAIL_PASS`, and `NOTIFY_EMAIL` (recipient, falls back to `EMAIL_USER`).

**Frontend** (`public/`) — generated from Pug templates, vanilla CSS/JS:

- `main.js` — modal form open/close, form submission to `/api/feedback`, download button tracking, consent checkbox validation
- `variables.css` — all CSS custom properties (colors, fonts, spacing, shadows)
- `navigation.css` — header/burger menu styles
- `blog.css` — blog-specific styles

## Architecture — Templating

HTML pages are built from Pug templates (`templates/`). Shared components live in `templates/partials/` and are included via the base template (`templates/base.pug`). Never edit `public/*.html` directly — they are build artifacts.

- **Base template** (`templates/base.pug`) — provides `<head>` skeleton, header/nav, modal, toast, sidebar, footer, Yandex.Metrika, and `<script src="main.js">`.
- **Page templates** (`templates/pages/*.pug`) — extend `base.pug`, override `head_meta`, `jsonld`, `inline_style`, `content` blocks.
- **Blog article templates** (`templates/blog/*.pug`) — extend `base.pug` with `activePage = "blog"` and `basePath = "../"` (passed from build.js).
- **Partials** (`templates/partials/`) — `header.pug`, `modal.pug`, `toast.pug`, `sidebar.pug`, `footer.pug`, `metrika.pug`.

After any template change, run `npm run build:html` to regenerate `public/*.html`. Use `npm run watch` for auto-rebuild during development.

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

3. **Create article template** at `templates/blog/<slug>.pug` using any existing article template as reference (e.g. `templates/blog/vpn-ugolovnaya-otvetstvennost.pug`). The template extends `base.pug` with Pug syntax:

   ```pug
   extends ../base.pug

   block head_meta
     meta(charset="UTF-8")
     meta(name="viewport" content="width=device-width, initial-scale=1.0")
     title Заголовок статьи
     meta(name="description" content="Описание")
     meta(name="keywords" content="ключевые, слова")
     ...
     link(rel="canonical" href="https://advocate-letyagina.ru/blog/slug")

   block extra_css
     link(rel="stylesheet" href="../blog.css")

   block jsonld
     script(type="application/ld+json").
       {
         "@context": "https://schema.org",
         "@type": "Article",
         ...
       }

   block content
     div.card
       ...
   ```

   Set `article:published_time`, `datePublished`, `dateModified` and the visible date to the user-provided date. Estimate read time (~1 min per 300 words).

4. **Rebuild HTML** — run `npm run build:html` to regenerate `public/blog/<slug>.html`.

5. **Update blog listing** — add a new card to `templates/pages/blog.pug` in the correct `<section>` by category, placing it first (newest) within that section's `<div class="blog-grid">`. Then rebuild.

6. **Update sitemap** — add the new URL entry to `public/sitemap.xml` near the other blog URLs with the correct date.
