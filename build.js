#!/usr/bin/env node

const fs = require("fs");
const path = require("path");
const { execSync } = require("child_process");
const CleanCSS = require("clean-css");
const { minify: minifyJS } = require("terser");
const { minify: minifyHTML } = require("html-minifier-terser");

const SRC = path.join(__dirname, "public");
const DIST = path.join(__dirname, "dist");
const ZIP = path.join(__dirname, "dist.zip");

const makeZip = process.argv.includes("--zip");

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

// --- clean dist ---

fs.rmSync(DIST, { recursive: true, force: true });
console.log("🗑  dist/ очищен");
if (makeZip) {
  try { fs.rmSync(ZIP, { force: true }); } catch {}
}

// --- copy all files ---

const allFiles = walk(SRC);
for (const src of allFiles) {
  const rel = path.relative(SRC, src);
  const dest = path.join(DIST, rel);
  ensureDir(dest);
  fs.copyFileSync(src, dest);
}
console.log(`📁  скопировано ${allFiles.length} файлов в dist/`);

// --- minify CSS ---

const cssFiles = allFiles.filter((f) => f.endsWith(".css"));
const cleanCSS = new CleanCSS({ level: 2, inline: false });
let cssSaved = 0;

for (const src of cssFiles) {
  const dest = path.join(DIST, path.relative(SRC, src));
  const input = fs.readFileSync(src, "utf8");
  const result = cleanCSS.minify(input);
  if (result.errors.length) {
    console.error(`  ✗ CSS ошибка ${path.relative(__dirname, src)}:`, result.errors);
    continue;
  }
  fs.writeFileSync(dest, result.styles);
  cssSaved += input.length - result.styles.length;
  console.log(`  ✓ ${path.relative(SRC, src)}  ${kb(input.length)} → ${kb(result.styles.length)}`);
}
console.log(`🎨  CSS минифицирован, сэкономлено ${kb(cssSaved)}\n`);

// --- minify JS ---

const jsFiles = allFiles.filter((f) => f.endsWith(".js"));
let jsSaved = 0;

const jsTasks = jsFiles.map((src) => {
  const dest = path.join(DIST, path.relative(SRC, src));
  const input = fs.readFileSync(src, "utf8");
  return minifyJS(input, { compress: true, mangle: true })
    .then((result) => {
      fs.writeFileSync(dest, result.code);
      jsSaved += input.length - result.code.length;
      console.log(`  ✓ ${path.relative(SRC, src)}  ${kb(input.length)} → ${kb(result.code.length)}`);
    })
    .catch((err) => console.error(`  ✗ JS ошибка ${path.relative(__dirname, src)}:`, err));
});

// --- minify HTML ---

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
    const dest = path.join(DIST, path.relative(SRC, src));
    const input = fs.readFileSync(src, "utf8");
    try {
      const output = await minifyHTML(input, htmlOptions);
      fs.writeFileSync(dest, output);
      htmlSaved += input.length - output.length;
      console.log(`  ✓ ${path.relative(SRC, src)}  ${kb(input.length)} → ${kb(output.length)}`);
    } catch (err) {
      console.error(`  ✗ HTML ошибка ${path.relative(__dirname, src)}:`, err);
    }
  })
);

// --- завершение ---

Promise.all([...jsTasks, htmlTask]).then(() => {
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
