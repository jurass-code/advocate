#!/usr/bin/env node

/**
 * Build script for advocate-letyagina.ru
 *
 * 1. Renders Pug templates (templates/) → public/*.html
 * 2. Copies static files from public/ → dist/
 * 3. Minifies CSS, JS, HTML → dist/
 * 4. Optionally creates dist.zip (--zip flag)
 */

const fs = require("fs");
const path = require("path");
const { execSync } = require("child_process");
const pug = require("pug");
const CleanCSS = require("clean-css");
const { minify: minifyJS } = require("terser");
const { minify: minifyHTML } = require("html-minifier-terser");

const ROOT = __dirname;
const TEMPLATES = path.join(ROOT, "templates");
const PUBLIC = path.join(ROOT, "public");
const DIST = path.join(ROOT, "dist");
const ZIP = path.join(ROOT, "dist.zip");

const makeZip = process.argv.includes("--zip");
const watchMode = process.argv.includes("--watch");
const htmlOnly = process.argv.includes("--html-only");

// --- Pug defaults for all pages ---

const PUG_OPTS = {
  basedir: TEMPLATES,
  pretty: true,
};

// --- helpers ---

function walk(dir) {
  const entries = fs.readdirSync(dir, { withFileTypes: true });
  const files = [];
  for (const entry of entries) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      files.push(...walk(full));
    } else {
      files.push(full);
    }
  }
  return files;
}

function ensureDir(file) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
}

function kb(bytes) {
  return (bytes / 1024).toFixed(1) + " KB";
}

function copyDir(src, dest) {
  ensureDir(dest + "/_");
  const entries = fs.readdirSync(src, { withFileTypes: true });
  for (const entry of entries) {
    const srcPath = path.join(src, entry.name);
    const destPath = path.join(dest, entry.name);
    if (entry.isDirectory()) {
      copyDir(srcPath, destPath);
    } else {
      fs.copyFileSync(srcPath, destPath);
    }
  }
}

// --- Page-specific data ---

function pageData(fileName) {
  // Determine activePage and basePath from file location/name.
  // Top-level pages use basePath "/" so asset URLs resolve to the site root
  // regardless of a trailing slash (e.g. /blog/ vs /blog). Blog articles live
  // one level deep (/blog/<slug>) and use "../", which resolves to "/".
  if (fileName.includes("blog/")) {
    return { activePage: "blog", basePath: "../" };
  }
  const name = path.basename(fileName, ".pug");
  switch (name) {
    case "index":
      return { activePage: "index", basePath: "/" };
    case "about":
      return { activePage: "about", basePath: "/" };
    case "services":
      return { activePage: "services", basePath: "/" };
    case "blog":
      return { activePage: "blog", basePath: "/" };
    case "404":
      return { activePage: "", basePath: "/" };
    default:
      return { activePage: "", basePath: "/" };
  }
}

// --- Template rendering ---

function renderAllTemplates() {
  console.log("🔨  Рендеринг шаблонов...");

  const templateFiles = walk(TEMPLATES).filter(
    (f) =>
      f.endsWith(".pug") &&
      !f.includes("/partials/") &&
      !path.basename(f).startsWith("_"),
  );

  // Exclude base.pug (it's extended, not rendered directly)
  const renderable = templateFiles.filter(
    (f) => path.basename(f) !== "base.pug",
  );

  let rendered = 0;
  const errors = [];

  for (const src of renderable) {
    const rel = path.relative(TEMPLATES, src);

    // Determine output path
    let outPath;
    if (rel.startsWith("pages/")) {
      outPath = path.join(
        PUBLIC,
        rel.replace("pages/", "").replace(/\.pug$/, ".html"),
      );
    } else if (rel.startsWith("blog/")) {
      outPath = path.join(
        PUBLIC,
        "blog",
        rel.replace("blog/", "").replace(/\.pug$/, ".html"),
      );
    } else {
      outPath = path.join(PUBLIC, rel.replace(/\.pug$/, ".html"));
    }

    try {
      const data = pageData(rel);
      const html = pug.renderFile(src, { ...PUG_OPTS, ...data });
      ensureDir(outPath);
      fs.writeFileSync(outPath, html, "utf8");
      rendered++;
      console.log(`  ✓ ${path.relative(PUBLIC, outPath)}`);
    } catch (err) {
      errors.push({ file: rel, error: err.message });
      console.error(
        `  ✗ ${path.relative(PUBLIC, outPath || rel)}: ${err.message}`,
      );
    }
  }

  if (errors.length) {
    console.error(`\n❌  ${errors.length} ошибок при рендеринге`);
    errors.forEach((e) => console.error(`   ${e.file}: ${e.error}`));
    process.exit(1);
  }

  console.log(`✅  Отрендерено ${rendered} страниц → public/`);

  generateSitemap();

  return rendered;
}

