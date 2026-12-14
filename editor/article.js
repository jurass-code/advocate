"use strict";
const articleEditor = (() => {
  const dialog = byId("articleDialog"), form = byId("articleForm"), fields = byId("articleFields");
  const body = byId("postBody"), title = byId("postTitle"), category = byId("postCategory");
  const slug = byId("postSlug"), seoTitle = byId("postSeoTitle"), description = byId("postDescription");
  const keywords = byId("postKeywords"), review = byId("articleReview"), articleStatus = byId("articleStatus");
  const excerpt = byId("postExcerpt"), workspace = byId("articleWorkspace"), blogFrame = byId("blogFrame");
  const viewArticle = byId("viewArticle"), viewBlog = byId("viewBlog");
  const format = byId("postFormat"), help = byId("postHelp");
  const textHelp = help.textContent, textPlaceholder = body.placeholder;
  const defaults = new Set([slug, seoTitle, description, excerpt, keywords, category]);
  const manual = new Set();
  let draft, editRoute, originalBody, dirty = false, waiting = false, scroll = 0;

  function configure(categories) {
    if (category.options.length) return;
    category.replaceChildren(...Object.entries(categories).map(([id, item]) => new Option(item.label, id)));
  }
  function suggestCategory(content) {
    if (/коап|гибдд|административн|штраф/i.test(content)) return "admin";
    if (/уголовн|задержан|обыск|следовател|сизо|допрос|ук рф/i.test(content)) return "criminal";
    if (/алимент|супруг|брак|семейн|развод|родительск|ск рф/i.test(content)) return "family";
    if (/потребител|товар|возврат|сертификат|страховк/i.test(content)) return "consumer";
    if (/новост|новый закон|изменения в закон/i.test(content)) return "news";
    return "misc";
  }
  function address(value) {
    const translit = "a b v g d e yo zh z i y k l m n o p r s t u f h ts ch sh sch _ y _ e yu ya".split(" ");
    return value.toLowerCase().replace(/[а-яё]/g, c => {
      const letter = translit["абвгдеёжзийклмнопрстуфхцчшщъыьэюя".indexOf(c)];
      return letter === "_" ? "" : letter;
    }).replace(/[^a-z0-9]+/g, "-").slice(0, 100).replace(/^-|-$/g, "");
  }
  function shorten(value, limit) {
    if (value.length <= limit) return value;
    const start = value.slice(0, limit - 1);
    const space = start.lastIndexOf(" ");
    return (space > limit * .8 ? start.slice(0, space) : start).trimEnd() + "…";
  }
  function readContent() {
    if (format.value !== "html") return {
      content: body.value.replace(/^\s*(?:###?|>|-)\s+/gm, "").trim().replace(/\s+/g, " "),
      subheads: Array.from(body.value.matchAll(/^###?[ \t]+(.+)$/gm), m => m[1].trim()).slice(0, 3)
    };
    const template = document.createElement("template");
    template.innerHTML = body.value;
    const fragment = template.content;
    fragment.querySelectorAll("script,style").forEach(node => node.remove());
    const subheads = Array.from(fragment.querySelectorAll("h2,h3")).slice(0, 3).map(node => node.textContent.trim());
    fragment.querySelectorAll("p,div,li,h2,h3,h4,h5,h6,blockquote,br,td,th").forEach(node => node.after(" "));
    return { content: fragment.textContent.trim().replace(/\s+/g, " "), subheads };
  }
  function sync() {
    const html = format.value === "html";
    byId("textTools").hidden = html;
    byId("htmlTools").hidden = !html;
    body.classList.toggle("html-source", html);
    body.spellcheck = !html;
    body.placeholder = html ? "<h2>Подзаголовок</h2>\n<p>Текст с <strong>выделением</strong>.</p>" : textPlaceholder;
    help.textContent = html ? "Вставьте HTML статьи без тегов страницы, скриптов и стилей. Выделите текст для форматирования." : textHelp;
    const heading = title.value.trim().replace(/\s+/g, " ");
    const { content, subheads } = readContent();
    const words = content ? content.split(" ").length : 0;
    byId("readTime").textContent = words ? Math.max(1, Math.round(words / 250)) + " мин чтения" : "";
    if (editRoute) return;
    const suggest = (input, value) => { if (!manual.has(input)) input.value = value; };
    suggest(category, suggestCategory(heading + " " + content));
    suggest(slug, address(heading));
    suggest(seoTitle, heading ? (heading.length <= 53 ? heading + " — Юлия Летягина" : shorten(heading, 70)) : "");
    suggest(description, shorten(content, 160));
    suggest(excerpt, description.value);
    const tag = category.selectedOptions[0].text;
    suggest(keywords, [heading, ...subheads, tag, "адвокат", "Санкт-Петербург", "Юлия Летягина"]
      .filter(Boolean).map(s => shorten(s, 80)).join(", "));
    const duplicate = [...page.options].some(o => o.value === "/blog/" + slug.value);
    slug.setCustomValidity(duplicate ? "Такой адрес уже занят." : "");
    byId("slugHelp").textContent = duplicate ? "Адрес занят. Выберите другой." : "Латинские буквы, цифры и дефисы";
    byId("titleCount").textContent = seoTitle.value.length + " символов · ориентир 60–70";
    byId("descriptionCount").textContent = description.value.length + " символов · ориентир 150–160";
    byId("searchUrl").textContent = "advocate-letyagina.ru/blog/" + slug.value;
    byId("searchTitle").textContent = seoTitle.value || "Заголовок статьи";
    byId("searchDescription").textContent = description.value || "Здесь появится краткое описание.";
  }
  form.oninput = event => {
    dirty = true;
    if (defaults.has(event.target)) manual.add(event.target);
    articleStatus.hidden = true;
    sync();
  };
  form.onchange = event => {
    if (event.target === format) sync();
    if (defaults.has(event.target) && !event.target.value.trim()) {
      manual.delete(event.target);
      sync();
    }
  };
  for (const button of form.querySelectorAll("[data-tag]")) {
    button.onclick = () => {
      const tag = button.dataset.tag, start = body.selectionStart;
      const selected = body.value.slice(start, body.selectionEnd);
      const open = tag === "a" ? '<a href="https://">' : "<" + tag + ">";
      const content = tag === "ul" ? "\n  <li>" + selected.split("\n").join("</li>\n  <li>") + "</li>\n" : selected;
      body.setRangeText(open + content + "</" + tag + ">", start, body.selectionEnd, "end");
      const offset = start + (tag === "a" ? open.indexOf("https://") : open.length + (tag === "ul" ? 7 : 0));
      body.focus();
      body.setSelectionRange(offset, offset + (tag === "a" ? 8 : selected.length));
      body.dispatchEvent(new Event("input", { bubbles: true }));
    };
  }
  for (const button of form.querySelectorAll("[data-prefix]")) {
    button.onclick = () => {
      const start = body.value.lastIndexOf("\n", body.selectionStart - 1) + 1;
      const end = body.value.indexOf("\n", Math.max(start, body.selectionEnd - 1));
      const to = end < 0 ? body.value.length : end;
      const prefix = button.dataset.prefix;
      const selected = body.value.slice(start, to);
      const formatted = selected.split("\n").map(line =>
        (prefix ? prefix + " " : "") + line.replace(/^(?:###?|[->])\s+/, "")).join("\n");
      body.setRangeText(formatted, start, to, "select");
      if (!selected) body.selectionStart = body.selectionEnd;
      body.focus();
      body.dispatchEvent(new Event("input", { bubbles: true }));
    };
  }

  function busy(value, message = "") {
    waiting = value;
    articleStatus.hidden = !message;
    articleStatus.textContent = message;
    fields.disabled = value;
    for (const button of form.querySelectorAll(".article-bar button")) button.disabled = value;
  }
  function previewRoute() {
    return draft.editRoute || "/blog/" + draft.slug;
  }
  function revealSection() {
    if (blogFrame.hidden || !draft) return;
    const doc = blogFrame.contentDocument;
    const card = doc.querySelector('.article-card[href="' + CSS.escape(previewRoute()) + '"]');
    const section = card?.closest(".blog-section");
    if (section) {
      const win = doc.defaultView;
      const top = section.getBoundingClientRect().top;
      const rect = card.getBoundingClientRect();
      const target = rect.bottom - top + 18 > win.innerHeight ? rect.top : top;
      win.scrollTo({ top: win.scrollY + target - 18, behavior: "instant" });
    }
  }
  function showBlog(on) {
    workspace.hidden = on;
    blogFrame.hidden = !on;
    viewArticle.setAttribute("aria-pressed", String(!on));
    viewBlog.setAttribute("aria-pressed", String(on));
    if (on) requestAnimationFrame(revealSection);
  }
  viewArticle.onclick = () => showBlog(false);
  viewBlog.onclick = () => showBlog(true);
  function showReview(on) {
    showBlog(false);
    byId("previewViews").hidden = !on;
    byId("articleHeading").textContent = on ? "Предпросмотр" : editRoute ? "HTML статьи" : "Новая статья";
    byId("previewArticle").hidden = fields.hidden = on;
    byId("returnToArticle").hidden = byId("publishArticle").hidden = review.hidden = !on;
    workspace.scrollTop = on ? 0 : scroll;
  }
  function reset() {
    dialog.close();
    dirty = false;
    draft = null;
    editRoute = null;
    manual.clear();
    form.reset();
    scroll = 0;
    showReview(false);
    byId("articleFrame").removeAttribute("srcdoc");
    byId("cardFrame").removeAttribute("srcdoc");
    blogFrame.removeAttribute("srcdoc");
  }
  function open(route, html) {
    if (changes.size || !retry.hidden) {
      statusLine.textContent = changes.size ? "Сначала опубликуйте или отмените текущие правки." : "Сначала повторите пуш.";
      return;
    }
    editRoute = route;
    originalBody = html;
    dialog.classList.toggle("edit-body", !!editRoute);
    for (const input of fields.querySelectorAll("input,select,textarea")) {
      input.disabled = !!editRoute && input !== body;
    }
    if (editRoute) {
      format.value = "html";
      body.value = html;
    }
    byId("publishArticle").textContent = editRoute ? "Опубликовать изменения" : "Опубликовать статью";
    showReview(false);
    busy(false);
    sync();
    dialog.showModal();
    if (editRoute) {
      body.focus();
      body.setSelectionRange(0, 0);
      body.scrollTop = 0;
    }
  }
  byId("newArticle").onclick = () => open();
  function resume() {
    if (!dirty || dialog.open) return;
    showReview(false);
    busy(false, "Черновик восстановлен после входа. Проверьте его перед публикацией.");
    dialog.showModal();
  }
  function close() {
    if (!waiting && (!dirty || confirm("Удалить черновик статьи и закрыть форму?"))) reset();
  }
  dialog.oncancel = event => { event.preventDefault(); close(); };
  byId("closeArticle").onclick = close;
  byId("returnToArticle").onclick = () => {
    busy(false);
    showReview(false);
    byId("previewArticle").focus();
  };
  const cardFrame = byId("cardFrame"), articleFrame = byId("articleFrame");
  let previewBanner = false;
  for (const view of [articleFrame, cardFrame, blogFrame]) {
    view.onload = () => {
      const doc = view.contentDocument;
      doc.addEventListener("click", event => {
        event.preventDefault();
        if (!editRoute && view === articleFrame && event.target.closest(".article-cta") && !waiting) {
          showReview(false);
          byId("post-bannerTitle").focus({ preventScroll: true });
          byId("articleBanner").scrollIntoView({ block: "center" });
          return;
        }
        const href = event.target.closest("a")?.getAttribute("href");
        if (href === "/blog") viewBlog.click();
        if (draft && href === previewRoute()) {
          viewArticle.click();
          workspace.scrollTop = 0;
          articleFrame.contentWindow.scrollTo({ top: 0, behavior: "instant" });
        }
      });
      if (view === blogFrame) revealSection();
      if (view === articleFrame && previewBanner) {
        doc.querySelector(".article-cta")?.scrollIntoView({ block: "center", behavior: "instant" });
      }
      if (view === cardFrame && doc.body) {
        new ResizeObserver(() => { view.style.height = doc.body.offsetHeight + 2 + "px"; }).observe(doc.body);
      }
    };
  }
  form.onsubmit = async event => {
    event.preventDefault();
    if (waiting || !review.hidden) return;
    previewBanner = event.submitter === byId("previewBanner");
    draft = editRoute ? { editRoute, format: "html", body: body.value } : Object.fromEntries(new FormData(form));
    for (const key of Object.keys(draft)) {
      draft[key] = draft[key].trim();
      if (key !== "body") draft[key] = draft[key].replace(/\s+/g, " ");
    }
    scroll = workspace.scrollTop;
    busy(true, "Готовлю предпросмотр…");
    try {
      const result = await request("article-preview", { version, article: draft });
      busy(false);
      showReview(true);
      if (editRoute && draft.body === originalBody) {
        byId("publishArticle").disabled = true;
        articleStatus.textContent = "Текст статьи не изменён.";
        articleStatus.hidden = false;
      }
      articleFrame.srcdoc = result.html;
      blogFrame.srcdoc = result.blog;
      byId("returnToArticle").focus();
      if (editRoute) return;
      cardFrame.srcdoc = '<!doctype html><html lang="ru"><head><link rel="stylesheet" href="/variables.css">' +
        '<link rel="stylesheet" href="/styles.css"><link rel="stylesheet" href="/blog.css">' +
        '<style>body{margin:0;padding:4px;min-height:0;background:transparent;display:block}.article-card{height:auto}</style>' +
        '</head><body class="theme-light">' + result.card + '</body></html>';
      byId("reviewDetails").textContent = category.selectedOptions[0].text + " · /blog/" + draft.slug;
    } catch (err) {
      busy(false, err.message);
    }
  };
  byId("publishArticle").onclick = () => {
    if (draft && !waiting && !review.hidden) save(false, draft);
  };
  return { configure, busy, reset, open, resume, get dirty() { return dirty; } };
})();
