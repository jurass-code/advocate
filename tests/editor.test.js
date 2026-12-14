const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const os = require("node:os");
const crypto = require("node:crypto");
const { execFileSync, fork } = require("node:child_process");
const { once } = require("node:events");
const pages = require("../jino/pages.json");
const pug = require("pug");
const { rewrite } = require("../scripts/editor-source");

test("Все статьи связаны с карточками, исходная разметка не меняется", () => {
  for (const [route, page] of Object.entries(pages)) {
    assert.ok(page.title && page.fields.length, route);
    if (route.startsWith("/blog/")) {
      assert.ok(pages["/blog"].fields.some(f => f.id === page.headline), route);
    }
    for (const match of page.html.matchAll(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/g)) {
      JSON.parse(match[1]);
    }
  }
});

test("Каждый фрагмент в редакторе связан с текстом в Pug", () => {
  for (const [route, page] of Object.entries(pages)) {
    const filename = path.resolve(__dirname, "..", page.file);
    const changes = Object.fromEntries(page.fields.map((field, i) => [field.id, "Фрагмент_" + i + "_конец"]));
    const source = rewrite(page, fs.readFileSync(filename, "utf8"), changes);
    const html = pug.render(source, { filename, basePath: "/", activePage: "index" });
    const main = html.slice(html.indexOf("<main"));
    const actual = [...main.matchAll(/Фрагмент_(\d+)_конец/g)].map(match => Number(match[1]));
    assert.deepEqual(actual, page.fields.map((_, i) => i), route);
    for (const block of html.matchAll(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/g)) {
      JSON.parse(block[1]);
    }
  }
});