// --- Sitemap generation ---

const SITEMAP_HOST = "https://advocate-letyagina.ru";

// Per-page overrides keyed by pathname (e.g. "/", "/blog", "/services")
const SITEMAP_OVERRIDES = {
  "/": { priority: "1.0", changefreq: "weekly" },
  "/services": { priority: "1.0", changefreq: "monthly" },
  "/blog": { priority: "0.9", changefreq: "weekly" },
  "/about": { priority: "0.8", changefreq: "monthly" },
};

function extractCanonical(html) {
  const m = html.match(
    /<link\s+rel=["']canonical["']\s+href=["']([^"']+)["']/i,
  );
  if (!m) return null;
  return m[1].replace(SITEMAP_HOST, "").replace(/\/$/, "") || "/";
}

function extractLastmod(html) {
  // Walk every JSON-LD block and pick the most recent dateModified,
  // falling back to datePublished. Handles plain objects, arrays,
  // and {"@graph": [...]} structures.
  const re = /<script[^>]*application\/ld\+json[^>]*>([\s\S]*?)<\/script>/g;
  let m;
  let best = null;
  while ((m = re.exec(html))) {
    try {
      const json = JSON.parse(m[1].trim());
      const nodes = Array.isArray(json)
        ? json
        : json["@graph"] && Array.isArray(json["@graph"])
          ? json["@graph"]
          : [json];
      for (const n of nodes) {
        if (!n) continue;
        if (n.dateModified) {
          best = best && best > n.dateModified ? best : n.dateModified;
        } else if (n.datePublished && !best) {
          best = n.datePublished;
        }
      }
    } catch {}
  }
  return best;
}

function generateSitemap() {
  const htmlFiles = walk(PUBLIC).filter(
    (f) => f.endsWith(".html") && !f.endsWith("404.html"),
  );

  const entries = [];
  for (const file of htmlFiles) {
    const html = fs.readFileSync(file, "utf8");
    const pathname = extractCanonical(html);
    if (pathname === null) continue; // skip pages without canonical (e.g. 404)
    const override = SITEMAP_OVERRIDES[pathname];
    const isPost = pathname.startsWith("/blog/");
    const lastmod = extractLastmod(html);

    entries.push({
      loc: SITEMAP_HOST + (pathname === "/" ? "/" : pathname),
      lastmod,
      priority: override ? override.priority : isPost ? "0.7" : "0.6",
      changefreq: override ? override.changefreq : "monthly",
      isPost,
      sortKey: override
        ? Object.keys(SITEMAP_OVERRIDES).indexOf(pathname)
        : 100 + (lastmod ? 0 : 1),
      lastmodDate: lastmod || "0000-00-00",
    });
  }

  // Stable order: main pages (in override order) first,
  // then posts by descending date (fresh content first)
  entries.sort((a, b) => {
    if (a.sortKey !== b.sortKey) return a.sortKey - b.sortKey;
    return b.lastmodDate.localeCompare(a.lastmodDate);
  });

  const today = new Date().toISOString().slice(0, 10);
  const xml = [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9"',
    '        xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance"',
    '        xsi:schemaLocation="http://www.sitemaps.org/schemas/sitemap/0.9',
    '        http://www.sitemaps.org/schemas/sitemap/0.9/sitemap.xsd">',
    "",
  ];

  for (const e of entries) {
    xml.push("  <url>");
    xml.push(`    <loc>${e.loc}</loc>`);
    xml.push(`    <lastmod>${e.lastmod || today}</lastmod>`);
    xml.push(`    <changefreq>${e.changefreq}</changefreq>`);
    xml.push(`    <priority>${e.priority}</priority>`);
    xml.push("  </url>");
    xml.push("");
  }

  xml.push("</urlset>");

  const outPath = path.join(PUBLIC, "sitemap.xml");
  fs.writeFileSync(outPath, xml.join("\n") + "\n", "utf8");
  console.log(`🗺   sitemap.xml обновлён (${entries.length} URL) → public/`);
}

// --- Production build (public/ → dist/) ---

function productionBuild() {
  console.log("\n📦  Продакшен-сборка...\n");

  // Clean dist
  fs.rmSync(DIST, { recursive: true, force: true });
  console.log("🗑  dist/ очищен");
  if (makeZip) {
    try {
      fs.rmSync(ZIP, { force: true });
    } catch {}
  }

  // Copy all files from public/
  copyDir(PUBLIC, DIST);
  const allFiles = walk(DIST);
  console.log(`📁  скопировано ${allFiles.length} файлов в dist/`);

  // Minify CSS
  const cssFiles = allFiles.filter((f) => f.endsWith(".css"));
  const cleanCSS = new CleanCSS({ level: 2, inline: false });
  let cssSaved = 0;

  for (const src of cssFiles) {
    const input = fs.readFileSync(src, "utf8");
    const result = cleanCSS.minify(input);
    if (result.errors.length) {
      console.error(
        `  ✗ CSS ошибка ${path.relative(DIST, src)}:`,
        result.errors,
      );
      continue;
    }
    fs.writeFileSync(src, result.styles);
    cssSaved += input.length - result.styles.length;
    console.log(
      `  ✓ ${path.relative(DIST, src)}  ${kb(input.length)} → ${kb(result.styles.length)}`,
    );
  }
  console.log(`🎨  CSS минифицирован, сэкономлено ${kb(cssSaved)}\n`);

  // Minify JS
  const jsFiles = allFiles.filter((f) => f.endsWith(".js"));
  let jsSaved = 0;

  const jsTasks = jsFiles.map((src) => {
    const input = fs.readFileSync(src, "utf8");
    return minifyJS(input, { compress: true, mangle: true })
      .then((result) => {
        fs.writeFileSync(src, result.code);
        jsSaved += input.length - result.code.length;
        console.log(
          `  ✓ ${path.relative(DIST, src)}  ${kb(input.length)} → ${kb(result.code.length)}`,
        );
      })
      .catch((err) =>
        console.error(`  ✗ JS ошибка ${path.relative(DIST, src)}:`, err),
      );
  });

  // Minify HTML
  const htmlFiles = allFiles.filter((f) => f.endsWith(".html"));
  const htmlOptions = {
    collapseWhitespace: true,
    removeComments: true,
    removeRedundantAttributes: true,
    removeScriptTypeAttributes: true,
    removeStyleLinkTypeAttributes: true,
    minifyCSS: true,
    minifyJS: true,
  };

  let htmlSaved = 0;

  const htmlTask = Promise.all(
    htmlFiles.map(async (src) => {
      const input = fs.readFileSync(src, "utf8");
      try {
        const output = await minifyHTML(input, htmlOptions);
        fs.writeFileSync(src, output);
        htmlSaved += input.length - output.length;
        console.log(
          `  ✓ ${path.relative(DIST, src)}  ${kb(input.length)} → ${kb(output.length)}`,
        );
      } catch (err) {
        console.error(`  ✗ HTML ошибка ${path.relative(DIST, src)}:`, err);
      }
    }),
  );

  return Promise.all([...jsTasks, htmlTask]).then(() => {
    console.log(`\n📄  HTML минифицирован, сэкономлено ${kb(htmlSaved)}`);
    console.log(`⚡  JS  минифицирован, сэкономлено ${kb(jsSaved)}`);

    if (makeZip) {
      try {
        execSync(`zip -r "${ZIP}" .`, { cwd: DIST, stdio: "pipe" });
        const zipSize = kb(fs.statSync(ZIP).size);
        console.log(`\n📦  dist.zip создан (${zipSize})`);
      } catch (err) {
        console.error("\n✗  Ошибка при создании ZIP:", err.message);
      }
    }

    console.log("\n✅  Сборка завершена → dist/");
  });
}

// --- Watch mode ---

function watch() {
  const chokidar = require("chokidar");

  const watcher = chokidar.watch(TEMPLATES, {
    ignoreInitial: true,
    awaitWriteFinish: { stabilityThreshold: 200, pollInterval: 50 },
  });

  watcher.on("all", (event, filePath) => {
    const rel = path.relative(TEMPLATES, filePath);
    console.log(
      `\n👀  ${rel} ${event === "change" ? "изменён" : event === "add" ? "добавлен" : "удалён"}`,
    );
    try {
      renderAllTemplates();
    } catch (err) {
      console.error("Ошибка рендеринга:", err.message);
    }
  });

  console.log("👀  Watch mode активен — отслеживаю изменения в templates/\n");
}

// --- Main ---

function main() {
  console.log("🚀  Сборка сайта advocate-letyagina.ru\n");

  renderAllTemplates();

  if (watchMode) {
    watch();
  } else if (htmlOnly) {
    console.log("\n✅  Готово → public/");
  } else {
    productionBuild();
  }
}

main();
