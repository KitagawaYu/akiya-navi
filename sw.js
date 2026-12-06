/* オフラインでも開けるようにする。つながっているときは、いつも最新を取り(控えも更新)、つながらないとき、
 * または、サーバーがエラーを返したときだけ、控えを返す。自分の控え(akiya-navi-)だけを触る。
 * 控えに残すのは、下の決まったアプリのファイルだけ。それ以外の要求は触らず、URLの「?」以降も保存しない
 * (開いたページや要求の記録が、端末に残らないようにする。2026-12-06、岩田さんの指摘)。 */
const PREFIX = "akiya-navi-";
const CACHE = PREFIX + "v64";
const FILES = ["./", "index.html", "style.css", "app.js", "engine.js", "data.js", "manifest.webmanifest", "icon.svg", "icon-192.png", "icon-512.png"];
const scopeUrl = self.registration.scope;
const fileUrls = new Set(FILES.map(file => new URL(file, scopeUrl).href));
// 決まったファイルの、正規のURL(「?」と「#」を外したもの)。決まったファイルでなければ null
const appFileUrl = request => {
  const url = new URL(request.url);
  url.search = ""; url.hash = "";
  return fileUrls.has(url.href) ? url.href : null;
};
// 保存してよい応答か(正常、同じ場所から、転送なし、保存を禁じていない)
const canStore = response => response.ok && response.type === "basic" && !response.redirected &&
  !/(?:^|,)\s*(?:private|no-store)\b/i.test(response.headers.get("Cache-Control") || "");
self.addEventListener("install", event => { event.waitUntil(caches.open(CACHE)
  .then(cache => cache.addAll(FILES.map(file => new Request(file, { cache: "reload", credentials: "omit" }))))
  .then(() => self.skipWaiting())); });
self.addEventListener("activate", event => { event.waitUntil(caches.keys().then(keys => Promise.all(keys.filter(k => k.startsWith(PREFIX) && k !== CACHE).map(k => caches.delete(k)))).then(() => self.clients.claim())); });
self.addEventListener("fetch", e => {
  if (e.request.method !== "GET") return;
  const fileUrl = appFileUrl(e.request);
  const isNavigation = e.request.mode === "navigate" && new URL(e.request.url).origin === location.origin;
  if (!fileUrl && !isNavigation) return;   // アプリのファイル以外は、ブラウザに任せる(控えに入れない)
  e.respondWith((async () => {
    const cache = await caches.open(CACHE);
    const fallback = async () => (fileUrl && await cache.match(fileUrl)) ||
      (isNavigation ? await cache.match(new URL("index.html", scopeUrl).href) : undefined) ||
      new Response("いまは、つながっていません。", { status: 503, headers: { "Content-Type": "text/plain; charset=utf-8" } });
    try {
      const response = await fetch(e.request, { cache: "no-cache" });
      if (fileUrl && canStore(response)) e.waitUntil(cache.put(fileUrl, response.clone()));
      return response.ok ? response : await fallback();
    } catch (err) {
      return await fallback();
    }
  })());
});
