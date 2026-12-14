const fs = require("node:fs");
const path = require("node:path");
const exec = require("node:util").promisify(require("node:child_process").execFile);
const { digest } = require("./editor-source");
const { git, pendingPush, withSiteLock } = require("./publish");

const root = path.resolve(__dirname, "..");
const read = file => fs.readFileSync(path.join(root, file), "utf8");
const fingerprint = files => digest(files.map(read).join("\n"));
const manifests = ["package.json", "package-lock.json"];
const serverFiles = ["app.js", "scripts/update-site.js", "scripts/publish.js", "scripts/editor-source.js",
  "scripts/editor-origin.js", "scripts/article.js", "scripts/article-html.js", ...manifests];
const runningCode = fingerprint(serverFiles);

function describeError(stage, err) {
  const output = err.stderr || "";
  if (err.killed) return "Превышено время ожидания. Проверьте состояние сайта перед повтором.";
  if (err.code === "ENOENT" && ["git", "npm"].includes(err.path)) return "На сервере не найден " + err.path + ".";
  if (stage === "pull") {
    if (/fast-forward|divergent branches/i.test(output)) return "Ветки разошлись. Согласуйте историю Git на сервере.";
    if (/couldn't find remote ref/i.test(output)) return "В origin отсутствует текущая ветка.";
    if (/not a git repository/i.test(output) && !/remote repository/i.test(output)) return "В папке сайта не найден репозиторий Git.";
    if (/would be overwritten/i.test(output)) return "Локальные файлы мешают обновлению. Проверьте git status на сервере.";
    return "Не удалось получить изменения из origin. Проверьте подключение и права доступа к репозиторию.";
  }
  if (stage === "dependencies") return "Не удалось установить зависимости. Проверьте npm и соответствие package-lock.json.";
  // Show a template name and line when possible, without returning the process log or remote URL.
  const source = output.match(/(?:templates\/)?(?:pages|blog|partials)\/[a-z0-9-]+\.pug(?::\d+)?/i);
  return (source ? "Ошибка в " + source[0] + ". " : "Не удалось собрать сайт. ") +
    "Проверьте сборку на сервере. Посетители видят предыдущую версию.";
}

async function update(report) {
  let stage = "pull", commit;
  const setStage = name => { stage = name; report(name); };
  try {
    if (pendingPush()) return { error: "Сначала отправьте сохранённый коммит кнопкой «Повторить пуш»." };
    if (!(await git("remote")).split("\n").includes("origin")) return { error: "На сервере не настроен origin." };
    const branch = await git("branch", "--show-current");
    if (!branch) return { error: "На сервере не выбрана ветка Git." };
    if (await git("status", "--porcelain", "--untracked-files=no")) {
      return { error: "В репозитории есть незакоммиченные изменения. Проверьте git status на сервере." };
    }
    await git("pull", "--ff-only", "--no-rebase", "origin", "refs/heads/" + branch);
    commit = await git("rev-parse", "HEAD");
    const opts = { cwd: root, timeout: 120000, maxBuffer: 2 * 1024 * 1024 };
    // Compare to the last successful build, so a failed install is retried even when HEAD hasn't moved.
    const stamp = "jino/dependencies.sha256";
    if (!fs.existsSync(path.join(root, stamp)) || read(stamp) !== fingerprint(manifests)) {
      setStage("dependencies");
      await exec("npm", ["ci", "--include=dev", "--no-fund", "--no-audit"], opts);
    }
    setStage("build");
    const restart = runningCode !== fingerprint(serverFiles);
    await exec("npm", ["run", "build:jino"], opts);
    return { commit, restart };
  } catch (err) {
    console.error("Обновление сайта:", stage, err.code);
    return { stage, commit, error: describeError(stage, err) };
  }
}

module.exports = report => withSiteLock(() => update(report));
