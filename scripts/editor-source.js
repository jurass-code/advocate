const { createHash } = require("node:crypto");
const lex = require("pug-lexer");
const { decodeHTML } = require("entities");

const digest = text => createHash("sha256").update(text).digest("hex");
const normalize = text => text.replace(/\s+/g, "");
const expressions = new Set(["consultationQuestion", "consultationAnswer", "consultationPrice", "officePrice"]);

// Match the ordered text nodes from the rendered page to literal Pug tokens.
// Never search/replace throughout the template: a caption can occur many times.
function mapSource(page, source, file) {
  page.sourceHash = digest(source);
  const lines = [0];
  for (const match of source.matchAll(/\n/g)) lines.push(match.index + 1);
  const offset = loc => lines[loc.line - 1] + loc.column - 1;
  let content = false;
  const tokens = lex(source).filter(token => {
    if (token.type === "block") content = token.val === "content";
    return content && (token.type === "text" && token.val.trim() ||
      (["code", "interpolated-code"].includes(token.type) && expressions.has(token.val)));
  });
  let cursor = 0;
  for (const field of page.fields) {
    const target = normalize(field.value);
    for (let i = cursor; i < tokens.length; i++) {
      const first = tokens[i];
      const expression = first.type !== "text";
      let j = i;
      if (expression) {
        const answer = page.faq.find(q => q.answer.includes(field.id) || q.name === field.id);
        if (!field.priceGroup && !answer) continue;
      } else {
        let combined = normalize(decodeHTML(first.val));
        while (combined !== target && target.startsWith(combined) && tokens[j + 1]?.type === "text") {
          const gap = source.slice(offset(tokens[j].loc.end), offset(tokens[j + 1].loc.start));
          if (!/^\s*\n\s*\|?\s*$/.test(gap)) break;
          combined += normalize(decodeHTML(tokens[++j].val));
        }
        if (combined !== target) continue;
      }
      let from = offset(first.loc.start), to = offset(tokens[j].loc.end);
      const raw = source.slice(from, to);
      if (expression) {
        if (raw !== "= " + first.val && raw !== "#{" + first.val + "}") throw Error("Неизвестная подстановка " + file);
      } else {
        from += raw.length - raw.trimStart().length;
        to -= raw.length - raw.trimEnd().length;
      }
      field.source = [from, to];
      cursor = j + 1;
      break;
    }
    if (!field.source) throw Error("Не найден исходный текст в " + file + " · " + field.value.slice(0, 48));
  }
}

// Encode Pug syntax as text, including interpolation markers and inline tag delimiters.
function literal(text) {
  return text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")
    .replace(/[#!\[\]\\\n]/g, char => "&#" + char.charCodeAt(0) + ";")
    .replace(/^[-=:|.]/, char => "&#" + char.charCodeAt(0) + ";");
}

const quoted = (value, indent) => JSON.stringify(value, null, indent).replace(/[<#!\u2028\u2029]/g,
  char => "\\u" + char.charCodeAt(0).toString(16).padStart(4, "0"));

function rewrite(page, source, changes) {
  if (digest(source) !== page.sourceHash) throw Error("Исходники уже изменились. Пересоберите сайт и обновите страницу.");
  const edited = page.fields.filter(f => Object.hasOwn(changes, f.id));
  for (const field of edited.reverse()) {
    const [from, to] = field.source;
    const prefix = source[from] === "=" ? " " : "";
    source = source.slice(0, from) + prefix + literal(changes[field.id]) + source.slice(to);
  }
  let body = source.slice(source.indexOf("\nblock content"));
  source = source.slice(0, -body.length);
  const headline = changes[page.headline];
  if (headline) {
    source = source.replace(/^(\s*title )[^\n]+/m, (_, prefix) => prefix + literal(headline) + " — Адвокат Юлия Летягина")
      .replace(/(meta\((?:property="og:title"|name="twitter:title") content=).*\)/g, (_, prefix) => prefix + quoted(headline) + ")")
      .replace(/("headline": )[^\n]+/, (_, prefix) => prefix + quoted(headline) + ",");
    // Generated articles repeat the full heading in both breadcrumb representations.
    const crumb = "li.breadcrumb-current\n          | " + literal(page.title) + "\n";
    if (body.includes(crumb)) {
      body = body.replace(crumb, () => "li.breadcrumb-current\n          | " + literal(headline) + "\n");
      source = source.replace(/("position": 3,\s*"name": )[^\n]+/, (_, prefix) => prefix + quoted(headline) + ",");
    }
  }
  if (page.faq.length) {
    const values = new Map(page.fields.map(f => [f.id, changes[f.id] ?? f.value]));
    let index = 0;
    source = source.replace(/("@type": "Question",\s*"name": )[^\n]+(\s*"acceptedAnswer": \{\s*"@type": "Answer",\s*"text": )[^\n]+/g,
      (original, start, middle) => {
        const q = page.faq[index++];
        if (![q.name, ...q.answer].some(id => Object.hasOwn(changes, id))) return original;
        return start + quoted(values.get(q.name)) + "," + middle + quoted(q.answer.map(id => values.get(id)).join(" "));
      });
    if (index !== page.faq.length) throw Error("Не удалось обновить разметку FAQ.");
  }
  // An arbitrary edited tariff may no longer match the old numeric offer.
  const groups = new Set(edited.map(f => f.priceGroup).filter(Boolean));
  if (groups.size) {
    source = source.replace(/"@type": "Service",[\s\S]*?(?=\n    \}\n    \}(?:,\n    \{\n    "@type": "ListItem"|\n    \]\n    \},))/g, block => {
      const group = block.match(/"url": "[^"]*#([^"]+)"/)?.[1];
      if (!groups.has(group)) return block;
      return block.replace(/,\s*"offers": [\s\S]*$/, "").replace(/\s*"description": "[^\n]*₽[^\n]*",/, "");
    });
  }
  return source + body;
}

module.exports = { mapSource, rewrite, digest, literal, quoted };
