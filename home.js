(function () {
  "use strict";
  const $ = id => document.getElementById(id);
  const icons = () => window.lucide?.createIcons({ attrs: { "aria-hidden": "true" } });
  let toastTimer = null;
  function toast(message) {
    clearTimeout(toastTimer);
    $("toast").textContent = message;
    $("toast").hidden = false;
    toastTimer = setTimeout(() => { $("toast").hidden = true; }, 2600);
  }
  document.querySelectorAll("[data-close]").forEach(button => {
    button.addEventListener("click", () => $(button.dataset.close).close());
  });
  $("credits-button").addEventListener("click", () => $("credits-dialog").showModal());
  $("fullscreen-button").addEventListener("click", async () => {
    try {
      if (document.fullscreenElement) await document.exitFullscreen();
      else await document.documentElement.requestFullscreen();
    } catch { toast("当前浏览器不支持全屏模式。"); }
  });
  document.addEventListener("fullscreenchange", () => {
    const full = !!document.fullscreenElement;
    $("fullscreen-button").innerHTML = `<i data-lucide="${full ? "minimize" : "maximize"}"></i>`;
    $("fullscreen-button").setAttribute("aria-label", full ? "退出全屏" : "进入全屏");
    $("fullscreen-button").dataset.tooltip = full ? "退出全屏" : "进入全屏";
    icons();
  });

  /* 把题库按同名 IP 聚合：图片题库和文字题库合并在一起，同一 IP 的题混合出 */
  function bankGroups(banks) {
    const groups = new Map();
    for (const item of banks) {
      const list = groups.get(item.title) || [];
      list.push(item);
      groups.set(item.title, list);
    }
    return [...groups.entries()].map(([title, members]) => {
      const easyEntry = members.find(m => (m.easyCount || 0) > 0);
      const hardEntry = members.find(m => (m.hardCount || 0) > 0);
      const entry = easyEntry || hardEntry || members[0];
      return { title, entry, level: easyEntry ? "easy" : "hard" };
    }).sort((a, b) => a.title.localeCompare(b.title, "zh-Hans-CN"));
  }

  async function renderBankPicker() {
    const wrap = $("bank-picker-all"), listEl = $("bank-list-all");
    if (!wrap || !listEl || location.protocol === "file:") return;
    let banks = [];
    try {
      const response = await fetch("data/banks.json", { signal: AbortSignal.timeout(20000) });
      if (response.ok) banks = (await response.json()).banks || [];
    } catch {}
    const groups = bankGroups(banks);
    listEl.innerHTML = groups.map(group => {
      const counts = [];
      if ((group.entry.easyCount || 0) > 0) counts.push(`简${group.entry.easyCount}`);
      if ((group.entry.hardCount || 0) > 0) counts.push(`难${group.entry.hardCount}`);
      const total = (group.entry.easyCount || 0) + (group.entry.hardCount || 0);
      const label = counts.length ? counts.join(" · ") : `${total}题`;
      return `<a class="bank-chip" href="verify.html?bank=${group.entry.id}">
        <i data-lucide="images"></i><span>${group.title}</span><small>${label}</small><i data-lucide="chevron-right"></i>
      </a>`;
    }).join("");
    wrap.hidden = groups.length === 0;
    icons();
  }
  renderBankPicker();
  icons();
})();
