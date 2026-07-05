# AGENTS.md

Guidance for AI agents working in this repository. Read before making changes.

## Project

Marketing website for advocate Yulia Letyagina (St. Petersburg, criminal/family/administrative law). Russian-language frontend, Pug-templated static HTML + a small Express backend for lead capture and download tracking. Production domain: `advocate-letyagina.ru`.

## Repository layout

```
templates/            Pug sources — the source of truth for HTML
  base.pug            <head> skeleton, header/modal/toast/sidebar/footer partials, main.js
  pages/              top-level pages: index, about, services, blog, 404
  blog/               one .pug per article (extends base.pug)
  partials/           header, modal, toast, sidebar, footer, metrika
public/               BUILD OUTPUT (gitignored partly) — never edit *.html directly
  *.css               variables.css (design tokens), styles.css, navigation.css, blog.css
  main.js             modal, form submit, downloads, sidebar, burger, scroll-top
  files/              downloadable docs + photos/certs
  sitemap.xml         AUTO-GENERATED — do not edit by hand
server.js             Express API on port 30033 (feedback, downloads)
build.js              Pug render → public/, then CSS/JS/HTML minify → dist/
dist/                 minified production build (create via npm run build)
.agents/skills/       local task-skills (see "Skills" below)
```

## Commands

```bash
npm run build:html    # Render Pug → public/*.html (fast; use during template work)
npm run build         # Full prod build: render + minify CSS/JS/HTML → dist/
npm run watch         # Re-render HTML on template change (no minify)
npm run dev:front     # Serve public/ at :3000  (frontend dev)
npm run dev:front:dist# Serve dist/ at :3000    (verify prod build)
npm run dev           # Backend with nodemon on :30033
npm start             # Backend without reload
npm run prod:start    # Backend via PM2 (processes.config.js)
```

No test runner, no linter. Verify changes by rebuilding + loading in a browser.

## Architecture rules

- **Never edit `public/*.html` or `public/sitemap.xml` directly.** They are build artifacts. `sitemap.xml` is regenerated from each page's `<link rel="canonical">` and JSON-LD `datePublished`/`dateModified` every time templates render.
- **Edit Pug in `templates/`, then `npm run build:html`.**
- **Base template blocks** (`templates/base.pug`) a page can override: `head_meta`, `head_preload`, `extra_css`, `jsonld`, `inline_style`, `content`, `extra_js`. Blog articles use `basePath = "../"` (injected by `build.js`); top-level pages use `basePath = ""`.
- **Backend (`server.js`)** is separate from the static site. Routes: `POST /api/feedback` (validates name+phone+consent, appends to `feedback.json`, emails via Yandex SMTP), `POST /api/downloads` (count in `downloads.json`). Data files are gitignored. Env vars: `EMAIL_USER`, `EMAIL_PASS`, `NOTIFY_EMAIL`.

## Pug gotchas (caused real bugs here)

- **Indentation is structure.** A nested element must be on its own line, indented deeper. Text after a class on the same line is **text content**, not a child tag:
  ```pug
  li.breadcrumb-sep i.fas.fa-chevron-right        ❌ renders literal text "i.fas.fa-chevron-right"
  li.breadcrumb-sep                                ✓ renders an <i> element
    i.fas.fa-chevron-right
  ```
- **Inline formatting next to plain text needs `#[...]` syntax, not stacked siblings.** A `strong`/`b`/`em` on one line followed by `| text` on the next renders with **no space** between them — the two are glued: `<strong>Важно</strong>текст`. Use Pug's inline form so the trailing space is preserved. This bit the `div.article-important` block across ~14 articles (fixed in July 2026):
  ```pug
  div.article-important                           ❌ → <strong>Важно</strong>текст
    strong Важно
    | текст следующий
  div.article-important                           ✓ → <strong>Важно</strong> текст следующий
    | #[strong Важно] текст следующий
  ```
  The same applies to mid-sentence emphasis and trailing punctuation — keep the whole run on one `| ` line with `#[strong ...]` / `#[b ...]` inline.
- **Two adjacent top-level `script(type="application/ld+json").` blocks** must be separated by a blank line or correct dedent, otherwise Pug merges the second into the first as text and the JSON-LD becomes invalid.
- **`style.` block** content must be indented under it; mis-indentation silently drops the CSS.

## Styling

- All colors/fonts/spacing/shadows/radii are CSS custom properties in `public/variables.css` (`--accent-gold`, `--text-primary`, `--bg-card`, `--radius-button`, `--shadow-modal`, etc.). **Reuse them** — don't hardcode hex values.
- Brand palette: dark navy `#1a2a3a`, accent blue `#2e7ab8` (note: the variable is named `--accent-gold` for historical reasons but is blue in the light theme).
- Font Awesome 6.7.2 via CDN — icons are `<i class="fas fa-..."></i>`.

## Blog conventions

- One article = one file `templates/blog/<slug>.pug` (extends `base.pug`). Slug is transliterated, lowercase, hyphenated, unique across the 20+ existing posts.
- **Category consistency**: a category has 5 representations (article-tag, `<meta article:section>`, JSON-LD `articleSection`, blog-section heading + icon, listing card). Use the canonical map in `.agents/skills/add-blog-post/references/category-map.md` — do **not** copy values from existing articles blindly (there is historical drift in the codebase).
- New article card goes at the **top** of its section in `templates/pages/blog.pug` (newest first).
- Article template scaffold: `.agents/skills/add-blog-post/templates/post-template.pug`.

## Skills

A local task-skill lives in `.agents/skills/add-blog-post/`:

- **`add-blog-post`** — full procedure for publishing a new article (intake questions, category resolution, Pug creation, blog-listing registration, build + validation). Invoke via `/add-blog-post` when adding an article. Read its `SKILL.md` for the non-negotiable rules (author's text must not be heavily edited; date must be confirmed; sitemap is automatic).

## SEO checklist (for any page change)

- `<title>` ~60–70 chars; `meta description` ~150–160 chars; `canonical` present.
- JSON-LD must parse — validate after build with a quick `JSON.parse` over each `<script type="application/ld+json">` block.
- `@id` references between JSON-LD nodes on the same page must resolve (e.g. `isPartOf → #website`, defined on `index.pug`).
- `404.html` is `noindex`; everything else is `index, follow`.

## Notes

- The build pipeline was migrated from static HTML to Pug (commit `3c35029`). Older commit history references `public/about.html` etc. as source — they are now build outputs.
- `CLAUDE.md` exists with overlapping guidance; this file is the current source of truth (e.g. CLAUDE.md still says to update `sitemap.xml` manually — that is outdated).
