const { parseFragment } = require("parse5");
const { literal, quoted } = require("./editor-source");

const blocks = new Set(["p", "h2", "h3", "h4", "h5", "h6", "ul", "ol", "li", "blockquote",
  "div", "hr", "table", "thead", "tbody", "tfoot", "tr", "th", "td", "caption"]);
const inline = new Set(["strong", "em", "b", "i", "u", "s", "mark", "sub", "sup", "code", "span", "a", "br"]);
const containers = new Set(["li", "div", "blockquote", "ul", "ol", "table", "thead", "tbody", "tfoot", "tr", "td", "th"]);

function invalid(node, message) {
  const line = node.sourceCodeLocation?.startLine || node.startLine || 1;
  throw new Error("HTML · строка " + line + ". " + message);
}

function validLink(value) {
  if (/[\s\\\x00-\x1f]/.test(value)) return false;
  if (/^(?:\/(?!\/)|#.|mailto:.|tel:.)/i.test(value)) return true;
  if (!/^https?:\/\/[^/]/i.test(value)) return false;
  try {
    return Boolean(new URL(value).hostname);
  } catch {
    return false;
  }
}

// Only emit known Pug tags and literal text, never raw markup or expressions.
function tagName(node) {
  const tag = node.tagName;
  if (!blocks.has(tag) && !inline.has(tag)) invalid(node, "Тег <" + tag + "> не поддерживается.");
  if (node.sourceCodeLocation && !node.sourceCodeLocation.endTag && !["hr", "br"].includes(tag)) {
    invalid(node, "Добавьте закрывающий тег </" + tag + ">.");
  }
  const attrs = [];
  for (const { name, value } of node.attrs) {
    if (tag === "a" && name === "href") {
      if (!validLink(value)) {
        invalid(node, "Проверьте адрес ссылки. Используйте https://, http://, /, #, mailto: или tel:.");
      }
    } else if (tag === "a" && name === "target" && value === "_blank") {
      attrs.push('rel="noopener noreferrer"');
    } else if (tag === "a" && name === "rel" && value === "noopener noreferrer") {
      continue;
    } else if (tag === "a" && name === "style" && value === "color:var(--accent,#c9a84c)") {
      // Preserve the existing link in the original blog archive.
    } else if (!(tag === "div" && name === "class" && value === "article-important") &&
        !(tag === "a" && name === "title") &&
        !(["td", "th"].includes(tag) && ["rowspan", "colspan"].includes(name) && /^[1-9]\d?$/.test(value))) {
      invalid(node, "Атрибут " + name + " не поддерживается у <" + tag + ">.");
    }
    attrs.push(name + "=" + quoted(value).replaceAll("[", "\\u005b").replaceAll("]", "\\u005d"));
  }
  if (tag === "a" && !node.attrs.some(a => a.name === "href")) invalid(node, "Укажите адрес ссылки в href.");
  return attrs.length ? tag + "(" + attrs.join(" ") + ")" : tag;
}

function htmlBody(source, indent = "        ") {
  const fragment = parseFragment(source, { sourceCodeLocationInfo: true,
    onParseError: error => invalid(error, "Проверьте разметку и кавычки в атрибутах.") });
  const lines = [], text = [];
  let count = 0;
  function write(parent, padding, depth, inlineOnly) {
    let run = "";
    function flush() {
      if (run.trim()) lines.push(padding + "| " + run.trim());
      run = "";
    }
    for (const node of parent.childNodes) {
      if (++count > 5000 || depth > 20) invalid(node, "Упростите разметку статьи.");
      if (node.nodeName === "#comment") continue;
      if (node.nodeName === "#text") {
        const value = node.value.replace(/[ \n\t\r]+/g, " ");
        if (value.length > 16000) invalid(node, "Разделите длинный текст на абзацы.");
        run += literal(value);
        text.push(value);
        continue;
      }
      const name = tagName(node);
      if (inline.has(node.tagName)) {
        const children = write(node, padding, depth + 1, true);
        run += "#[" + name + (children ? " " + children : "") + "]";
      } else {
        if (inlineOnly) invalid(node, "Проверьте вложенность <" + node.tagName + ">.");
        flush();
        lines.push(padding + name);
        text.push(" ");
        write(node, padding + "  ", depth + 1, !containers.has(node.tagName));
        text.push(" ");
      }
    }
    if (inline.has(parent.tagName)) return run;
    flush();
  }
  write(fragment, indent, 0, false);
  const content = text.join("").trim();
  if (!/[\p{L}\p{N}]/u.test(content)) throw Error("Добавьте текст статьи между тегами.");
  return { pug: lines.join("\n"), content };
}

module.exports = { htmlBody };