test("Вход, публикация, перезапуск и выход", { timeout: 120000 }, async t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "jino-test-"));
  const repo = path.join(dir, "site");
  const remote = path.join(dir, "origin.git");
  const git = (...args) => execFileSync("git", args, { cwd: repo, encoding: "utf8" }).trim();
  fs.mkdirSync(repo);
  // Start from versioned sources only, as on the hosting server.
  const root = path.resolve(__dirname, "..");
  const files = execFileSync("git", ["ls-files", "-z", "--", ".gitignore", "app.js", "build.js",
    "package.json", "package-lock.json", "scripts", "templates", "public", "editor"],
    { cwd: root, encoding: "utf8" }).split("\0").filter(Boolean);
  for (const file of files) {
    const destination = path.join(repo, file);
    fs.mkdirSync(path.dirname(destination), { recursive: true });
    fs.copyFileSync(path.join(root, file), destination);
  }
  fs.symlinkSync(path.resolve(__dirname, "../node_modules"), path.join(repo, "node_modules"), "dir");
  git("init", "-q", "-b", "main");
  git("config", "user.name", "Local test");
  git("config", "user.email", "test@example.org");
  git("config", "commit.gpgsign", "false");
  git("add", ".");
  git("commit", "-qm", "Initial");
  const initial = git("rev-parse", "HEAD");
  const removed = path.join(repo, "templates/pages/retired.pug");
  fs.copyFileSync(path.join(repo, "templates/pages/404.pug"), removed);
  execFileSync(process.execPath, ["build.js", "--html-only"], { cwd: repo });
  fs.unlinkSync(removed);
  execFileSync("npm", ["run", "build:jino"], { cwd: repo });
  assert.equal(fs.existsSync(path.join(repo, "dist/retired.html")), false);
  assert.equal(git("status", "--porcelain"), "");

  const live = path.join(repo, "jino/pages.json");
  const before = fs.readFileSync(live, "utf8");
  const form = path.join(repo, "editor/edit.pug");
  fs.renameSync(form, form + ".hold");
  assert.throws(() => execFileSync(process.execPath, ["scripts/build-jino.js"], { cwd: repo, stdio: "pipe" }));
  fs.renameSync(form + ".hold", form);
  assert.ok(fs.readFileSync(live, "utf8") === before);
  const password = crypto.randomUUID();
  const salt = crypto.randomUUID();
  const hash = crypto.scryptSync(password, salt, 64).toString("hex");
  fs.writeFileSync(path.join(dir, "password.json"), JSON.stringify({ salt, hash }));
  let app, origin, cookie = "";
  async function start() {
    app = fork(path.join(repo, "app.js"), ["--local"], {
      cwd: repo,
      env: { ...process.env, EDITOR_DATA_DIR: dir, PORT: "0" }
    });
    const [port] = await Promise.race([
      once(app, "message"),
      once(app, "exit").then(() => { throw Error("Сервер не запустился"); })
    ]);
    origin = "http://127.0.0.1:" + port;
  }
  async function stop() {
    if (app?.exitCode === null && !app.killed) {
      const done = once(app, "exit");
      app.kill();
      await done;
    }
  }
  t.after(async () => {
    await stop();
    fs.rmSync(dir, { recursive: true, force: true });
  });
  const get = route => fetch(origin + route, { headers: { cookie }, redirect: "manual" });
  const post = (action, body) => fetch(origin + "/edit/" + action, {
    method: "POST", headers: { origin, cookie, "Content-Type": "application/json" },
    body: JSON.stringify(body)
  });
  await start();
  const edit = await get("/edit");
  assert.equal(edit.status, 200);
  assert.match(edit.headers.get("X-Robots-Tag"), /noindex/);
  assert.match(await edit.text(), /Обновить сайт/);
  assert.equal((await post("update", {})).status, 401);
  assert.equal((await get("/edit/update")).status, 401);
  assert.equal((await get("/services.html")).status, 301);
  assert.equal((await get("/missing-page")).status, 404);
  assert.equal((await get("/styles.css")).status, 200);
  assert.equal((await post("publish", {})).status, 401);
  assert.equal((await post("login", { password: "Неверный пароль" })).status, 401);
  const login = await post("login", { password });
  assert.equal(login.status, 200);
  cookie = login.headers.get("set-cookie").split(";")[0];
  async function waitForUpdate(job) {
    while (job.running) {
      await new Promise(resolve => setTimeout(resolve, 100));
      job = await (await get("/edit/update?id=" + job.id)).json();
    }
    return job;
  }
  const update = async () => waitForUpdate(await (await post("update", {})).json());
  const missing = await update();
  assert.equal(missing.stage, "pull");
  assert.match(missing.error, /origin/);
  const state = await (await get("/edit/pages")).json();
  assert.equal(state.pages.length, Object.keys(pages).length);
  for (const { path: route } of state.pages) {
    const page = await (await get(route)).text();
    assert.equal(page === pages[route].html, true, route);
    const preview = await (await get("/edit/preview?page=" + encodeURIComponent(route))).text();
    assert.ok(preview.includes("data-field=") && !preview.includes("<script"), route);
  }
  const article = Object.keys(pages).find(key => key.startsWith("/blog/"));
  const price = pages["/services"].fields.find(field => field.priceGroup);
  const changes = {
    [pages[article].headline]: "Тестовое название статьи",
    [pages["/"].faq[0].answer[0]]: "Первый абзац <текста> & цитата",
    [price.id]: "от 4 000 до 5 000 ₽"
  };
  const version = state.version;
  const run = async (version, changes) => {
    const response = await post("publish", { version, changes });
    return { status: response.status, ...await response.json() };
  };
  const template = path.join(repo, "templates/pages/index.pug");
  const original = fs.readFileSync(template, "utf8");
  const build = path.join(repo, "build.js");
  const script = fs.readFileSync(build, "utf8");
  fs.writeFileSync(build, "process.exit(1)");
  assert.equal((await run(version, changes)).stage, "build");
  assert.equal(git("rev-parse", "HEAD"), initial);
  fs.writeFileSync(build, script);
  const hook = path.join(repo, ".git/hooks/pre-commit");
  fs.writeFileSync(hook, "#!/bin/sh\nexit 1\n", { mode: 0o700 });
  const failure = await run(version, changes);
  assert.equal(failure.stage, "commit", JSON.stringify(failure));
  assert.equal(fs.readFileSync(template, "utf8"), original);
  assert.equal(await (await get("/")).text() === pages["/"].html, true);
  fs.unlinkSync(hook);
  const css = path.join(repo, "editor/edit.css");
  const originalCss = fs.readFileSync(css, "utf8");
  fs.appendFileSync(css, "\n");
  git("add", "editor/edit.css");
  const result = await run(version, changes);
  assert.equal(result.status, 200, JSON.stringify(result));
  assert.equal(result.pushed, false);
  assert.equal(result.commit, git("rev-parse", "HEAD"));
  assert.equal(git("diff", "--cached", "--name-only"), "editor/edit.css");
  assert.match(git("show", "HEAD:templates/pages/index.pug"), /Первый абзац/);
  assert.match(git("show", "HEAD:templates/pages/blog.pug"), /Тестовое название статьи/);
  assert.match(git("show", "HEAD:templates/pages/services.pug"), /от 4 000 до 5 000 ₽/);
  assert.equal((await post("publish", { version, changes })).status, 409);
  git("remote", "add", "origin", remote);
  const version2 = (await (await get("/edit/pages")).json()).version;
  const failedPush = await run(version2, { [pages[article].headline]: "Проверка отправки" });
  assert.equal(failedPush.stage, "push", JSON.stringify(failedPush));
  assert.equal(failedPush.commit, git("rev-parse", "HEAD"));
  assert.equal((await (await get("/edit/pages")).json()).pending, failedPush.commit);
  assert.match((await update()).error, /Повторить пуш/);
  git("init", "-q", "--bare", "-b", "main", remote);
  assert.equal((await post("push", {})).status, 200);
  assert.equal(git("--git-dir=" + remote, "rev-parse", "main"), failedPush.commit);
  const version3 = (await (await get("/edit/pages")).json()).version;
  const sent = await run(version3, { [pages[article].headline]: "Тестовое название статьи" });
  assert.equal(sent.pushed, true, JSON.stringify(sent));
  assert.equal(git("--git-dir=" + remote, "rev-parse", "main"), sent.commit);
  assert.match((await update()).error, /незакоммиченные/);
  fs.writeFileSync(css, originalCss);
  git("add", "editor/edit.css");
  git("remote", "set-url", "origin", path.join(dir, "absent.git"));
  const unreachable = await update();
  assert.equal(unreachable.stage, "pull");
  assert.match(unreachable.error, /origin/);
  assert.ok(!unreachable.error.includes(dir));
  assert.equal(git("rev-parse", "HEAD"), sent.commit);
  git("remote", "set-url", "origin", remote);
  const publisher = path.join(dir, "publisher");
  git("clone", "-q", "--no-hardlinks", remote, publisher);
  const upstream = (...args) => git("-C", publisher, ...args);
  function sendChanges() {
    upstream("add", "templates", "editor", "public");
    upstream("-c", "user.name=Test", "-c", "user.email=test@example.org",
      "-c", "commit.gpgsign=false", "commit", "-qm", "Update from developer");
    upstream("push", "-q", "origin", "main");
    return upstream("rev-parse", "HEAD");
  }
  const source = path.join(publisher, "templates/pages/about.pug");
  const about = fs.readFileSync(source, "utf8");
  fs.writeFileSync(source, about + "\nblock content\n  p(\n");
  const broken = sendChanges();
  const oldSite = fs.readFileSync(live, "utf8");
  const failureInfo = await update();
  assert.equal(failureInfo.stage, "build");
  assert.equal(failureInfo.commit, broken);
  assert.match(failureInfo.error, /about.pug/);
  assert.ok(!failureInfo.error.includes(dir));
  assert.ok(fs.readFileSync(live, "utf8") === oldSite);

  fs.writeFileSync(source, about.replace("Принципы работы", "Обновление через Git"));
  fs.writeFileSync(path.join(publisher, "public/new.css"), "body { margin: 0 }");
  fs.appendFileSync(path.join(publisher, "editor/edit.pug"), "\n    p Новая версия редактора\n");
  const expected = sendChanges();
  const job = await (await post("update", {})).json();
  assert.ok(job.running);
  assert.equal((await post("update", {})).status, 202);
  assert.equal((await post("publish", {})).status, 409);
  const completed = await waitForUpdate(job);
  assert.equal(completed.error, undefined);
  assert.equal(completed.commit, expected);
  assert.equal(completed.restart, false);
  assert.equal(git("rev-parse", "HEAD"), expected);
  assert.match(await (await get("/about")).text(), /Обновление через Git/);
  assert.match(await (await get("/edit")).text(), /Новая версия редактора/);
  assert.equal((await get("/new.css")).status, 200);
  assert.equal(git("status", "--porcelain"), "");
  assert.equal((await post("logout", {})).status, 200);
  assert.equal((await get("/edit/preview?page=/")).status, 401);
  await stop();
  await start();
  const home = await (await get("/")).text();
  assert.match(home, /Первый абзац &lt;текста&gt; &amp; цитата/);
  const schemas = html => [...html.matchAll(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/g)].map(m => JSON.parse(m[1]));
  assert.match(schemas(home).find(s => s["@type"] === "FAQPage").mainEntity[0].acceptedAnswer.text, /Первый абзац <текста>/);
  const articleHtml = await (await get(article)).text();
  assert.match(articleHtml, /<h1>Тестовое название статьи<\/h1>/);
  assert.equal(schemas(articleHtml)[0].headline, "Тестовое название статьи");
  assert.match(await (await get("/blog")).text(), /Тестовое название статьи/);
  assert.match(await (await get("/services")).text(), /от 4 000 до 5 000 ₽/);
});
