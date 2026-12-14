const { mapSource, digest } = require("./editor-source");
const fs = require("node:fs");
const path = require("node:path");
const { createHash } = require("node:crypto");
const { parse } = require("parse5");
const pug = require("pug");

const root = path.resolve(__dirname, "..");
const dist = path.join(root, "dist");
const out = path.join(root, "jino");
const staging = fs.mkdtempSync(path.join(root, ".editor-build-jino-"));
const next = path.join(staging, "next");
const previous = path.join(staging, "previous");
const assets = path.join(next, "public_html");
const pages = {};
const pagesOnly = process.argv.includes("--pages-only");
const attr = (node, name) => node.attrs?.find(a => a.name === name)?.value || "";
const has = (node, name) => attr(node, "class").split(/\s+/).includes(name);
const hash = key => createHash("sha256").update(key).digest("hex").slice(0, 24);

function compile(route, html) {
  const fields = [];
  const counts = new Map();
  const faq = [];
  let title, headline;
  // Store offsets into the immutable template, never into previously edited HTML.
  function visit(node, scope, section, question) {
    const tag = node.tagName;
    if (["script", "style", "svg", "noscript", "textarea", "form", "nav"].includes(tag)) return;
    if (/^(tel:|mailto:)/.test(attr(node, "href"))) return;
    if (tag === "main") scope = route;
    if (attr(node, "id")) section = attr(node, "id");
    if (has(node, "article-card")) section = attr(node, "href");
    if (has(node, "service-item")) {
      const name = node.childNodes.find(c => has(c, "service-content"))
        ?.childNodes.find(c => has(c, "service-name"));
      section += "/" + (name?.childNodes[0]?.value || "");
    }
    if (has(node, "faq-item")) {
      question = { answer: [] };
      faq.push(question);
    }
    if (scope && node.nodeName === "#text" && /[\p{L}\p{N}]/u.test(node.value)) {
      const parent = node.parentNode;
      const value = node.value.trim();
      const loc = node.sourceCodeLocation;
      const raw = html.slice(loc.startOffset, loc.endOffset);
      const start = loc.startOffset + raw.length - raw.trimStart().length;
      const end = start + raw.trim().length;
      const context = [scope, section, parent.tagName, attr(parent, "class"), value].join("|");
      const occurrence = counts.get(context) || 0;
      counts.set(context, occurrence + 1);
      let id = hash(context + "|" + occurrence);
      if (parent.tagName === "h1") {
        title = value;
        if (route.startsWith("/blog/")) headline = id = hash("headline:" + route);
      }
      if (has(parent, "article-card-title")) id = hash("headline:" + section);
      if (question) {
        if (parent.tagName === "summary") question.name = id;
        else question.answer.push(id);
      }
      const priceGroup = has(parent, "service-price") ? section.split("/")[0] : undefined;
      fields.push({ id, start, end, value, priceGroup });
    }
    for (const child of node.childNodes || []) visit(child, scope, section, question);
  }
  visit(parse(html, { sourceCodeLocationInfo: true }), "", "");
  if (!fields.length || fields.some((f, i) => i && f.start < fields[i - 1].end)) {
    throw Error("Некорректная карта текста " + route);
  }
  const names = { "/": "Главная", "/about": "Об адвокате", "/services": "Услуги", "/blog": "Блог", "/404": "Страница 404" };
  return { html, fields, faq, headline, title: names[route] || title };
}

function collect(dir) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (entry.name.startsWith(".")) continue;
    const file = path.join(dir, entry.name);
    const relative = path.relative(dist, file);
    if (entry.isDirectory()) collect(file);
    else if (relative.endsWith(".html")) {
      const route = "/" + relative.replace(/\.html$/, "").replace(/^index$/, "");
      const page = compile(route, fs.readFileSync(file, "utf8"));
      const src = (relative.startsWith("blog/") ? "" : "pages/") + relative.replace(/\.html$/, ".pug");
      page.file = path.join("templates", src);
      mapSource(page, fs.readFileSync(path.join(root, page.file), "utf8"), page.file);
      for (const block of page.html.matchAll(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/g)) JSON.parse(block[1]);
      pages[route] = page;
    } else if (!pagesOnly) {
      const dest = path.join(assets, relative);
      fs.mkdirSync(path.dirname(dest), { recursive: true });
      fs.copyFileSync(file, dest);
    }
  }
}

// Build away from the live site. Switch directories only after every page has passed validation.
try {
  fs.mkdirSync(assets, { recursive: true });
  collect(dist);
  fs.writeFileSync(path.join(next, "pages.json"), JSON.stringify(pages));
  if (!pagesOnly) {
    const dependencies = ["package.json", "package-lock.json"].map(file => fs.readFileSync(path.join(root, file), "utf8"));
    fs.writeFileSync(path.join(next, "dependencies.sha256"), digest(dependencies.join("\n")));
    const { bannerFields } = require("./article");
    fs.writeFileSync(path.join(next, "edit.html"), pug.renderFile(path.join(root, "editor/edit.pug"), { bannerFields }));
    for (const name of ["edit.css", "edit.js", "article.js"]) {
      fs.copyFileSync(path.join(root, "editor", name), path.join(assets, name));
    }
  }
  if (fs.existsSync(out)) fs.renameSync(out, previous);
  try {
    fs.renameSync(next, out);
  } catch (err) {
    if (fs.existsSync(previous)) fs.renameSync(previous, out);
    throw err;
  }
  console.log("Джино · " + Object.keys(pages).length + " страниц → jino/");
} finally {
  if (fs.existsSync(out) || !fs.existsSync(previous)) {
    fs.rmSync(staging, { force: true, recursive: true });
  }
}
