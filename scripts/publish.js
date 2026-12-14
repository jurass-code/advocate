const fs = require("node:fs");
const path = require("node:path");
const exec = require("node:util").promisify(require("node:child_process").execFile);
const { rewrite, digest } = require("./editor-source");
const { prepareArticle } = require("./article");

const root = path.resolve(__dirname, "..");
const active = path.join(root, "jino/pages.json");
const pending = path.join(root, ".editor-push.json");
const lock = path.join(root, ".editor-publish.lock");
const read = file => fs.readFileSync(file, "utf8");
const clean = value => value.trim().replace(/\s+/g, " ");

function snapshot() {
  const raw = read(active);
  return { version: digest(raw), pages: JSON.parse(raw) };
}

function pendingPush() {
  return fs.existsSync(pending) ? JSON.parse(read(pending)).commit : null;
}

async function git(...args) {
  const { stdout } = await exec("git", args, {
    cwd: root, timeout: 45000, env: { ...process.env, GIT_TERMINAL_PROMPT: "0", LC_ALL: "C" }
  });
  return stdout.trim();
}

async function push(commit, branch) {
  if (!branch || await git("branch", "--show-current") !== branch || await git("rev-parse", "HEAD") !== commit) {
    throw Error("Ветка или коммит уже изменились. Проверьте репозиторий.");
  }
  await git("push", "origin", "HEAD:refs/heads/" + branch);
  fs.unlinkSync(pending);
  return { commit, pushed: true };
}

async function build(temp, pages, changes, files, article) {
  for (const dir of ["templates", "public"]) {
    fs.cpSync(path.join(root, dir), path.join(temp, dir), {
      recursive: true, filter: file => !file.endsWith(".html")
    });
  }
  fs.mkdirSync(path.join(temp, "scripts"));
  for (const file of ["build.js", "scripts/build-jino.js", "scripts/editor-source.js"]) {
    fs.copyFileSync(path.join(root, file), path.join(temp, file));
  }
  if (article) {
    fs.writeFileSync(path.join(temp, article.file), article.template, { flag: article.editing ? "w" : "wx" });
    if (!article.editing) fs.writeFileSync(path.join(temp, pages["/blog"].file), article.listing);
  } else {
    for (const page of Object.values(pages)) {
      if (!files.includes(page.file)) continue;
      const target = path.join(temp, page.file);
      fs.writeFileSync(target, rewrite(page, read(target), changes));
    }
  }
  const opts = { cwd: temp, timeout: 60000 };
  await exec(process.execPath, ["build.js"], opts);
  await exec(process.execPath, ["scripts/build-jino.js", "--pages-only"], opts);
  const output = path.join(temp, "jino/pages.json");
  const result = JSON.parse(read(output));
  if (article && !article.editing) {
    const added = result[article.route];
    const card = result["/blog"].fields.find(f => f.id === added?.headline);
    const sitemap = read(path.join(temp, "public/sitemap.xml"));
    if (!added || !card || clean(added.title) !== clean(article.title) ||
        clean(card.value) !== clean(article.title) || !sitemap.includes("<loc>" + article.url + "</loc>")) {
      throw Error("Не удалось проверить статью, карточку или карту сайта.");
    }
  }
  for (const [route, page] of Object.entries(pages)) {
    let actual = result[route]?.fields;
    if (article?.editing && route === article.route) {
      const withoutBody = html => html.replace(/(<div class="article-body">)[\s\S]*?(<div class="article-cta">)/, "$1$2");
      if (!actual || withoutBody(result[route].html) !== withoutBody(page.html)) {
        throw Error("При сборке изменилась разметка за пределами статьи.");
      }
      continue;
    }
    if (article && !article.editing && route === "/blog") {
      const existing = new Set(page.fields.map(f => f.id));
      actual = actual.filter(f => existing.has(f.id));
    }
    if (actual?.length !== page.fields.length || page.fields.some((field, i) =>
      clean(actual[i].value) !== clean(changes[field.id] ?? field.value))) {
      throw Error("Собранный текст не совпал с правками на странице " + route);
    }
  }
  return output;
}

async function commitSources(temp, files, article) {
  if (await git("status", "--porcelain", "--", ...files)) {
    throw Error("В изменяемых шаблонах есть незакоммиченные правки.");
  }
  await git("ls-files", "--error-unmatch", "--", ...files.filter(file => file !== article?.file));
  const originals = new Map();
  let added = false;
  try {
    for (const file of files) {
      const target = path.join(root, file);
      const value = read(path.join(temp, file));
      if (file === article?.file) {
        fs.writeFileSync(target, value, { flag: "wx" });
        originals.set(target, { original: null, value });
        await git("add", "--intent-to-add", "--", file);
        added = true;
      } else {
        originals.set(target, { original: read(target), value });
        fs.writeFileSync(target, value);
      }
    }
    await git("-c", "user.name=Редактор сайта", "-c", "user.email=editor@localhost",
      "commit", "--only", "-m", article ? "Добавить статью " + article.route : "Обновить тексты сайта из редактора", "--", ...files);
  } catch (err) {
    if (added) await git("restore", "--staged", "--", article.file);
    for (const [target, { original, value }] of originals) {
      if (read(target) !== value) continue;
      if (original === null) fs.unlinkSync(target);
      else fs.writeFileSync(target, original);
    }
    throw err;
  }
  return git("rev-parse", "HEAD");
}

