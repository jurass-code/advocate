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
  // Determine activePage and basePath from file location/name
  if (fileName.includes("blog/")) {
    return { activePage: "blog", basePath: "../" };
  }
  const name = path.basename(fileName, ".pug");
  switch (name) {
    case "index":
      return { activePage: "index", basePath: "" };
    case "about":
      return { activePage: "about", basePath: "" };
    case "services":
      return { activePage: "services", basePath: "" };
    case "blog":
      return { activePage: "blog", basePath: "" };
    case "404":
      return { activePage: "", basePath: "" };
    default:
      return { activePage: "", basePath: "" };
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
  return rendered;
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
