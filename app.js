// Frontend entry point for Jino. The feedback API runs independently in server.js.
const { snapshot, publish, pendingPush } = require("./scripts/publish");
const updateSite = require("./scripts/update-site");
const { categories, prepareArticle, renderPreview } = require("./scripts/article");
const { canonical, siteOrigin, editorRequestError } = require("./scripts/editor-origin");
const http = require("node:http");
const fs = require("node:fs");
const path = require("node:path");
const os = require("node:os");
const crypto = require("node:crypto");
const scrypt = require("node:util").promisify(crypto.scrypt);
const dataDir = process.env.EDITOR_DATA_DIR || path.join(os.homedir(), ".advocate-letyagina-editor");
const passwordFile = path.join(dataDir, "password.json");
const pathFile = path.join(dataDir, "editor-path.json");
const local = process.argv.includes("--local");
const random = () => crypto.randomBytes(32).toString("hex");
const read = file => JSON.parse(fs.readFileSync(file, "utf8"));

function write(file, data) {
  fs.mkdirSync(dataDir, { recursive: true, mode: 0o700 });
  const temp = file + "." + random();
  fs.writeFileSync(temp, JSON.stringify(data, null, 2), { mode: 0o600, flag: "wx" });
  fs.renameSync(temp, file);
}

// Only the setup commands create an address. Site builds never need to know it.
function editorPath(rotate = false) {
  if (rotate || !fs.existsSync(pathFile)) {
    write(pathFile, { path: "/" + crypto.randomBytes(16).toString("hex") + "/" });
  }
  const address = read(pathFile).path;
  if (!/^\/[a-f0-9]{32}\/$/.test(address)) throw Error("Проверьте файл editor-path.json.");
  return address;
}

async function setPassword() {
  const { createInterface } = require("node:readline/promises");
  const input = createInterface({ input: process.stdin, terminal: true, output: new (require("node:stream").Writable)({
    write(chunk, enc, done) { done(); }
  }) });
  try {
    process.stdout.write("Новый пароль (не менее 12 символов, ввод скрыт) ");
    const password = await input.question("");
    process.stdout.write("\nПовторите пароль ");
    const repeat = await input.question("");
    if (password !== repeat || password.trim().length < 12 || password.length > 256) {
      throw Error("Пароли должны совпадать и содержать от 12 до 256 символов.");
    }
    const salt = random();
    write(passwordFile, { salt, hash: (await scrypt(password, salt, 64)).toString("hex") });
    console.log("\nПароль сохранён. Адрес редактора " + editorPath());
  } finally {
    input.close();
  }
}

const escape = value => value.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");
function withoutScripts(html) {
  return html.replace(/<script\b[^>]*>[\s\S]*?<\/script>|<noscript>[\s\S]*?<\/noscript>/gi, "");
}
function preview(page) {
  let html = "", cursor = 0;
  for (const { id, start, end, value } of page.fields) {
    html += page.html.slice(cursor, start);
    html += '<span data-field="' + id + '">' + escape(value) + '</span>';
    cursor = end;
  }
  html += page.html.slice(cursor);
  return withoutScripts(html)
    .replace("</head>", '<link rel="stylesheet" href="edit.css?preview"></head>');
}

const mime = {
  ".js": "text/javascript", ".css": "text/css", ".json": "application/json",
  ".xml": "application/xml", ".txt": "text/plain", ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg", ".webp": "image/webp", ".svg": "image/svg+xml",
  ".png": "image/png", ".ico": "image/x-icon", ".pdf": "application/pdf",
  ".docx": "application/vnd.openxmlformats-officedocument.wordprocessingml.document"
};