const errors = {
  source: "Не удалось подготовить правки. Проверьте исходники и обновите страницу.",
  build: "Ошибка сборки. Проверьте шаблоны и установку зависимостей.",
  commit: "Не удалось создать коммит. Проверьте Git, права на запись и состояние шаблонов.",
  publish: "Коммит создан, но обновить сайт не удалось. Повторите сборку на сервере.",
  push: "Сайт обновлён, но отправить коммит в origin не удалось. Проверьте доступ и состояние удалённой ветки."
};

async function withSiteLock(action) {
  try {
    fs.writeFileSync(lock, String(process.pid), { flag: "wx" });
  } catch (err) {
    if (err.code === "EEXIST") return { error: "Сайт уже обновляется. Повторите позже.", status: 409 };
    return { error: "Нет прав на запись в папку сайта.", status: 500 };
  }
  try {
    return await action();
  } finally {
    fs.unlinkSync(lock);
  }
}

async function publish(body, retry = false) {
  let temp, commit, stage = "source";
  try {
    if (retry) {
      if (!pendingPush()) return { error: "Нет коммита для отправки.", status: 409 };
      const saved = JSON.parse(read(pending));
      stage = "push";
      commit = saved.commit;
      return await push(commit, saved.branch);
    }
    const { pages, version } = snapshot();
    if (body?.version !== version) return { error: "Сайт уже изменён. Обновите страницу и проверьте правки.", status: 409 };
    const article = Object.hasOwn(body, "article") ? prepareArticle(body.article, pages) : null;
    if (article?.error) return article;
    if (article && body.changes) return { error: "Публикуйте статью отдельно от правок.", status: 400 };
    const changes = article ? {} : body.changes;
    const fields = new Set(Object.values(pages).flatMap(p => p.fields.map(f => f.id)));
    if (!changes || typeof changes !== "object" || Array.isArray(changes) || (!article && !Object.keys(changes).length) ||
      Object.entries(changes).some(([id, v]) => !fields.has(id) || typeof v !== "string" ||
        !v.trim() || v.length > 16000 || !/[\p{L}\p{N}]/u.test(v))) {
      return { error: "Проверьте длину текста и наличие букв или цифр.", status: 400 };
    }
    const newArticle = article && !article.editing ? article : null;
    if (article?.editing && digest(article.template) === pages[article.route].sourceHash) {
      return { error: "Нет изменений для сохранения.", status: 400 };
    }
    const files = article?.editing ? [article.file] : newArticle ? [article.file, pages["/blog"].file, "public/sitemap.xml"] :
      Object.values(pages).filter(page => page.fields.some(f =>
      Object.hasOwn(changes, f.id) && clean(f.value) !== clean(changes[f.id]))).map(p => p.file);
    if (!files.length) return { error: "Нет изменений для сохранения.", status: 400 };
    stage = "build";
    temp = fs.mkdtempSync(path.join(root, ".editor-build-"));
    const output = await build(temp, pages, changes, files, article);
    stage = "commit";
    const branch = await git("branch", "--show-current");
    if (!branch) throw Error("Выберите ветку Git для сохранения.");
    const remote = (await git("remote")).split("\n").includes("origin");
    commit = await commitSources(temp, files, newArticle);
    stage = "publish";
    fs.renameSync(output, active);
    if (newArticle) fs.renameSync(path.join(temp, "dist/sitemap.xml"), path.join(root, "jino/public_html/sitemap.xml"));
    if (!remote) return { commit, pushed: false };
    stage = "push";
    fs.writeFileSync(pending, JSON.stringify({ commit, branch }));
    return await push(commit, branch);
  } catch (err) {
    // Never send child process output, paths or remote URLs to the browser.
    console.error("Публикация:", stage, err.code || err.message);
    let message = err.constructor === Error && !err.code && !err.cmd ? err.message : errors[stage];
    if (err.code === "ENOENT" && err.path === "git") message = "На сервере не найден Git.";
    if (err.stderr?.includes("failed to sign")) message = "Git не смог подписать коммит. Проверьте настройки подписи на сервере.";
    if (err.stderr?.includes("not a git repository")) message = "В папке сайта не инициализирован Git.";
    if (err.stderr?.includes("non-fast-forward") || err.stderr?.includes("fetch first")) {
      message = "Сайт обновлён. Удалённая ветка содержит другие коммиты. Согласуйте историю Git перед повтором.";
    }
    return { error: message, stage, status: 500, commit };
  } finally {
    if (temp) fs.rmSync(temp, { recursive: true, force: true });
  }
}

module.exports = {
  snapshot, pendingPush, git, withSiteLock,
  publish: (body, retry) => withSiteLock(() => publish(body, retry))
};
