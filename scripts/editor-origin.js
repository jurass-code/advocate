const canonical = "https://advocate-letyagina.ru";
const jinoHost = /^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+myjino\.ru$/;

function siteOrigin(host, local) {
  if (!host) return null;
  if (local) return "http://" + host;
  const name = host.toLowerCase().replace(/:(?:80|443)$/, "");
  if (name === "advocate-letyagina.ru") return canonical;
  if (jinoHost.test(name) && !name.startsWith("www.")) return "https://" + name;
  return null;
}

// A technical domain is valid only for requests served on that exact hostname.
function editorRequestError(method, headers, local) {
  if (method !== "POST") return [405, "Для этого действия нужен POST-запрос."];
  const expected = siteOrigin(headers.host, local);
  if (!expected || headers.origin !== expected) {
    return [403, "Адрес редактора не совпадает с адресом сайта. Откройте редактор по HTTPS на том же домене."];
  }
  if (headers["content-type"]?.split(";", 1)[0].trim().toLowerCase() !== "application/json") {
    return [415, "Ожидается запрос в формате JSON. Обновите страницу редактора."];
  }
}

module.exports = { canonical, siteOrigin, editorRequestError };
