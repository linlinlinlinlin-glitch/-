(async function () {
  "use strict";
  const $ = id => document.getElementById(id);
  const E = window.CheckEngine;
  const B = window.QuestionBank;
  const escape = text => String(text).replace(/[&<>"']/g, ch => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[ch]);
  const params = new URLSearchParams(location.search);
  /* 首页选择的难度：?level=easy / ?level=hard */
  const requestedLevel = params.get("level");
  const difficultyLevel = requestedLevel === "hard" ? "hard" : requestedLevel === "easy" ? "easy" : null;
  /* 难度绑定题库：简单=宝可梦/原神 + 简单题库；困难=困难题库；无参数=全部 */
  /* 从首页「选择 IP 题库」进入（带 bank 参数）时不区分难度，玩该 IP 的全部题目 */
  const scope = params.has("bank") ? null : difficultyLevel === "hard" ? "hard" : difficultyLevel === "easy" ? "easy" : null;
  /* 答题模式由题库自身的 mode 字段决定：image=图片九宫格，text=纯文字单选/多选。
     两类题库的题目互不混用；?mode=text 仅作为从首页文字入口进入时的兜底提示。 */
  const textOnly = params.get("mode") === "text";
  let answerMode = textOnly ? "text" : "image";
  let textMode = answerMode === "text";
  let customBank = null, customPool = null, preview = false, autoNext = null, pendingDrag = null, pointer = null, suppressClick = false;
  let banksList = [];
  const customBanks = new Map();
  const characters = window.CHARACTERS || [];
  const storageKey = "dimension-check-v1";
  const defaults = { duration: 30, showNames: false, sound: false, world: "pokemon", attempts: 0, passed: 0 };
  let saved;
  try { saved = JSON.parse(localStorage.getItem(storageKey) || "{}"); } catch { saved = {}; }
  if (!saved || typeof saved !== "object") saved = {};
  const settings = {
    duration: defaults.duration,
    showNames: saved.showNames === true,
    sound: saved.sound === true,
    world: E.worlds[saved.world] ? saved.world : defaults.world,
    attempts: Number.isSafeInteger(saved.attempts) && saved.attempts >= 0 ? saved.attempts : 0,
    passed: Number.isSafeInteger(saved.passed) && saved.passed >= 0 ? saved.passed : 0
  };
  const state = {
    phase: "ready", world: settings.world, rounds: [], index: 0, selected: new Set(),
    results: [],
    deadline: 0, duration: settings.duration, timer: null, awarded: false, sequence: settings.attempts + 1,
    difficulty: difficultyLevel, customBankId: null
  };
  let confirmAction = null;
  let toastTimer = null;
  let audioContext = null;
  let lastTimer = -1;
  const imageCache = new Map();
  function icons() { window.lucide?.createIcons({ attrs: { "aria-hidden": "true" } }); }
  /* 题目级题型判定：所有选项都没有图片 → 文字选择题；否则按图片题（九宫格）渲染。
     同一题库可以自由混合两种题型，每道题按自己的类型渲染。 */
  function isTextQuestion(question) { return !question?.cards?.some(card => card.image); }
  /* 首页「文字版」入口：只保留纯文字选择题（单选 / 多选），不再混入九宫格图片题 */
  function applyTextOnly() {
    if (!textOnly || !customBank) return;
    const textCount = customBank.questions.filter(isTextQuestion).length;
    if (!textCount) { toast("当前题库没有文字题，已按混合题出题。"); return; }
    const keepText = bank => ({ ...bank, questions: bank.questions.filter(isTextQuestion) });
    customBank = keepText(customBank);
    if (!customBank.title.includes("文字版")) customBank.title += " · 文字版";
    if (customPool) customPool = customPool.map(keepText).filter(bank => bank.questions.length);
    answerMode = "text"; textMode = true; applyModeCopy();
  }
  /* 根据当前答题模式同步页面文案：文字题库显示「纯文字验证」，图片题库保持原样 */
  function applyModeCopy() {
    document.title = `${textMode ? "纯文字" : "图片"}验证 · 二次元人机验证大考验?!`;
    const eventLabel = document.querySelector(".event-label");
    if (eventLabel) eventLabel.innerHTML = `<span class="status-dot"></span>彩翼动漫协会 · ${textMode ? "纯文字验证" : "图片验证"}`;
    const eyebrow = document.querySelector(".eyebrow");
    if (eyebrow) eyebrow.textContent = textMode ? "TEXT VERIFICATION / WORD BANK" : "PICTURE VERIFICATION / IMAGE BANK";
    const challengeSection = document.querySelector(".challenge-section");
    if (challengeSection) challengeSection.setAttribute("aria-label", textMode ? "纯文字验证" : "图片验证");
    document.body.classList.toggle("text-mode", textMode);
  }
  function persist() {
    try { localStorage.setItem(storageKey, JSON.stringify(settings)); }
    catch { toast("当前浏览器无法保存记录，本次仍可正常游玩。"); }
  }
  function toast(message) {
    clearTimeout(toastTimer);
    $("toast").textContent = message;
    $("toast").hidden = false;
    toastTimer = setTimeout(() => { $("toast").hidden = true; }, 3200);
  }
  function sound(kind) {
    if (!settings.sound) return;
    try {
      audioContext ||= new (window.AudioContext || window.webkitAudioContext)();
      audioContext.resume().catch(() => {});
      const oscillator = audioContext.createOscillator();
      const gain = audioContext.createGain();
      oscillator.connect(gain);
      gain.connect(audioContext.destination);
      const now = audioContext.currentTime;
      oscillator.frequency.setValueAtTime(kind === "success" ? 660 : kind === "fail" ? 220 : 520, now);
      if (kind === "success") oscillator.frequency.setValueAtTime(880, now + .09);
      gain.gain.setValueAtTime(.035, now);
      gain.gain.exponentialRampToValueAtTime(.001, now + .18);
      oscillator.start(now);
      oscillator.stop(now + .2);
    } catch {}
  }
  function custom() { return state.world === "custom" && !!customBank; }
  function levels() { return custom() && customBank.flow === "levels"; }
  function total() { return state.rounds.length ? state.rounds.length : custom() ? customBank.rounds : 3; }
  function required() {
    if (levels()) return total();
    const want = custom() ? customBank.required : 2;
    return state.rounds.length ? Math.min(want, state.rounds.length) : want;
  }
  function duration() {
    /* 题库设了固定时限就用题库的；不限时则按规则统一 30 秒 */
    if (custom()) return customBank.duration || 30;
    return settings.duration;
  }
  function worldName() { return custom() ? customBank.title : E.worlds[state.world].name; }
  function difficultyName() { return state.difficulty === "hard" ? "困难" : state.difficulty === "easy" ? "简单" : ""; }
  /* 顶部难度提示条：让玩家一眼看出当前是简单还是困难，以及该难度用哪套题 */
  function updateLevelBanner() {
    const banner = $("level-banner");
    if (!banner) return;
    if (!state.difficulty) { banner.hidden = true; return; }
    const hard = state.difficulty === "hard";
    const scopeText = custom() ? `题组：${customBank.title}` : "题组：宝可梦 / 原神";
    banner.className = `level-banner ${hard ? "level-hard" : "level-easy"}`;
    banner.innerHTML = `<i data-lucide="${hard ? "flame" : "leaf"}"></i>
      <span><strong>${difficultyName()}难度</strong><span class="level-detail">${scopeText} · 每题 ${duration()} 秒</span></span>
      <a href="index.html">切换难度</a>`;
    banner.hidden = false;
    icons();
  }
  /* 渲染 IP 题库按钮：同名题库视为同一 IP，只显示一个按钮；按题目难度统计决定在哪个难度入口出现 */
  function bankGroups(filterScope = scope) {
    const groups = new Map();
    for (const item of banksList) {
      const list = groups.get(item.title) || [];
      list.push(item);
      groups.set(item.title, list);
    }
    return [...groups.entries()]
      .map(([title, members]) => {
        const matching = members.filter(m => (filterScope === "hard" ? m.hardCount || 0 : m.easyCount || 0) > 0);
        return { title, members, representative: (matching[0] || members[0]).id };
      })
      .filter(group => filterScope === "hard"
        ? group.members.some(m => (m.hardCount || 0) > 0)
        : filterScope === "easy"
          ? group.members.some(m => (m.easyCount || 0) > 0)
          : true);
  }
  function activePool() {
    if (!custom()) return [];
    return customPool && customPool.length ? customPool : [customBank];
  }
  function syncMobilePicker() {
    const picker = $("mobile-bank-select");
    if (!picker) return;
    picker.value = custom() ? (state.customBankId ? `bank-${state.customBankId}` : "current") : state.world;
    picker.disabled = locked();
  }
  function renderThemeButtons() {
    const container = document.querySelector(".theme-options");
    if (!container) return;
    container.querySelectorAll("[data-bank]").forEach(button => button.remove());
    for (const group of bankGroups(scope)) {
      const button = document.createElement("button");
      button.type = "button";
      button.className = "theme-button custom-theme";
      button.dataset.world = "custom";
      button.dataset.bank = String(group.representative);
      button.setAttribute("aria-pressed", "false");
      button.innerHTML = `<i data-lucide="images"></i><span>${escape(group.title)}</span><i class="theme-check" data-lucide="check"></i>`;
      container.appendChild(button);
    }
    document.querySelectorAll("[data-world]").forEach(button => {
      if (button.dataset.bank) return;
      /* 难度卡不显示内置主题按钮；文字/图片题混合后内置按钮始终可用 */
      button.hidden = scope === "hard";
      button.disabled = locked();
    });
    const visibleCount = (scope === "hard" ? 0 : 2) + bankGroups(scope).length;
    container.classList.toggle("scope-single", visibleCount === 1);
    const picker = $("mobile-bank-select");
    if (picker) {
      picker.replaceChildren();
      if (custom() && !state.customBankId) {
        const option = new Option(customBank.title, "current");
        option.disabled = true;
        picker.add(option);
      }
      container.querySelectorAll("[data-world]").forEach(button => {
        if (button.hidden) return;
        const title = button.querySelector("span").textContent;
        picker.add(new Option(button.dataset.bank ? title : title + " · 图片",
          button.dataset.bank ? `bank-${button.dataset.bank}` : button.dataset.world));
        button.title = title;
      });
      syncMobilePicker();
    }
    icons();
  }
  async function selectBank(id, force = false) {
    if (!force && locked()) return;
    const meta = banksList.find(item => item.id === id);
    if (!meta) return;
    /* 同一 IP（同名题库）的全部题库一起加载出题；图片题和文字题按题目各自渲染，混合出题 */
    const groupItems = banksList.filter(bank => bank.title === meta.title);
    for (const item of groupItems) {
      if (customBanks.has(item.id)) continue;
      try {
        const response = await fetch(`data/bank_${item.id}.json`, { signal: AbortSignal.timeout(30000) });
        if (!response.ok) throw new Error("bad status");
        const data = await response.json();
        if (!data.bank) throw new Error("empty");
        customBanks.set(item.id, B.validate(data.bank, true));
      } catch { /* 单个题库读取失败时跳过，不影响其余 */ }
    }
    if (!customBanks.has(id)) { toast("题库读取失败，请稍后重试。"); return; }
    customPool = groupItems
      .map(item => customBanks.get(item.id)).filter(bank => bank?.questions.length);
    customBank = customBanks.get(id);
    /* 题库默认模式决定等待界面的初始文案；每道题开始时再按题目类型动态切换 */
    applyTextOnly();
    if (!textOnly) {
      answerMode = customBank.mode === "text" ? "text" : "image";
      textMode = answerMode === "text";
      applyModeCopy();
    }
    state.world = "custom";
    state.customBankId = id;
    settings.world = "custom";
    persist();
    reset();
    updateLevelBanner();
    renderThemeButtons();
  }
  /* 难度入口：加载所有含该难度题目的题库（图片题库 + 文字题库），合成一个混合题库出题，
     每道题按自己的题型渲染为图片九宫格或文字选择题 */
  async function selectDifficultyMix(wanted, roundsN = 3, requiredN = 2) {
    const items = banksList.filter(bank => wanted === null || (wanted === "hard" ? bank.hardCount || 0 : bank.easyCount || 0) > 0);
    const loaded = [];
    for (const item of items) {
      if (customBanks.has(item.id)) { loaded.push(customBanks.get(item.id)); continue; }
      try {
        const response = await fetch(`data/bank_${item.id}.json`, { signal: AbortSignal.timeout(30000) });
        if (!response.ok) throw new Error("bad status");
        const data = await response.json();
        if (!data.bank) throw new Error("empty");
        const bank = B.validate(data.bank, true);
        customBanks.set(item.id, bank);
        loaded.push(bank);
      } catch { /* 单个题库读取失败时跳过，不影响其余 */ }
    }
    const poolBanks = loaded.filter(bank => bank?.questions.length);
    if (!poolBanks.length) return false;
    customPool = poolBanks;
    customBank = {
      schema: 1, title: wanted === "hard" ? "困难混合题库" : wanted === "easy" ? "简单混合题库" : "全部题库", author: "",
      passMessage: "", welcomeMessage: "", duration: 30, rounds: roundsN, required: requiredN, flow: "score",
      categories: poolBanks.flatMap(bank => bank.categories || []), questions: poolBanks.flatMap(bank => bank.questions)
    };
    /* 混合题库没有固定模式：等待界面用中性文案，每题开始时按题型动态切换 */
    answerMode = "image";
    textMode = false;
    applyModeCopy();
    applyTextOnly();
    state.world = "custom";
    state.customBankId = null;
    settings.world = "custom";
    persist();
    reset();
    updateLevelBanner();
    renderThemeButtons();
    return true;
  }
  /* 题库作者署名：页脚常驻显示，同 IP 多题库时合并各题库作者；未填写则不显示 */
  function updateAuthor() {
    const element = $("footer-author");
    if (!element) return;
    const name = [...new Set(activePool().map(bank => String(bank.author || "").trim()).filter(Boolean))].join("、");
    element.hidden = !name;
    element.innerHTML = name ? `<i data-lucide="pen-line"></i>题库制作者：${escape(name)}` : "";
    icons();
  }
  function makeQuestion(question) { return B.playable(question, E, Math.random, customBank.categories); }
  function current() { return state.rounds[state.index]; }
  function active() { return state.phase === "active"; }
  function locked() { return ["active", "loading", "feedback"].includes(state.phase); }
  function correctCount() { return state.results.filter(result => result.correct).length; }
  function setButton(text, icon, disabled = false) {
    $("main-button").innerHTML = `<span>${text}</span><i data-lucide="${icon}"></i>`;
    $("main-button").disabled = disabled;
    icons();
  }
  function stopTimer() { clearInterval(state.timer); state.timer = null; }
  function updateTimer() {
    if (!active() || !state.duration) return;
    const seconds = E.remaining(state.deadline, Date.now());
    $("timer").textContent = String(seconds).padStart(2, "0");
    $("timer").setAttribute("aria-label", `剩余 ${seconds} 秒`);
    $("timer-fill").style.width = `${Math.max(0, (state.deadline - Date.now()) / (state.duration * 1000)) * 100}%`;
    $("challenge-heading").classList.toggle("urgent", seconds <= 5);
    $("timer-fill").classList.toggle("urgent", seconds <= 5);
    if (seconds <= 5 && seconds > 0 && seconds !== lastTimer) sound("tick");
    lastTimer = seconds;
    if (seconds <= 0) submit(true);
  }
  function timerReady() {
    $("timer").textContent = duration() ? String(duration()) : "∞";
    $("timer").setAttribute("aria-label", duration() ? `每题 ${duration()} 秒` : "不限时");
    document.querySelector(".timer-unit").hidden = !duration();
    $("timer-fill").style.width = "100%";
    $("challenge-heading").classList.remove("urgent");
    $("timer-fill").classList.remove("urgent");
  }
  function updateControls() {
    document.querySelectorAll("[data-world]").forEach(button => {
      const selected = button.dataset.world === state.world &&
        (!button.dataset.bank || button.dataset.bank === String(state.customBankId || ""));
      button.classList.toggle("active", selected);
      button.setAttribute("aria-pressed", String(selected));
      button.disabled = locked();
    });
    $("settings-button").disabled = locked();
    $("restart-button").disabled = state.phase === "loading";
    syncMobilePicker();
  }
  function updateSidebar() {
    $("round-count").textContent = `${state.results.length} / ${total()}`;
    $("score-total").textContent = ` / ${total()} 题`;
    $("score").textContent = String(correctCount());
    $("total-passed").textContent = String(settings.passed);
    $("round-list").innerHTML = Array.from({ length: total() }, (_, i) => {
      const result = state.results[i];
      const inProgress = i === state.index && ["active", "loading"].includes(state.phase);
      const style = result ? (result.correct ? "passed" : "failed") : inProgress ? "current" : "";
      const mark = result ? `<i data-lucide="${result.correct ? "check" : "x"}"></i>` : `0${i + 1}`;
      const status = result ? (result.correct ? "已通过" : result.timedOut ? "已超时" : "未通过") : inProgress ? "验证中" : "待验证";
      return `<li class="round-item ${style}"><span class="round-number">${mark}</span><span>第 ${i + 1} ${levels() ? "关" : "轮验证"}</span><span class="round-status">${status}</span></li>`;
    }).join("");
    document.querySelector(".pass-preview").classList.toggle("earned", state.awarded);
    $("pass-status").textContent = state.awarded ? "身份已确认 · 准予集章" : state.phase === "finished" ? "本次未通过" : "身份待确认";
    if (preview) $("pass-status").textContent = state.awarded ? "试玩通过" : "草稿试玩";
    $("rules-note").innerHTML = levels()
      ? `${total()} 题须全部答对才能通关<br><span class="secondary-note">答错直接进入下一题，没有重试机会</span>`
      : `共 ${total()} 题，答对 ${required()} 题即可通关<br><span class="secondary-note">答错直接进入下一题；须完整选对，错选、多选或漏选均不算答对</span>`;
    icons();
  }
  function renderCards(cards, preview = false) {
    const grid = $("image-grid");
    grid.classList.toggle("is-preview", preview);
    grid.classList.toggle("text-mode", textMode);
    const q = preview ? null : current();
    const multi = !!(q && q.correctIds && q.correctIds.length > 1);
    grid.classList.toggle("multi-answer", textMode && multi);
    grid.setAttribute("aria-label", textMode ? (multi ? "多选题选项" : "单选题选项") : "九宫格图片");
    if (textMode) {
      grid.innerHTML = cards.map((card, i) => `
        <button class="text-tile" data-id="${escape(card.id)}" type="button"
          aria-label="${String.fromCharCode(65 + i)}：${escape(card.name)}" aria-pressed="false" ${preview ? "disabled" : ""}>
          <span class="text-tile-marker" aria-hidden="true"></span>
          <span class="text-tile-letter">${String.fromCharCode(65 + i)}</span>
          <span class="text-tile-label">${escape(card.name)}</span>
          <span class="tile-status"><i data-lucide="check"></i></span>
        </button>`).join("");
      icons();
      return;
    }
    grid.innerHTML = cards.map((card, i) => `
      <button class="image-tile ${escape(card.world || state.world)}" data-id="${escape(card.id)}" type="button"
        aria-label="${i + 1} 号：${escape(card.name)}" aria-pressed="false" ${preview ? "disabled" : ""}>
        <span class="tile-number">${String(i + 1).padStart(2, "0")}</span>
        <img src="${escape(card.image)}" alt="${escape(card.name)}" draggable="false" width="360" height="360">
        <span class="tile-status"><i data-lucide="check"></i></span>
        <span class="tile-name" ${settings.showNames ? "" : "hidden"}>${escape(card.name)}</span>
      </button>`).join("");
    icons();
  }
  function previewCards() {
    if (custom()) return makeQuestion(customBank.questions[0]).cards;
    const ids = state.world === "pokemon"
      ? ["p1", "p4", "p7", "p25", "p133", "p39", "p94", "p143", "p470"]
      : ["g-venti", "g-klee", "g-barbara", "g-keqing", "g-zhongli", "g-ganyu", "g-diluc", "g-mona", "g-xiangling"];
    return ids.map(id => characters.find(card => card.id === id)).filter(Boolean);
  }
  function reset() {
    clearTimeout(autoNext);
    cleanupDrag();
    stopTimer();
    Object.assign(state, {
      phase: "ready", rounds: [], index: 0, selected: new Set(), results: [],
      awarded: false, sequence: settings.attempts + 1
    });
    if ($("result-dialog").open) $("result-dialog").close();
    $("question-kicker").textContent = textMode ? "文字入口 · 等待验证" : "次元入口 · 等待验证";
    if ($("question-type-badge")) $("question-type-badge").hidden = true;
    if ($("stem-image")) $("stem-image").hidden = true;
    $("question-title").textContent = custom() ? customBank.title : "来认领你的二次元身份";
    $("question-meta").innerHTML = `<span>${escape(worldName())}${custom() ? "" : "题库"}${difficultyName() ? ` · ${difficultyName()}` : ""}</span><span>NO. ${String(state.sequence).padStart(3, "0")}</span>`;
    $("selection-count").textContent = "尚未开始";
    $("answer-feedback").hidden = true;
    $("drop-zone").hidden = true;
    $("image-grid").classList.remove("drag-mode", "seamless");
    applyModeCopy();
    timerReady();
    renderCards(previewCards(), true);
    setButton("开始验证", "arrow-right");
    updateControls();
    updateSidebar();
    updateAuthor();
  }
  /* 预加载：单张失败时用 decode/createImageBitmap 兜底重试，仍失败则记录后放行，绝不阻断开局 */
  function preload(cards) {
    const failed = [];
    /* 单张图片最多等 6 秒：浏览器偶发不触发加载事件时，超时放行以免卡在「图片载入中」 */
    const loadOne = card => new Promise(resolve => {
      const img = new Image();
      let settled = false;
      const finish = ok => { if (!settled) { settled = true; resolve(ok); } };
      img.onload = () => finish(img.naturalWidth > 0);
      img.onerror = () => finish(false);
      img.src = card.image;
      setTimeout(() => finish(false), 6000);
    });
    const decodeFallback = async card => {
      try {
        const blob = await Promise.race([
          fetch(card.image).then(response => response.blob()),
          new Promise((_, reject) => setTimeout(() => reject(new Error("timeout")), 4000))
        ]);
        return await createImageBitmap(blob).then(() => true).catch(() => false);
      } catch { return false; }
    };
    return Promise.all(cards.map(async card => {
      if (!imageCache.has(card.image)) {
        const pending = (async () => {
          let ok = await loadOne(card);
          if (!ok) { await new Promise(r => setTimeout(r, 300)); ok = await loadOne(card); }
          if (!ok) ok = await decodeFallback(card);
          if (!ok) failed.push(card);
          return ok;
        })();
        imageCache.set(card.image, pending);
      }
      return imageCache.get(card.image);
    })).then(() => {
      failed.forEach(card => imageCache.delete(card.image)); /* 失败不缓存，下次自动重试 */
      return failed;
    });
  }
  async function beginQuestion() {
    clearTimeout(autoNext);
    cleanupDrag();
    /* 防御：没有可出的题时直接结算，绝不卡在「图片载入中」 */
    if (!current()) { showResult(); return; }
    state.phase = "loading";
    state.selected.clear();
    state.dragMistakes = 0;
    pendingDrag = null;
    $("answer-feedback").hidden = true;
    /* 每道题按自己的题型渲染：无图选项 → 文字选择题，有图 → 九宫格图片题 */
    const pendingQuestion = current();
    if (pendingQuestion) { textMode = isTextQuestion(pendingQuestion); applyModeCopy(); }
    $("question-kicker").textContent = textMode ? "正在整理文字选项" : "图片载入中";
    setButton(textMode ? "正在准备" : "图片加载中", "loader-circle", true);
    updateControls();
    /* 文字模式无需加载图片，直接进入；图片模式做 best-effort 预加载 */
    const failedCards = current() && !textMode ? await preload(current().cards) : [];
    if (failedCards.length) {
      /* 后台继续补救：稍后重试，成功后直接刷新当前题目画面 */
      const retryCards = [...failedCards];
      setTimeout(async () => {
        for (let attempt = 0; attempt < 4; attempt++) {
          await new Promise(resolve => setTimeout(resolve, 1200));
          const stillFailed = await preload(retryCards);
          if (!stillFailed.length) {
            if (current() && state.phase === "active") renderCards(current().cards);
            toast("刚才没能显示的图片已恢复。");
            break;
          }
        }
      }, 0);
      toast(`${failedCards.length} 张图片暂时没能显示，题目照常进行；稍后会自动恢复，也可以重新开始。`);
    }
    state.phase = "active";
    const question = current();
    const multi = textMode && question.correctIds.length > 1;
    $("question-kicker").textContent = textMode ? (multi ? "多选题 · 请选择所有符合的选项" : "单选题 · 请选择一项")
      : question.mode === "drag" ? "请拖入所有目标图片" : question.mode === "replace" ? "请点选目标，直到全部消失" : "请选择所有";
    const typeBadge = $("question-type-badge");
    if (typeBadge) {
      typeBadge.hidden = !textMode;
      typeBadge.textContent = multi ? "多选题 · 可多选" : "单选题 · 选一项";
      typeBadge.classList.toggle("multi", multi);
    }
    $("question-title").textContent = question.title;
    const stemWrap = $("stem-image"), stemImg = $("stem-image-img");
    if (stemWrap && stemImg) {
      stemWrap.hidden = !question.stemImage;
      if (question.stemImage) stemImg.src = question.stemImage;
      else stemImg.removeAttribute("src");
    }
    const questionAuthor = String(question.author || "").trim();
    $("question-author").hidden = !questionAuthor;
    $("question-author").textContent = questionAuthor ? `出题人 · ${questionAuthor}` : "";
    $("question-meta").innerHTML = `<span>${escape(worldName())}${difficultyName() ? ` · ${difficultyName()}` : ""}</span><span>第 ${state.index + 1} / ${total()} ${levels() ? "关" : "题"}</span>`;
    renderCards(question.cards);
    $("image-grid").classList.toggle("drag-mode", question.mode === "drag");
    $("image-grid").classList.toggle("seamless", question.sliced === true);
    $("drop-zone").hidden = question.mode !== "drag";
    $("drop-zone").disabled = question.mode !== "drag";
    $("drop-title").textContent = question.targetName || question.title;
    $("drop-images").replaceChildren();
    $("drop-count").textContent = `0 / ${question.correctIds.length}`;
    $("selection-count").textContent = textMode ? "已选择 0 项" : "已选择 0 张";
    setButton(question.mode === "drag" ? "移入目标区" : question.mode === "replace" ? "验证" : "确认选择", question.mode === "drag" ? "move-down" : "arrow-right", question.mode !== "replace");
    state.duration = duration();
    timerReady();
    state.deadline = Date.now() + state.duration * 1000;
    lastTimer = -1;
    stopTimer();
    if (state.duration) state.timer = setInterval(updateTimer, 100);
    updateTimer();
    updateControls();
    updateSidebar();
    $("image-grid").querySelector("button")?.focus({ preventScroll: true });
  }
  async function start() {
    if (state.phase !== "ready") return;
    if (custom()) {
      /* 从难度卡进入按难度抽题；从 IP 题库进入（scope 为空）不区分难度，全部题目混着出 */
      const wanted = !scope ? null : scope === "hard" ? "hard" : "easy";
      let bag = activePool().flatMap(bank => bank.questions.filter(q => (!wanted || (q.difficulty || "easy") === wanted))
        .map(q => ({ q, categories: bank.categories })));
      if (!bag.length) {
        bag = activePool().flatMap(bank => bank.questions.map(q => ({ q, categories: bank.categories })));
        if (bag.length && wanted) toast(`这个 IP 暂无${scope === "hard" ? "困难" : "简单"}题目，本次使用全部题目出题。`);
      }
      const wantedTotal = custom() ? customBank.rounds : 3;
      if (bag.length && bag.length < wantedTotal) {
        toast(wanted
          ? `这个 IP 在${scope === "hard" ? "困难" : "简单"}难度下只有 ${bag.length} 道题，本局按 ${bag.length} 题进行；可在题库管理里补充题量。`
          : `这个 IP 目前只有 ${bag.length} 道题，本局按 ${bag.length} 题进行；可在题库管理里补充题量。`);
      }
      state.rounds = E.shuffle(bag, Math.random).slice(0, wantedTotal).map(item => B.playable(item.q, E, Math.random, item.categories));
    } else {
      /* 简单难度＝内置题组，按难度换规则池：简单=常见属性/元素，困难=冷门属性与武器类 */
      state.rounds = E.buildRounds(characters, state.world, Math.random, state.difficulty === "hard" ? "hard" : "easy");
    }
    updateLevelBanner();
    state.index = 0;
    if (!preview) { state.sequence = ++settings.attempts; persist(); }
    sound("tick");
    await beginQuestion();
  }
  function selectCard(id) {
    if (!active()) return;
    if (state.duration && Date.now() >= state.deadline) { submit(true); return; }
    const question = current();
    if (question.mode === "replace") {
      const result = B.replace(question, id);
      if (!result) return;
      if (result.incorrect) { toast("这张不是目标图片。"); sound("fail"); }
      else { renderCards(question.cards); sound("tick"); }
      $("selection-count").textContent = `已识别 ${question.replacements} 张`;
      return;
    }
    if (question.mode === "drag") {
      pendingDrag = pendingDrag === id ? null : id;
      $("image-grid").querySelectorAll(".image-tile").forEach(tile => {
        tile.classList.toggle("selected", tile.dataset.id === pendingDrag);
        tile.setAttribute("aria-pressed", String(tile.dataset.id === pendingDrag));
      });
      $("main-button").disabled = !pendingDrag;
      return;
    }
    if (state.selected.has(id)) state.selected.delete(id);
    else state.selected.add(id);
    const button = $("image-grid").querySelector(`[data-id="${id}"]`);
    button.classList.toggle("selected", state.selected.has(id));
    button.setAttribute("aria-pressed", String(state.selected.has(id)));
    $("selection-count").textContent = `已选择 ${state.selected.size} ${textMode ? "项" : "张"}`;
    $("main-button").disabled = state.selected.size === 0;
  }
  function reveal(result) {
    const question = current();
    const expected = new Set(question.correctIds);
    $("image-grid").querySelectorAll(textMode ? ".text-tile" : ".image-tile").forEach(button => {
      const id = button.dataset.id;
      const selected = state.selected.has(id);
      button.disabled = true;
      button.classList.remove("selected");
      const status = expected.has(id) ? (selected ? "correct" : "missed") : selected ? "incorrect" : "";
      if (status) button.classList.add(status);
      const statusEl = button.querySelector(".tile-status");
      if (statusEl) statusEl.innerHTML = status
        ? `<i data-lucide="${status === "incorrect" ? "x" : status === "missed" ? "plus" : "check"}"></i>` : "";
      const nameEl = button.querySelector(".tile-name");
      if (nameEl) nameEl.hidden = false;
    });
    const answers = question.cards.filter(c => expected.has(c.id)).map(c => c.name).join("、");
    const heading = result.correct ? "验证正确，确认为同好。" : result.timedOut ? "时间到，本题未通过。" : "验证未通过，再仔细看看。";
    const unit = textMode ? "项" : "张";
    const single = textMode && question.correctIds.length === 1;
    const detail = question.mode === "replace"
      ? `已识别 ${question.replacements} 张目标图片。${result.extra.length ? `误选 ${result.extra.length} 次。` : ""}${result.missed.length ? `还剩 ${result.missed.length} 张目标。` : ""}`
      : result.correct ? `正确选项：${answers}`
      : single ? `正确答案是：${answers}`
      : `正确选项：${answers}。${result.extra.length ? `多选 ${result.extra.length} ${unit}。` : ""}${result.missed.length ? `漏选 ${result.missed.length} ${unit}。` : ""}`;
    $("answer-feedback").innerHTML = `<strong>${heading}</strong><span>${escape(detail)}</span>`;
    $("answer-feedback").classList.toggle("failure", !result.correct);
    $("answer-feedback").hidden = false;
    icons();
  }
  function submit(timedOut = false) {
    if (!active()) return;
    timedOut ||= !!state.duration && Date.now() >= state.deadline;
    state.phase = "feedback";
    stopTimer();
    cleanupDrag();
    $("drop-zone").disabled = true;
    let result = current().mode === "replace" ? B.gradeReplacement(current(), timedOut) : E.grade(current(), state.selected, timedOut);
    if (current().mode === "drag" && state.dragMistakes && !levels()) {
      result = { ...result, correct: false, extra: Array.from({ length: state.dragMistakes }, () => "incorrect") };
    }
    /* 答错不重试：结果计入后直接进入下一题 */
    state.results.push(result);
    reveal(result);
    $("selection-count").textContent = result.correct ? "本题通过" : result.timedOut ? "本题超时" : "本题未通过";
    sound(result.correct ? "success" : "fail");
    if (state.index === total() - 1) {
      finish();
    } else {
      setButton(levels() ? "进入下一关" : "下一题", "arrow-right");
      updateControls();
      updateSidebar();
      if (levels()) autoNext = setTimeout(nextQuestion, 850);
    }
  }
  function finish() {
    if ($("confirm-dialog").open) $("confirm-dialog").close();
    confirmAction = null;
    const passed = correctCount() >= required();
    state.phase = "finished";
    if (passed && !state.awarded) {
      state.awarded = true;
      if (!preview) { settings.passed += 1; persist(); }
    }
    setButton("查看验证结果", "badge-check");
    updateControls();
    updateSidebar();
    showResult();
  }
  function showResult() {
    const passed = state.awarded;
    const dialog = $("result-dialog");
    dialog.classList.remove("review");
    dialog.classList.toggle("failed", !passed);
    $("result-number").textContent = `NO. ${String(state.sequence).padStart(3, "0")}`;
    $("result-emblem").innerHTML = `<i data-lucide="${passed ? "badge-check" : "bot"}"></i>`;
    $("result-eyebrow").textContent = passed ? "HUMAN CONFIRMED" : "VERIFICATION INCOMPLETE";
    const pool = activePool();
    const singleIp = new Set(pool.map(item => item.title)).size === 1;
    const builtinCopy = {
      pokemon: ["图鉴检定通过，训练家准备就绪！", "欢迎来到宝可梦的世界，新的相遇正等着你。"],
      genshin: ["冒险考验通过，向着星辰与深渊！", "欢迎回到提瓦特，下一段旅程正在等你。"]
    };
    const fallback = custom()
      ? ["跨次元挑战通过，精彩表现值得喝彩！", "欢迎继续探索更多作品的世界。"]
      : (builtinCopy[state.world] || ["验证通过，你很二次元！", "欢迎入境二次元。"]);
    const slogan = (singleIp && pool.map(item => String(item.passMessage || "").trim()).find(Boolean)) || fallback[0];
    const welcome = (singleIp && pool.map(item => String(item.welcomeMessage || "").trim()).find(Boolean)) || fallback[1];
    $("result-title").textContent = passed
      ? slogan
      : "本次身份确认失败";
    $("result-copy").textContent = passed
      ? `共 ${total()} 题答对 ${correctCount()} 题，${welcome}`
      : "本轮未达到通关题数，再来挑战吧。";
    if (preview) $("result-copy").textContent = "草稿试玩结束，本次不计入集章记录。";
    $("result-score").innerHTML = state.results.map((result, i) =>
      `<span class="${result.correct ? "" : "failed"}"><i data-lucide="${result.correct ? "check" : "x"}"></i>第 ${i + 1} 题</span>`
    ).join("");
    $("result-stamp").hidden = !passed || preview;
    /* 结算署名：按本轮答对题目的出题人；同一人直接署名，多人列出所有名字；答对题都未填出题人时回退题库作者 */
    const answeredAuthors = [];
    state.rounds.forEach((question, i) => {
      if (!state.results[i]?.correct) return;
      const name = String(question?.author || "").trim();
      if (name && !answeredAuthors.includes(name)) answeredAuthors.push(name);
    });
    const author = answeredAuthors.join("、");
    if (author) {
      $("result-author").innerHTML = `<i data-lucide="pen-line"></i><span>本轮出题：<strong>${escape(author)}</strong></span>`;
      $("result-author").hidden = false;
    } else {
      const bankAuthor = [...new Set(activePool().map(bank => String(bank.author || "").trim()).filter(Boolean))].join("、");
      $("result-author").innerHTML = bankAuthor ? `<i data-lucide="pen-line"></i><span>题库作者：<strong>${escape(bankAuthor)}</strong></span>` : "";
      $("result-author").hidden = !bankAuthor;
    }
    $("result-primary").innerHTML = `<span>下一位玩家</span><i data-lucide="arrow-right"></i>`;
    $("result-secondary").textContent = "查看本轮结果";
    icons();
    if (!dialog.open) dialog.showModal();
  }
  function confirm(title, copy, action) {
    confirmAction = action;
    $("confirm-title").textContent = title;
    $("confirm-copy").textContent = copy;
    $("confirm-dialog").showModal();
  }
  function nextQuestion() {
    if (state.phase !== "feedback") return;
    clearTimeout(autoNext);
    state.index += 1;
    beginQuestion();
  }
  function cleanupDrag() {
    pointer?.ghost?.remove();
    pointer?.tile?.classList.remove("dragging");
    pointer = null;
    $("drop-zone").classList.remove("over");
  }
  function dropCard(id) {
    if (!id || !active() || current().mode !== "drag" || state.selected.has(id)) return;
    if (state.duration && Date.now() >= state.deadline) { submit(true); return; }
    pendingDrag = null;
    $("image-grid").querySelectorAll(".selected").forEach(tile => {
      tile.classList.remove("selected"); tile.setAttribute("aria-pressed", "false");
    });
    $("main-button").disabled = true;
    if (!current().correctIds.includes(id)) {
      state.dragMistakes++;
      toast("这张不属于目标分类，再看看。"); sound("fail");
      return;
    }
    state.selected.add(id);
    const tile = $("image-grid").querySelector(`[data-id="${id}"]`);
    tile.classList.add("delivered"); tile.disabled = true;
    const image = tile.querySelector("img").cloneNode();
    $("drop-images").append(image);
    $("drop-count").textContent = `${state.selected.size} / ${current().correctIds.length}`;
    $("selection-count").textContent = `已移入 ${state.selected.size} 张`;
    sound("tick");
    if (state.selected.size === current().correctIds.length) submit();
  }
  $("drop-zone").addEventListener("click", () => dropCard(pendingDrag));
  $("image-grid").addEventListener("pointerdown", event => {
    const tile = event.target.closest(".image-tile");
    if (!active() || current().mode !== "drag" || !tile || tile.disabled || event.button !== 0 || pointer) return;
    pointer = { id: event.pointerId, tile, x: event.clientX, y: event.clientY, ghost: null };
    tile.setPointerCapture(event.pointerId);
  });
  $("image-grid").addEventListener("pointermove", event => {
    if (!pointer || pointer.id !== event.pointerId) return;
    if (!pointer.ghost && Math.hypot(event.clientX - pointer.x, event.clientY - pointer.y) > 6) {
      const rect = pointer.tile.getBoundingClientRect();
      pointer.ghost = pointer.tile.querySelector("img").cloneNode();
      pointer.ghost.className = "drag-ghost";
      pointer.ghost.style.width = `${rect.width * .8}px`;
      pointer.ghost.style.height = `${rect.height * .8}px`;
      pointer.ghost.setAttribute("aria-hidden", "true");
      document.body.append(pointer.ghost);
      pointer.tile.classList.add("dragging");
    }
    if (!pointer.ghost) return;
    pointer.ghost.style.left = `${event.clientX - pointer.ghost.width / 2}px`;
    pointer.ghost.style.top = `${event.clientY - pointer.ghost.height / 2}px`;
    const rect = $("drop-zone").getBoundingClientRect();
    $("drop-zone").classList.toggle("over", event.clientX >= rect.left && event.clientX <= rect.right && event.clientY >= rect.top && event.clientY <= rect.bottom);
    event.preventDefault();
  });
  $("image-grid").addEventListener("pointerup", event => {
    if (!pointer || pointer.id !== event.pointerId) return;
    const id = pointer.tile.dataset.id;
    const moved = !!pointer.ghost, over = $("drop-zone").classList.contains("over");
    cleanupDrag();
    if (moved) {
      suppressClick = true;
      setTimeout(() => { suppressClick = false; }, 0);
      if (over) dropCard(id);
    }
  });
  $("image-grid").addEventListener("pointercancel", cleanupDrag);
  $("image-grid").addEventListener("click", event => {
    if (suppressClick) return;
    const tile = event.target.closest("[data-id]");
    if (tile && !tile.disabled) selectCard(tile.dataset.id);
  });
  $("main-button").addEventListener("click", () => {
    if (state.phase === "ready") start();
    else if (active()) { if (current().mode === "drag") dropCard(pendingDrag); else submit(); }
    else if (state.phase === "feedback") nextQuestion();
    else if (state.phase === "finished") showResult();
  });
  $("restart-button").addEventListener("click", () => {
    if (state.phase === "ready") { reset(); return; }
    confirm("结束当前挑战？", "当前答题进度将清空，下一位玩家可以开始新的验证。", reset);
  });
  document.querySelector(".theme-options")?.addEventListener("click", event => {
    const button = event.target.closest("[data-world]");
    if (!button || locked()) return;
    if (button.dataset.bank) { selectBank(Number(button.dataset.bank)); return; }
    if (state.world === button.dataset.world) return;
    state.world = button.dataset.world;
    settings.world = state.world;
    persist();
    reset();
    updateLevelBanner();
  });
  $("mobile-bank-select").addEventListener("change", event => {
    if (locked()) return;
    const value = event.target.value;
    const selector = value.startsWith("bank-")
      ? `[data-bank="${value.slice(5)}"]`
      : `[data-world="${value}"]:not([data-bank])`;
    document.querySelector(".theme-options")?.querySelector(selector)?.click();
  });
  $("result-primary").addEventListener("click", () => {
    reset(); $("main-button").focus({ preventScroll: true });
  });
  $("result-secondary").addEventListener("click", () => $("result-dialog").close());
  $("settings-button").addEventListener("click", () => {
    if (locked()) return;
    $("duration").value = String(duration());
    $("duration").disabled = true;
    $("show-names").checked = settings.showNames;
    $("sound-enabled").checked = settings.sound;
    $("settings-attempts").textContent = String(settings.attempts);
    $("settings-passed").textContent = String(settings.passed);
    $("settings-dialog").showModal();
  });
  $("settings-form").addEventListener("submit", event => {
    event.preventDefault();
    settings.duration = defaults.duration;
    settings.showNames = $("show-names").checked;
    settings.sound = $("sound-enabled").checked;
    persist();
    $("settings-dialog").close();
    if (state.phase === "ready") reset();
    sound("success");
    toast("摊位设置已保存");
  });
  $("clear-stats").addEventListener("click", () => {
    confirm("清空本机记录？", "累计挑战与累计通过人次将归零，此操作无法撤销。", () => {
      settings.attempts = 0;
      settings.passed = 0;
      persist();
      $("settings-attempts").textContent = "0";
      $("settings-passed").textContent = "0";
      updateSidebar();
    });
  });
  $("confirm-action").addEventListener("click", () => {
    $("confirm-dialog").close();
    const action = confirmAction;
    confirmAction = null;
    action?.();
  });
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
  document.addEventListener("visibilitychange", updateTimer);
  window.addEventListener("pagehide", stopTimer);
  window.addEventListener("pageshow", event => {
    if (event.persisted && active()) {
      updateTimer();
      if (active() && state.duration) state.timer = setInterval(updateTimer, 100);
    }
  });
  state.phase = "loading";
  setButton("读取题库中", "loader-circle", true);
  updateControls();
  /* 全局挑战规则：混合挑战与文字挑战各自的答题数/通关题数，互不影响；
     IP 题库使用每个题库自己的设置。读取失败时用默认值。 */
  let challengeRules = { mix: { rounds: 3, required: 2 }, text: { rounds: 10, required: 6 } };
  function pickRule(rule) {
    const rounds = Number(rule?.rounds), required = Number(rule?.required);
    return Number.isInteger(rounds) && rounds >= 1 && rounds <= 20 &&
      Number.isInteger(required) && required >= 1 && required <= rounds ? { rounds, required } : null;
  }
  async function loadChallengeRules() {
    if (location.protocol === "file:") return;
    try {
      const response = await fetch("data/rules.json", { signal: AbortSignal.timeout(5000) });
      if (!response.ok) return;
      const rules = await response.json();
      const mix = pickRule(rules.mix), text = pickRule(rules.text);
      if (mix) challengeRules.mix = mix;
      if (text) challengeRules.text = text;
    } catch {}
  }
  let loadFailure = "";
  /* 题库列表（按难度归组显示） */
  if (location.protocol !== "file:") {
    try {
      const response = await fetch("data/banks.json", { signal: AbortSignal.timeout(20000) });
      if (response.ok) banksList = (await response.json()).banks || [];
    } catch {}
  }
  await loadChallengeRules();
  if (params.has("draft")) {
    try {
      const draft = await B.localGet();
      const question = draft.questions.find(q => q.id === params.get("draft"));
      if (!question) throw new Error("找不到这道本机草稿，请返回题库管理重新试玩。");
      customBank = B.validate({ ...draft, flow: "levels", rounds: 1, required: 1, questions: [{ ...question, review: false }] }, true);
      preview = true;
      $("preview-banner").hidden = false;
    } catch (error) {
      loadFailure = /timed out|timeout|abort/i.test(error.message) || error.name === "TimeoutError"
        ? "题库加载超时（网络较慢或题库较大），请检查网络后刷新重试。"
        : error.message;
    }
  } else if (params.has("demo") && location.protocol !== "file:") {
    try {
      const response = await fetch("example-bank.json", { signal: AbortSignal.timeout(10000) });
      if (!response.ok) throw new Error("示例无法载入。");
      customBank = B.validate(await response.json(), true);
    } catch { loadFailure = "示例题库无法读取，请刷新重试。"; }
  }
  applyModeCopy();
  renderThemeButtons();
  if (customBank) {
    /* 草稿试玩 / 示例预览：直接以该题库开局，模式跟随题库 */
    answerMode = customBank.mode === "text" ? "text" : "image";
    textMode = answerMode === "text";
    applyModeCopy();
    state.world = "custom";
    settings.world = "custom";
    renderThemeButtons();
  } else if (state.world === "custom") {
    state.world = "pokemon";
    settings.world = "pokemon";
  }
  if (scope === "hard" && !customBank && !bankGroups(scope).length && !loadFailure) {
    loadFailure = "还没有已发布的题库：请进入题库管理创建题库并发布。";
  }
  if (loadFailure) {
    $("bank-error").textContent = loadFailure;
    $("bank-error").hidden = false;
    $("question-title").textContent = "题库暂不可用";
    setButton("题库未就绪", "alert-circle", true);
    document.querySelectorAll("[data-world]").forEach(button => { button.disabled = true; });
    $("settings-button").disabled = true;
    $("restart-button").disabled = true;
  } else if (textOnly && !customBank && banksList.length) {
    /* 首页「文字挑战」入口：按简单 / 困难分别抽纯文字选择题，规则在题库管理「挑战规则」中设置 */
    await selectDifficultyMix(scope, challengeRules.text.rounds, challengeRules.text.required);
  } else if (params.has("bank") && !customBank) {
    /* 从首页 IP 题库直达：载入指定题库（同名题库组一起加载） */
    const bankId = Number(params.get("bank"));
    if (Number.isSafeInteger(bankId) && banksList.some(item => item.id === bankId)) await selectBank(bankId, true);
    else reset();
  } else if (scope === "hard" && bankGroups(scope).length && !customBank) {
    /* 困难难度卡：加载所有含困难题的题库（图片+文字），混合抽题 */
    await selectDifficultyMix("hard", challengeRules.mix.rounds, challengeRules.mix.required);
  } else if (scope === "easy" && bankGroups("easy").length && !customBank) {
    /* 简单难度卡：加载所有含简单题的题库（图片+文字），混合抽题 */
    await selectDifficultyMix("easy", challengeRules.mix.rounds, challengeRules.mix.required);
  } else if (!scope && banksList.length && params.get("world") === "custom") {
    await selectBank(banksList[0].id, true);
  } else if (characters.length < 18 && !customBank) {
    $("question-title").textContent = "题库文件未能载入";
    setButton("题库未就绪", "alert-circle", true);
    $("selection-count").textContent = "缺少角色素材";
    document.querySelectorAll("[data-world]").forEach(button => { button.disabled = true; });
    $("settings-button").disabled = true;
    $("restart-button").disabled = true;
  } else {
    reset();
  }
  updateLevelBanner();
})();