function createApp(root) {
  let cached, inode;
  function current() {
    const stat = fs.statSync(path.join(root, "pages.json"));
    if (!cached || inode !== stat.ino) {
      cached = snapshot();
      inode = stat.ino;
    }
    return cached;
  }
  let editor, assetInode, job;
  const assets = new Map();
  function indexAssets(dir, prefix) {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const file = path.join(dir, entry.name);
      const url = prefix + "/" + entry.name;
      if (entry.isDirectory()) indexAssets(file, url);
      else if (entry.isFile()) assets.set(url.normalize(), file);
    }
  }
  function refreshAssets() {
    const dir = path.join(root, "public_html");
    const stat = fs.statSync(dir);
    if (assetInode === stat.ino) return;
    editor = fs.readFileSync(path.join(root, "edit.html"));
    assets.clear();
    indexAssets(dir, "");
    assetInode = stat.ino;
  }
  const sessions = new Map();
  let attempts = [];
  const ttl = 4 * 60 * 60 * 1000;

  async function handle(req, res) {
    const url = new URL(req.url, "http://localhost");
    const route = decodeURIComponent(url.pathname).normalize();
    const get = ["GET", "HEAD"].includes(req.method);
    const send = (status, body, type = "text/html; charset=utf-8") => {
      res.writeHead(status, { "Content-Type": type });
      res.end(body);
    };
    const json = (status, data) => send(status, JSON.stringify(data), "application/json");
    const fail = (status, message) => json(status, { message });
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader("Referrer-Policy", "strict-origin-when-cross-origin");
    res.setHeader("X-Frame-Options", "SAMEORIGIN");
    res.setHeader("Cache-Control", "no-cache");
    if (!local) {
      res.setHeader("Strict-Transport-Security", "max-age=31536000; includeSubDomains");
      if (req.headers["x-forwarded-proto"] === "http" || req.headers.host?.startsWith("www.")) {
        const target = siteOrigin(req.headers.host, false) || canonical;
        res.writeHead(308, { Location: target + url.pathname + url.search });
        return res.end();
      }
    }
    if (get) refreshAssets();
    if (get && assets.has(route)) {
      const file = assets.get(route);
      res.setHeader("Content-Type", mime[path.extname(file).toLowerCase()] || "application/octet-stream");
      return fs.createReadStream(file).on("error", () => res.destroy()).pipe(res);
    }
    const candidate = route.match(/^\/[a-f0-9]{32}(?=\/|$)/)?.[0];
    if (candidate && fs.existsSync(pathFile) && candidate + "/" === read(pathFile).path) {
      const base = candidate + "/";
      const action = route.slice(base.length);
      res.setHeader("Cache-Control", "no-store");
      res.setHeader("Referrer-Policy", "origin");
      res.setHeader("X-Robots-Tag", "noindex, nofollow");
      res.setHeader("Content-Security-Policy", "default-src 'self'; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com https://cdnjs.cloudflare.com; font-src 'self' https://fonts.gstatic.com https://cdnjs.cloudflare.com; img-src 'self' data: https:; frame-ancestors 'self'; base-uri 'none'; form-action 'self'");
      if (get && route === candidate) {
        res.writeHead(308, { Location: base });
        return res.end();
      }
      if (get && !action) return send(200, editor);
      if (get && ["edit.css", "edit.js", "article.js"].includes(action)) {
        return send(200, fs.readFileSync(path.join(root, action)), mime[path.extname(action)]);
      }
      if (!fs.existsSync(passwordFile)) return fail(503, "Редактор не настроен. Задайте пароль на сервере.");
      const credentials = read(passwordFile);
      const now = Date.now();
      for (const [key, session] of sessions) {
        if (session.expires <= now || session.salt !== credentials.salt || session.base !== base) sessions.delete(key);
      }
      const token = req.headers.cookie?.match(/(?:^|;\s*)editor=([a-f0-9]{64})(?:;|$)/)?.[1];
      const cookie = (value, age) => res.setHeader("Set-Cookie",
        "editor=" + value + "; Path=" + base + "; HttpOnly; SameSite=Strict; Max-Age=" + age + (local ? "" : "; Secure"));
      const login = action === "login";
      if (!login && !sessions.has(token)) {
        if (get && action === "pages") return json(200, { signedIn: false });
        return fail(401, "Войдите в редактор.");
      }
      if (get && action === "pages") {
        const { version, pages } = current();
        const list = Object.entries(pages).map(([path, page]) => ({ path, title: page.title }));
        return json(200, { version, pages: list, categories, pending: pendingPush(), update: job?.running ? job : null });
      }
      if (get && action === "update") {
        if (!job || job.id !== url.searchParams.get("id")) return fail(404, "Статус обновления недоступен. Перезагрузите редактор.");
        return json(200, job);
      }
      if (get && action === "preview") {
        const page = current().pages[url.searchParams.get("page")];
        if (!page?.fields) return fail(404, "Страница не найдена.");
        return send(200, preview(page));
      }
      const rejected = editorRequestError(req.method, req.headers, local);
      if (rejected) return fail(...rejected);
      let raw = "";
      req.setEncoding("utf8");
      for await (const chunk of req) {
        raw += chunk;
        if (raw.length > 200000) return fail(413, "Слишком много изменений за один раз.");
      }
      let body;
      try { body = JSON.parse(raw); } catch { return fail(400, "Ошибка формата."); }
      if (login) {
        attempts = attempts.filter(time => time > now - 60000);
        if (attempts.length >= 6) return fail(429, "Повторите вход через минуту.");
        attempts.push(now);
        const password = body?.password;
        if (typeof password !== "string" || password.length > 256 ||
          !crypto.timingSafeEqual(await scrypt(password, credentials.salt, 64), Buffer.from(credentials.hash, "hex"))) {
          return fail(401, "Неверный пароль.");
        }
        const key = random();
        sessions.set(key, { expires: now + ttl, salt: credentials.salt, base });
        cookie(key, ttl / 1000);
        return json(200, { ok: true });
      }
      if (action === "article-preview") {
        const { pages, version } = current();
        if (body?.version !== version) return fail(409, "Сайт изменился. Проверьте актуальность черновика.");
        const article = prepareArticle(body.article, pages);
        if (article.error) return fail(article.status, article.error);
        try {
          const { html, blog, card } = renderPreview(article);
          return json(200, { html: withoutScripts(html), blog: withoutScripts(blog), card });
        } catch {
          return fail(500, "Не удалось собрать предпросмотр. Проверьте текст и шаблон статьи.");
        }
      }
      if (action === "logout") {
        sessions.delete(token);
        cookie("", 0);
        return json(200, { ok: true });
      }
      if (action === "update") {
        if (job?.running) return json(202, job);
        // Do not hold the HTTP request open while Git and npm run on the hosting server.
        job = { id: random(), running: true, stage: "pull" };
        updateSite(stage => { job.stage = stage; })
          .then(result => Object.assign(job, result))
          .catch(() => { job.error = "Не удалось завершить обновление. Проверьте журнал сервера."; })
          .finally(() => { job.running = false; });
        return json(202, job);
      }
      if (action === "publish" || action === "push") {
        const result = await publish(body, action === "push");
        return json(result.status || 200, { ...result, message: result.error });
      }
      return fail(404, "Нет такого действия.");
    }
    res.setHeader("Content-Security-Policy", "default-src 'self'; script-src 'self' 'unsafe-inline' https://mc.yandex.ru https://yandex.ru https://cdnjs.cloudflare.com; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com https://cdnjs.cloudflare.com; font-src 'self' https://fonts.gstatic.com https://cdnjs.cloudflare.com; img-src 'self' data: https:; connect-src 'self' https://mc.yandex.ru https://api.advocate-letyagina.ru; frame-src https://mc.yandex.ru; object-src 'none'; base-uri 'self'; form-action 'self'; frame-ancestors 'self'");
    res.setHeader("Permissions-Policy", "geolocation=(), microphone=(), camera=(), payment=(), usb=()");
    if (!get && (candidate || /^\/edit(?:\/|$)/.test(route))) return fail(404, "Страница не найдена.");
    if (!get) return fail(405, "Метод не поддерживается.");
    const clean = route.replace(/\/$/, "").replace(/\.html?$/, "").replace(/^\/index$/, "") || "/";
    const { pages } = current();
    if (clean !== route && pages[clean]) {
      res.writeHead(301, { Location: clean + url.search });
      return res.end();
    }
    const found = Boolean(pages[clean]) && clean !== "/404";
    const page = pages[clean] || pages["/404"];
    send(found ? 200 : 404, page.html);
  }
  return http.createServer((req, res) => handle(req, res).catch(err => {
    if (!res.headersSent) res.writeHead(err instanceof URIError ? 400 : 500);
    res.end("Ошибка обработки запроса");
    if (!(err instanceof URIError)) console.error(err.message);
  }));
}

if (process.argv[2] === "editor-path") {
  console.log(editorPath(process.argv[3] === "--rotate"));
} else if (process.argv[2] === "password") {
  setPassword().catch(err => { console.error(err.message); process.exitCode = 1; });
} else {
  const root = path.join(__dirname, "jino");
  const server = createApp(root);
  if (local) server.listen(Number(process.env.PORT || 3000), "127.0.0.1", () => {
    const port = server.address().port;
    if (process.send) process.send(port);
    else console.log("http://127.0.0.1:" + port + editorPath());
  });
  else if (process.env.PORT) server.listen(Number(process.env.PORT));
  else server.listen(); // Jino Passenger assigns the listening socket.
}
