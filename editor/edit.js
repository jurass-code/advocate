"use strict";
const byId = id => document.getElementById(id);
const page = byId("page"), frame = byId("frame"), panel = byId("panel");
const text = byId("text"), preview = byId("preview"), publish = byId("publish");
const login = byId("login"), undo = byId("undo"), statusLine = byId("status");
const retry = byId("retry"), updateSite = byId("updateSite");
const discard = byId("discard"), discardPanel = byId("discardPanel");
const bannerDialog = byId("bannerDialog"), bannerForm = byId("bannerForm");
const changes = new Map(), historyStack = [];
let version, activeField, activeBanner, viewing = false, saving = false;

function showLogin(message = "") {
  byId("studio").hidden = true;
  byId("articleDialog").close();
  byId("entry").hidden = false;
  byId("error").textContent = message;
  login.querySelector("button").disabled = false;
}

async function request(path, body) {
  const response = await fetch("/edit/" + path, body ? {
    method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body)
  } : {});
  const data = await response.json().catch(() => { throw Error("Сервер не ответил. Проверьте состояние сайта перед повтором."); });
  if (!response.ok) {
    if (response.status === 401 && path !== "login") {
      showLogin("Для продолжения войдите снова.");
    }
    throw Object.assign(Error(data.message), { result: data });
  }
  return data;
}

function update() {
  page.disabled = preview.disabled = byId("logout").disabled = retry.disabled = saving;
  byId("newArticle").disabled = saving;
  const htmlButton = frame.contentDocument.querySelector(".edit-article-html");
  if (htmlButton) {
    htmlButton.hidden = viewing;
    htmlButton.disabled = saving;
  }
  statusLine.classList.remove("failed");
  updateSite.disabled = saving || changes.size > 0 || !retry.hidden;
  updateSite.title = changes.size ? "Сначала опубликуйте или отмените правки" :
    !retry.hidden ? "Сначала повторите пуш" : "Получить изменения из Git и пересобрать сайт";
  publish.disabled = discard.disabled = saving || !changes.size;
  undo.disabled = saving || !historyStack.length;
  statusLine.textContent = viewing ? "Предпросмотр с учётом ваших правок" :
    changes.size ? "Неопубликованные правки · " + changes.size :
    "Выберите страницу и нажмите на выделенный текст, чтобы его изменить.";
  for (const field of frame.contentDocument.querySelectorAll("[data-field]")) {
    const id = field.dataset.field;
    field.textContent = changes.get(id) ?? field.dataset.saved;
    field.classList.toggle("changed", changes.has(id));
    if (viewing) {
      field.removeAttribute("role");
      field.removeAttribute("tabindex");
    } else {
      field.tabIndex = 0;
      field.setAttribute("role", "button");
    }
  }
}

