const fs = require("node:fs");
const path = require("node:path");
const pug = require("pug");
const { digest, literal, quoted } = require("./editor-source");
const { htmlBody } = require("./article-html");

const root = path.resolve(__dirname, "..");
const site = "https://advocate-letyagina.ru";
const image = site + "/photo.jpg";
const bannerFields = {
  bannerTitle: { label: "Заголовок баннера", max: 150, value: "Нужна помощь адвоката?" },
  bannerText: { label: "Текст баннера", max: 600, value: "Обсудите свою ситуацию с Юлией Летягиной." },
  bannerButton: { label: "Надпись на кнопке", max: 60, value: "Получить консультацию" }
};
const categories = {
  criminal: { label: "Уголовное право", icon: "gavel" },
  admin: { label: "Административные дела", icon: "car", tag: "КоАП" },
  news: { label: "Новости", icon: "newspaper" },
  family: { label: "Семейное право", icon: "heart" },
  consumer: { label: "Защита прав потребителей", icon: "shield-alt", tag: "Защита потребителей" },
  misc: { label: "Разное", icon: "scale-balanced" }
};

function validate(data) {
  const editing = data?.editRoute !== undefined;
  if (editing ? data.format !== "html" : ![undefined, "html", "text"].includes(data?.format)) {
    return "Выберите формат статьи.";
  }
  const limits = editing ? { body: 60000 } : { title: 200, slug: 100, seoTitle: 160, description: 350, keywords: 500,
    date: 10, category: 16, body: 60000 };
  if (data?.excerpt !== undefined) limits.excerpt = 350;
  for (const [key, field] of Object.entries(bannerFields)) {
    if (data?.[key] !== undefined) limits[key] = field.max;
  }
  for (const [key, max] of Object.entries(limits)) {
    const value = data?.[key];
    if (typeof value !== "string" || value.length > max || !/[\p{L}\p{N}]/u.test(value) ||
        /[\x00-\x08\x0b-\x1f\x7f]/.test(value) || (key !== "body" && /\n/.test(value))) {
      return "Заполните поля статьи и проверьте длину текста.";
    }
  }
  if (data.format === "html") {
    if (data.body.split("\n").length > 3000) return "Допустимо до 3 000 строк HTML.";
  } else if (data.body.split("\n").length > 1000 || data.body.split("\n").some(line => line.length > 16000)) {
    return "Разделите длинный текст на абзацы до 16 000 символов. Допустимо до 1 000 строк.";
  }
  if (editing) return;
  if (!Object.hasOwn(categories, data.category)) return "Выберите раздел блога.";
  if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(data.slug)) return "Для адреса используйте латинские буквы, цифры и дефисы.";
  const date = new Date(data.date);
  if (!/^\d{4}-\d\d-\d\d$/.test(data.date) || !Number.isFinite(+date) || date.toISOString().slice(0, 10) !== data.date) {
    return "Проверьте дату публикации.";
  }
}

