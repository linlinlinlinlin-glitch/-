/* 分享码自动补全：进站时记住 sharecode，站内所有链接都自动带上，
   避免从答题页/题库管理跳转或复制的链接因缺少分享码被拦截。 */
(function () {
  "use strict";
  const KEY = "dimension-sharecode";
  const params = new URLSearchParams(location.search);
  const current = params.get("sharecode");
  if (current) { try { localStorage.setItem(KEY, current); } catch {} }
  let code = current;
  if (!code) { try { code = localStorage.getItem(KEY) || ""; } catch {} }
  if (!code) return;

  const add = url => {
    try {
      const u = new URL(url, location.href);
      if (u.origin !== location.origin) return url;
      if (!u.searchParams.get("sharecode")) u.searchParams.set("sharecode", code);
      return u.pathname + u.search + u.hash;
    } catch { return url; }
  };
  const absolute = url => { try { return new URL(add(url), location.href).href; } catch { return url; } };

  const rewrite = root => {
    if (!root.querySelectorAll) return;
    root.querySelectorAll("a[href]").forEach(a => {
      const href = a.getAttribute("href");
      if (!href || href.startsWith("#") || href.startsWith("javascript:")) return;
      const next = add(href);
      if (next !== href) a.href = next;
    });
  };
  rewrite(document);
  new MutationObserver(mutations => {
    mutations.forEach(mutation => mutation.addedNodes.forEach(node => {
      if (node.nodeType !== 1) return;
      if (node.matches("a[href]")) { const next = add(node.getAttribute("href")); if (next !== node.getAttribute("href")) node.href = next; }
      rewrite(node);
    }));
  }).observe(document.documentElement, { childList: true, subtree: true });

  const origOpen = window.open;
  window.open = function (url, ...rest) { return origOpen.call(window, typeof url === "string" ? add(url) : url, ...rest); };
  window.__withShare = add;
  window.__withShareUrl = absolute;
})();