let notice;
function openPage() {
  frame.src = "/edit/preview?page=" + encodeURIComponent(page.value);
}
frame.addEventListener("load", () => {
  const doc = frame.contentDocument;
  if (doc.URL === "about:blank") return;
  if (!doc.querySelector("[data-field]")) {
    statusLine.textContent = "Не удалось открыть страницу. Проверьте вход.";
    start().catch(err => { statusLine.textContent = err.message; });
    return;
  }
  for (const field of doc.querySelectorAll("[data-field]")) field.dataset.saved = field.textContent;
  const articleBody = doc.querySelector(".article-body");
  if (page.value.startsWith("/blog/") && articleBody?.querySelector(":scope > .article-cta")) {
    const button = doc.createElement("button");
    button.type = "button";
    button.className = "edit-article-html";
    button.textContent = "Редактировать HTML";
    articleBody.before(button);
  }
  if (!viewing) doc.querySelectorAll("details").forEach(el => { el.open = true; });
  function select(event) {
    if (saving) {
      event.preventDefault();
      return;
    }
    if (event.target.closest(".edit-article-html") && !viewing) {
      event.preventDefault();
      const copy = articleBody.cloneNode(true);
      const banner = copy.querySelector(":scope > .article-cta");
      while (banner.nextSibling) banner.nextSibling.remove();
      banner.remove();
      for (const span of copy.querySelectorAll("[data-field]")) span.replaceWith(span.textContent);
      const html = copy.innerHTML.replace(/(<\/(?:p|h[2-6]|div|ul|ol|li|blockquote|table)>)/gi, "$1\n").trim();
      articleEditor.open(page.value, html);
      return;
    }
    const field = event.target.closest("[data-field]");
    const banner = event.target.closest(".article-cta");
    if (!viewing && banner?.querySelector(".open-modal-btn")) {
      const parts = [
        [banner.querySelector("h3 [data-field]"), bannerForm.elements.bannerTitle],
        [banner.querySelector("p [data-field]"), bannerForm.elements.bannerText],
        [banner.querySelector(".open-modal-btn [data-field]"), bannerForm.elements.bannerButton]
      ];
      if (parts.every(([part]) => part)) {
        event.preventDefault();
        activeBanner = parts;
        for (const [part, input] of parts) {
          input.value = part.textContent;
          input.setCustomValidity("");
        }
        bannerDialog.showModal();
        const selected = parts.find(([part]) => part.parentElement.contains(event.target));
        selected?.[1].focus();
        return;
      }
    }
    if (event.target.closest("a,button")) {
      event.preventDefault();
      if (!field || viewing) {
        const link = event.target.closest("a");
        const href = link?.getAttribute("href");
        if (href?.startsWith("#")) doc.getElementById(href.slice(1))?.scrollIntoView();
        else if ([...page.options].some(option => option.value === href)) {
          page.value = href;
          openPage();
        }
      }
    }
    if (!field || viewing) return;
    event.preventDefault();
    activeField = field;
    text.value = field.textContent;
    text.setCustomValidity("");
    panel.showModal();
    text.focus();
  }
  doc.addEventListener("click", select);
  doc.addEventListener("keydown", event => {
    if (event.key === "Enter" || event.key === " ") select(event);
  });
  update();
  if (notice) {
    statusLine.classList.toggle("failed", notice.failed);
    statusLine.textContent = notice.message;
    notice = null;
  }
});
page.onchange = openPage;
preview.onclick = () => {
  viewing = !viewing;
  preview.textContent = viewing ? "К правкам" : "Просмотр";
  preview.setAttribute("aria-pressed", String(viewing));
  update();
};
byId("cancel").onclick = () => panel.close();
byId("cancelBanner").onclick = () => bannerDialog.close();
function applyFields(entries) {
  const step = [];
  for (const [field, value] of entries) {
    if (value === field.textContent) continue;
    const { field: id, saved } = field.dataset;
    step.push({ id, previous: changes.get(id) });
    if (value === saved) changes.delete(id);
    else changes.set(id, value);
  }
  if (step.length) {
    historyStack.push(step);
    update();
  }
}
bannerForm.oninput = event => event.target.setCustomValidity("");
bannerForm.onsubmit = event => {
  event.preventDefault();
  for (const [, input] of activeBanner) {
    if (!/[\p{L}\p{N}]/u.test(input.value)) {
      input.setCustomValidity("Введите текст с буквами или цифрами.");
      input.reportValidity();
      return;
    }
  }
  applyFields(activeBanner.map(([part, input]) => [part, input.value.trim().replace(/\s+/g, " ")]));
  bannerDialog.close();
};
text.oninput = () => text.setCustomValidity("");
byId("change").onsubmit = event => {
  event.preventDefault();
  const value = text.value.trim();
  if (!value) {
    text.setCustomValidity("Введите текст.");
    text.reportValidity();
    return;
  }
  applyFields([[activeField, value]]);
  panel.close();
};
undo.onclick = () => {
  for (const { id, previous } of historyStack.pop()) {
    if (previous === undefined) changes.delete(id);
    else changes.set(id, previous);
  }
  update();
};
function clearDraft() {
  historyStack.length = 0;
  changes.clear();
}
discard.onclick = () => discardPanel.showModal();
byId("keepChanges").onclick = () => discardPanel.close();
byId("confirmDiscard").onclick = () => {
  discardPanel.close();
  clearDraft();
  update();
  statusLine.textContent = "Неопубликованные изменения отменены.";
  page.focus();
};
async function save(pushOnly, article) {
  saving = true;
  update();
  statusLine.textContent = pushOnly ? "Отправляю коммит…" : "Собираю сайт и сохраняю изменения в Git…";
  if (article) articleEditor.busy(true, statusLine.textContent);
  let message, failed = false, committed = false;
  try {
    const data = await request(pushOnly ? "push" : "publish", pushOnly ? {} : article ? { version, article } :
      { version, changes: Object.fromEntries(changes) });
    committed = !pushOnly;
    retry.hidden = true;
    message = "Коммит " + data.commit.slice(0, 8) + (data.pushed ?
      " отправлен в origin." : " сохранён локально. Пуш пропущен, origin не настроен.");
  } catch (err) {
    failed = true;
    const result = err.result;
    committed = !pushOnly && Boolean(result?.commit);
    const stages = { build: "Сборка", commit: "Коммит", publish: "Публикация", push: "Пуш", source: "Исходники" };
    message = [stages[result?.stage], result?.commit?.slice(0, 8), result?.message ||
      "Связь с сервером прервана. Проверьте состояние сайта перед повтором."].filter(Boolean).join(" · ");
    if (result?.stage === "push") retry.hidden = false;
  }
  saving = false;
  if (article) articleEditor.busy(false, message);
  if (committed) {
    clearDraft();
    if (article) articleEditor.reset();
    notice = { message, failed };
    try {
      await start(article ? article.editRoute || "/blog/" + article.slug : undefined);
      return;
    } catch {
      message += " Обновите страницу редактора.";
    }
  }
  update();
  statusLine.classList.toggle("failed", failed);
  statusLine.textContent = message;
}
const progress = {
  pull: "Получаю изменения из Git…",
  dependencies: "Устанавливаю зависимости…",
  build: "Собираю сайт…"
};
async function refreshSite(job) {
  if (saving || changes.size) return;
  saving = true;
  update();
  statusLine.textContent = progress.pull;
  let message, failed = false;
  try {
    if (!job) job = await request("update", {});
    while (job.running) {
      statusLine.textContent = progress[job.stage];
      await new Promise(resolve => setTimeout(resolve, 800));
      job = await request("update?id=" + encodeURIComponent(job.id));
    }
    if (job.error) {
      const stage = { pull: "Git pull", dependencies: "Зависимости", build: "Сборка" }[job.stage];
      throw Error([stage, job.commit?.slice(0, 8), job.error].filter(Boolean).join(" · "));
    }
    message = "Сайт обновлён. Коммит " + job.commit.slice(0, 8) + "." +
      (job.restart ? " Серверный код изменился. Перезапустите Node.js в панели хостинга." : "");
    notice = { message, failed: false };
    await start();
  } catch (err) {
    failed = true;
    notice = null;
    message = err instanceof TypeError ? "Связь с сервером прервана. Перезагрузите редактор для проверки обновления." : err.message;
  } finally {
    saving = false;
    update();
    statusLine.classList.toggle("failed", failed);
    statusLine.textContent = message;
  }
}
updateSite.onclick = () => refreshSite();
publish.onclick = () => save(false);
retry.onclick = () => save(true);
window.addEventListener("beforeunload", event => {
  if (changes.size || articleEditor.dirty) {
    event.preventDefault();
    event.returnValue = true;
  }
});
byId("logout").onclick = async () => {
  if ((changes.size || articleEditor.dirty) && !confirm("Выйти без публикации изменений?")) return;
  try {
    await request("logout", {});
    clearDraft();
    location.reload();
  } catch (err) { statusLine.textContent = err.message; }
};
async function start(selected) {
  const data = await request("pages");
  if (data.signedIn === false) {
    showLogin();
    return;
  }
  if (!changes.size && !articleEditor.dirty) version = data.version;
  articleEditor.configure(data.categories);
  retry.hidden = !data.pending;
  if (data.pending && !notice) {
    notice = { failed: true, message: "Коммит " + data.pending.slice(0, 8) + " ожидает отправки в origin." };
  }
  const previous = selected || page.value || "/";
  const priority = ["/", "/services", "/about", "/blog", "/404"];
  const rank = path => priority.includes(path) ? priority.indexOf(path) : priority.length;
  data.pages.sort((a, b) => rank(a.path) - rank(b.path) || a.title.localeCompare(b.title, "ru"));
  page.replaceChildren(...data.pages.map(item => new Option(item.title, item.path)));
  page.value = data.pages.some(item => item.path === previous) ? previous : "/";
  byId("entry").hidden = true;
  byId("studio").hidden = false;
  openPage();
  if (data.update && !saving) refreshSite(data.update);
}
login.onsubmit = async event => {
  event.preventDefault();
  login.querySelector("button").disabled = true;
  try {
    await request("login", { password: byId("password").value });
    await start();
    articleEditor.resume();
  } catch (err) { byId("error").textContent = err.message; }
  finally {
    byId("password").value = "";
    login.querySelector("button").disabled = false;
  }
};
document.addEventListener("DOMContentLoaded", () => start().catch(err => {
  byId("error").textContent = err.message;
  login.querySelector("button").disabled = false;
}));