// Only these line prefixes select markup. All author text remains literal Pug text.
function paragraphs(body) {
  const lines = [];
  let list = false;
  for (const line of body.split("\n").map(s => s.trim())) {
    if (!line) { list = false; continue; }
    const [, prefix, value] = line.match(/^(?:(###|##|-|>)\s+)?(.+)$/);
    if (prefix === "-" && !list) lines.push("        ul");
    list = prefix === "-";
    const tag = { "##": "h2", "###": "h3", "-": "  li", ">": ".article-important" }[prefix] || "p";
    lines.push("        " + tag + "\n          " + (list ? "  " : "") + "| " + literal(value));
  }
  return lines.join("\n");
}

function relatedArticles(pages, section, title) {
  const words = title.toLowerCase().match(/[\p{L}\p{N}]{4,}/gu) || [];
  return Object.entries(pages).filter(([route]) => /^\/blog\/[a-z0-9-]+$/.test(route))
    .map(([route, page]) => {
      const score = (section.includes('href="' + route + '"') ? 100 : 0) +
        words.filter(word => page.title.toLowerCase().includes(word)).length;
      const reading = page.fields.find(f => /^\d+ мин/.test(f.value))?.value;
      return { route, score, title: page.title, reading };
    }).sort((a, b) => b.score - a.score).slice(0, 2)
    .map(item => `          a.related-item(href="${item.route}")
            i.fas.fa-file-alt
            .related-item-text
              .related-item-title
                | ${literal(item.title)}
              .related-item-tag
                | ${literal(item.reading || "Читать статью")}`).join("\n");
}

function editArticle(route, pages, body) {
  const page = typeof route === "string" && route.startsWith("/blog/") && pages[route];
  if (!page?.headline) return { error: "Статья не найдена.", status: 404 };
  const source = fs.readFileSync(path.join(root, page.file), "utf8");
  if (digest(source) !== page.sourceHash) return { error: "Статья уже изменилась. Пересоберите сайт.", status: 409 };
  const start = source.match(/^([ ]*)(?:div)?\.article-body\r?\n/m);
  const banner = source.match(/^([ ]*)(?:div)?\.article-cta\r?\n/m);
  if (!start || !banner || banner.index <= start.index || banner[1] !== start[1] + "  ") {
    return { error: "Не удалось определить границы текста статьи в шаблоне.", status: 409 };
  }
  const markup = htmlBody(body, banner[1]);
  const template = source.slice(0, start.index + start[0].length) + markup.pug + "\n" + source.slice(banner.index);
  return { editing: true, route, file: page.file, template, title: page.title, blog: pages["/blog"].html };
}

function prepareArticle(data, pages) {
  const error = validate(data);
  if (error) return { error, status: 400 };
  let markup;
  try {
    if (data.editRoute !== undefined) return editArticle(data.editRoute, pages, data.body);
    if (data.format === "html") markup = htmlBody(data.body);
  } catch (err) {
    if (err.code) throw err;
    return { error: err.message, status: 400 };
  }
  const route = "/blog/" + data.slug;
  const file = "templates" + route + ".pug";
  if (pages[route] || fs.existsSync(path.join(root, file))) {
    return { error: "Такой адрес статьи уже занят. Измените его в настройках SEO.", status: 409 };
  }
  const blog = pages["/blog"];
  const source = fs.readFileSync(path.join(root, blog.file), "utf8");
  if (digest(source) !== blog.sourceHash) return { error: "Блог изменился. Пересоберите сайт.", status: 409 };
  const category = categories[data.category];
  const tag = category.tag || category.label;
  const section = source.split("    section.blog-section\n").find(s => s.includes("        i.fas.fa-" + category.icon + "\n"));
  const grid = "      .blog-grid\n";
  if (!section?.includes(grid)) return { error: "Не удалось найти раздел блога в шаблоне.", status: 409 };
  const insert = source.indexOf(section) + section.indexOf(grid) + grid.length;
  const { title, date, seoTitle, description, keywords, body } = data;
  const tags = [...new Set(keywords.split(",").map(s => s.trim()).filter(Boolean))];
  const url = site + route;
  const dateLabel = new Date(date).toLocaleDateString("ru-RU", {
    timeZone: "UTC", day: "numeric", month: "long", year: "numeric"
  }).replace(/\s*г\.$/, "");
  const minutes = Math.max(1, Math.round((markup?.content || body).trim().split(/\s+/).length / 250));
  const schema = {
    "@context": "https://schema.org", "@type": "Article", "@id": url + "#article",
    headline: title, description, keywords, image, datePublished: date, dateModified: date,
    author: { "@type": "Person", "@id": site + "/#person", name: "Юлия Андреевна Летягина" },
    publisher: { "@id": site + "/#organization" }, isPartOf: { "@id": site + "/blog#blog" },
    url, inLanguage: "ru-RU", articleSection: tag,
    breadcrumb: { "@type": "BreadcrumbList", itemListElement: ["Главная", "Блог", title].map((name, i) =>
      ({ "@type": "ListItem", position: i + 1, name, item: [site + "/", site + "/blog", url][i] })) }
  };
  const card = `a.article-card(href="${route}")
  .article-card-meta
    span.article-tag ${tag}
    span.article-date ${dateLabel}
  .article-card-title
    | ${literal(title)}
  .article-card-excerpt
    | ${literal(data.excerpt ?? description)}
  .article-card-footer
    span.article-read-time
      i.far.fa-clock
      |  ${minutes} мин
    span.article-read-more
      | Читать
      i.fas.fa-arrow-right
`;
  const listing = source.slice(0, insert) + card.replace(/^(.+)$/gm, "        $1") + source.slice(insert);
  // Keep a distinct SEO title independent of the editor's inline H1 replacement.
  const titleTag = seoTitle === title || seoTitle === title + " — Юлия Летягина"
    ? "title " + literal(seoTitle) : "title= " + quoted(seoTitle);
  const template = `extends ../base.pug

block head_meta
  meta(charset="UTF-8")
  meta(name="viewport" content="width=device-width, initial-scale=1.0")
  ${titleTag}
  meta(name="description" content=${quoted(description)})
  meta(name="keywords" content=${quoted(keywords)})
  meta(name="author" content="Юлия Летягина")
  meta(name="robots" content="index, follow, max-snippet:-1, max-image-preview:large, max-video-preview:-1")
  link(rel="canonical" href="${url}")
  meta(property="og:title" content=${quoted(title)})
  meta(property="og:description" content=${quoted(description)})
  meta(property="og:type" content="article")
  meta(property="og:url" content="${url}")
  meta(property="og:image" content="${image}")
  meta(property="og:image:alt" content="Адвокат Юлия Летягина")
  meta(property="og:locale" content="ru_RU")
  meta(property="og:site_name" content="Адвокат Юлия Летягина")
  meta(property="article:published_time" content="${date}")
  meta(property="article:author" content="Юлия Летягина")
  meta(property="article:section" content="${tag}")
${tags.map(value => '  meta(property="article:tag" content=' + quoted(value) + ')').join("\n")}
  meta(name="twitter:card" content="summary_large_image")
  meta(name="twitter:title" content=${quoted(title)})
  meta(name="twitter:description" content=${quoted(description)})
  meta(name="twitter:image" content="${image}")

block extra_css
  link(rel="stylesheet" href="../blog.css")

block jsonld
  script(type="application/ld+json").
${quoted(schema, 2).replace(/^/gm, "    ")}

block content
  .card
    nav(aria-label="Навигация")
      ol.breadcrumb
        li
          a.breadcrumb-link(href="/")
            i.fas.fa-home
            | Главная
        li.breadcrumb-sep
          i.fas.fa-chevron-right
        li
          a.breadcrumb-link(href="/blog") Блог
        li.breadcrumb-sep
          i.fas.fa-chevron-right
        li.breadcrumb-current
          | ${literal(title)}
    a.back-link(href="/blog")
      i.fas.fa-arrow-left
      | Вернуться в блог
    .article-page
      .article-header
        .article-header-meta
          span.article-tag ${tag}
        h1
          | ${literal(title)}
        .article-header-info
          span.article-author
            i.fas.fa-user-tie
            | Юлия Летягина, адвокат
          span.article-meta-item
            i.far.fa-calendar
            | ${dateLabel}
          span.article-meta-item
            i.far.fa-clock
            | ${minutes} мин чтения
      .article-body
${markup?.pug || paragraphs(body)}
        .article-cta
          h3
            | ${literal(data.bannerTitle ?? bannerFields.bannerTitle.value)}
          p
            | ${literal(data.bannerText ?? bannerFields.bannerText.value)}
          button.booking-button.open-modal-btn
            i.fas.fa-calendar-check
            | ${literal(data.bannerButton ?? bannerFields.bannerButton.value)}
      .related-articles
        .related-articles-title Читайте также
        .related-list
${relatedArticles(pages, section, title)}
`;
  return { route, file, listing, template, card, url, title };
}

function renderPreview(article) {
  const html = pug.render(article.template, {
    filename: path.join(root, article.file), activePage: "blog", basePath: "/"
  });
  if (article.editing) return { html, blog: article.blog, card: "" };
  const blog = pug.render(article.listing, {
    filename: path.join(root, "templates/pages/blog.pug"), activePage: "blog", basePath: "/"
  });
  return { html, blog, card: pug.render(article.card) };
}

module.exports = { categories, bannerFields, prepareArticle, renderPreview };
