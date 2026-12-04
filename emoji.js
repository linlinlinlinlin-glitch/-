(async function () {
  "use strict";
  const $ = id => document.getElementById(id);
  const escape = text => String(text).replace(/[&<>"']/g, ch => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[ch]);

  /* ============ 图标类型库：五种类型，每类 12 个图标 ============ */
  const EMOJI = {
    "动物": ["🐶", "🐱", "🐼", "🐷", "🐸", "🐵", "🐯", "🦁", "🐮", "🐔", "🐰", "🦊"],
    "水果": ["🍎", "🍌", "🍇", "🍉", "🍓", "🍑", "🍍", "🥝", "🍊", "🍋", "🍒", "🥥"],
    "交通": ["🚗", "🚌", "🚲", "✈️", "🚀", "🚢", "🚕", "🚓", "🏍️", "🚂", "🚁", "⛵"],
    "表情": ["😀", "😍", "😎", "🤔", "😴", "🥳", "😢", "🤩", "😡", "🤯", "😱", "🤗"],
    "食物": ["🍔", "🍕", "🍜", "🍣", "🍩", "🍰", "🍟", "🌮", "🥗", "🍦", "🍫", "🍿"]
  };
  const TYPES = Object.keys(EMOJI);
  /* 幼儿难度只使用这两个分类 */
  const TODDLER_TYPES = ["动物", "水果"];

  /* ============ 三档难度 ============ */
  const LEVELS = {
    toddler: { key: "toddler", name: "幼儿", mode: "click", decoys: 1, targets: 3, seconds: 30, rounds: 3, pass: 3, retry: true,
      sub: "点选 · 动物水果" },
    easy: { key: "easy", name: "简单", mode: "click", decoys: 1, targets: 3, seconds: 30, rounds: 3, pass: 3, retry: true,
      sub: "点选 · 单干扰 · 30 秒" },
    hard: { key: "hard", name: "困难", mode: "drag", decoys: 2, targets: 3, seconds: 30, rounds: 3, pass: 2, retry: false,
      sub: "拖拽 · 双干扰 · 30 秒" }
  };
  const noteFor = (level, type) => level.key === "toddler"
    ? `幼儿难度：只在<b>动物</b>和<b>水果</b>里出题。选出所有属于目标分类的图标，共 9 格，每题30秒；选错可<b>重试本关</b>，三关全过即通关。`
    : level.key === "easy"
      ? `选出所有<b>${type}</b>图标。只混入 <b>1</b> 个干扰分类，共 9 格，每题30秒；答错可<b>重试本关</b>，三关全过即通关。`
      : `把 <b>${type}</b>图标全部拖入目标区。混入 <b>2</b> 个干扰分类，每关 <b>30</b> 秒；误拖或超时本题即失败且<b>不能重试</b>，三关答对两关通关。`;

  /* ============ 本机统计 ============ */
  const storageKey = "dimension-emoji-v1";
  const params = new URLSearchParams(location.search);
  const requestedLevel = params.get("level");
  let saved = {};
  try { saved = JSON.parse(localStorage.getItem(storageKey) || "{}") || {}; } catch { saved = {}; }
  const settings = {
    type: TYPES.includes(saved.type) ? saved.type : TYPES[0],
    level: LEVELS[requestedLevel] ? requestedLevel : LEVELS[saved.level] ? saved.level : "easy",
    attempts: Number.isSafeInteger(saved.attempts) && saved.attempts >= 0 ? saved.attempts : 0,
    passed: Number.isSafeInteger(saved.passed) && saved.passed >= 0 ? saved.passed : 0
  };
  if (LEVELS[requestedLevel]) { settings.level = requestedLevel; }
  function persist() {
    try { localStorage.setItem(storageKey, JSON.stringify(settings)); }
    catch { toast("当前浏览器无法保存记录，本次仍可正常游玩。"); }
  }

  const state = {
    phase: "ready", type: settings.type, level: settings.level,
    rounds: [], index: 0, selected: new Set(), results: [],
    deadline: 0, timer: null, mistakes: 0, awarded: false, sequence: settings.attempts + 1
  };
  let counter = 0, autoNext = null, pendingDrag = null, pointer = null, suppressClick = false;
  let confirmAction = null, toastTimer = null, lastTimer = -1;

  const cfg = () => LEVELS[state.level];
  const shuffle = items => {
    const copy = [...items];
    for (let i = copy.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [copy[i], copy[j]] = [copy[j], copy[i]];
    }
    return copy;
  };
  const total = () => cfg().rounds;
  const required = () => cfg().pass;
  const dragMode = () => cfg().mode === "drag";
  const active = () => state.phase === "active";
  const locked = () => ["active", "loading", "feedback", "retry"].includes(state.phase);
  const correctCount = () => state.results.filter(r => r.correct).length;
  const current = () => state.rounds[state.index];

  function icons() { window.lucide?.createIcons({ attrs: { "aria-hidden": "true" } }); }
  function toast(message) {
    clearTimeout(toastTimer);
    $("toast").textContent = message;
    $("toast").hidden = false;
    toastTimer = setTimeout(() => { $("toast").hidden = true; }, 2600);
  }
  function setButton(text, icon, disabled = false) {
    $("main-button").innerHTML = `<span>${text}</span><i data-lucide="${icon}"></i>`;
    $("main-button").disabled = disabled;
    icons();
  }

  /* ============ 出题：固定 9 格，目标 3 张 + 干扰分类均分剩余格子 ============ */
  function buildQuestion(level, type) {
    const config = LEVELS[level];
    const toddler = level === "toddler";
    const targetType = toddler ? TODDLER_TYPES[Math.floor(Math.random() * TODDLER_TYPES.length)] : type;
    const decoyTypes = toddler
      ? TODDLER_TYPES.filter(name => name !== targetType)
      : shuffle(TYPES.filter(name => name !== targetType)).slice(0, config.decoys);
    const targets = shuffle(EMOJI[targetType]).slice(0, config.targets);
    const slot = 9 - targets.length;
    const pools = decoyTypes.map(name => shuffle(EMOJI[name]));
    const distractors = [];
    for (let i = 0; i < slot; i++) {
      const pool = pools[i % pools.length];
      const pick = pool.shift();
      if (pick) distractors.push(pick);
    }
    const tiles = shuffle([
      ...targets.map(value => ({ value, correct: true })),
      ...distractors.map(value => ({ value, correct: false }))
    ]).map((tile, i) => ({ id: `q${++counter}-${i}`, emoji: tile.value, correct: tile.correct }));
    return {
      id: `round-${counter}`,
      target: targetType,
      decoys: decoyTypes,
      mode: config.mode,
      tiles,
      correctIds: tiles.filter(tile => tile.correct).map(tile => tile.id)
    };
  }
  function previewTiles() {
    const list = shuffle(TYPES.flatMap(name => EMOJI[name])).slice(0, 9);
    return list.map((value, i) => ({ id: `preview-${i}`, emoji: value, correct: false, name: value }));
  }

  function renderTiles(tiles, preview = false) {
    $("icon-grid").classList.toggle("is-preview", preview);
    $("icon-grid").innerHTML = tiles.map((tile, i) => `
      <button class="image-tile icon-tile" data-id="${escape(tile.id)}" type="button"
        aria-label="${i + 1} 号图标 ${escape(tile.emoji)}" aria-pressed="false" ${preview ? "disabled" : ""}>
        <span class="tile-number">${String(i + 1).padStart(2, "0")}</span>
        <span class="emoji" aria-hidden="true">${escape(tile.emoji)}</span>
        <span class="tile-status"><i data-lucide="check"></i></span>
      </button>`).join("");
    icons();
  }

  /* ============ 侧栏渲染 ============ */
  function renderSidebar() {
    $("type-options").innerHTML = TYPES.map(name => `
      <button class="theme-button" data-type="${name}" aria-pressed="false">
        <span class="theme-emoji" aria-hidden="true">${EMOJI[name][0]}</span><span>${name}</span>
        <i class="theme-check" data-lucide="check"></i>
      </button>`).join("");
    $("level-options").innerHTML = Object.values(LEVELS).map(level => `
      <button class="theme-button level-button" data-level="${level.key}" aria-pressed="false">
        <span class="level-name">${level.name}</span><span class="level-sub">${level.sub}</span>
      </button>`).join("");
    $("type-options").querySelectorAll("[data-type]").forEach(button => {
      button.addEventListener("click", () => {
        if (locked() || state.type === button.dataset.type) return;
        state.type = button.dataset.type;
        settings.type = state.type;
        persist();
        reset();
      });
    });
    $("level-options").querySelectorAll("[data-level]").forEach(button => {
      button.addEventListener("click", () => {
        if (locked() || state.level === button.dataset.level) return;
        state.level = button.dataset.level;
        settings.level = state.level;
        persist();
        reset();
      });
    });
    icons();
  }
  function updateControls() {
    $("type-options").querySelectorAll("[data-type]").forEach(button => {
      const on = button.dataset.type === state.type;
      button.classList.toggle("active", on);
      button.setAttribute("aria-pressed", String(on));
      button.disabled = locked();
    });
    $("level-options").querySelectorAll("[data-level]").forEach(button => {
      const on = button.dataset.level === state.level;
      button.classList.toggle("active", on);
      button.setAttribute("aria-pressed", String(on));
      button.disabled = locked();
    });
    /* 幼儿难度只用动物与水果，隐藏类型选择 */
    const toddler = state.level === "toddler";
    document.querySelector(".theme-section").hidden = toddler;
    $("level-note").innerHTML = noteFor(cfg(), state.type);
    $("challenge-heading").classList.toggle("diff-hard", state.level === "hard");
    $("icon-grid").classList.toggle("toddler", toddler);
    $("restart-button").disabled = state.phase === "loading";
  }
  function updateSidebar() {
    $("round-count").textContent = `${state.results.length} / ${total()}`;
    $("score-total").textContent = ` / ${total()} 关`;
    $("score").textContent = String(correctCount());
    $("total-passed").textContent = String(settings.passed);
    $("round-list").innerHTML = Array.from({ length: total() }, (_, i) => {
      const result = state.results[i];
      const running = i === state.index && ["active", "loading", "retry"].includes(state.phase);
      const style = result ? (result.correct ? "passed" : "failed") : running ? "current" : "";
      const mark = result ? `<i data-lucide="${result.correct ? "check" : "x"}"></i>` : `0${i + 1}`;
      const status = result ? (result.correct ? "已通过" : result.timedOut ? "已超时" : "未通过") : running ? "进行中" : "待挑战";
      return `<li class="round-item ${style}"><span class="round-number">${mark}</span><span>第 ${i + 1} 关</span><span class="round-status">${status}</span></li>`;
    }).join("");
    document.querySelector(".pass-preview").classList.toggle("earned", state.awarded);
    $("pass-status").textContent = state.awarded ? "身份已确认 · 准予集章"
      : state.phase === "finished" ? "本次未通过" : "身份待确认";
    $("rules-note").innerHTML = cfg().pass === total()
      ? `三关全过 · 集章成功<br><span class="secondary-note">${cfg().retry ? "答错可重试本关" : "逐关验证身份"}</span>`
      : `三关答对两关 · 集章成功<br><span class="secondary-note">答错即失去本关机会</span>`;
    icons();
  }

  /* ============ 计时 ============ */
  function stopTimer() { clearInterval(state.timer); state.timer = null; }
  function timerReady() {
    const seconds = cfg().seconds;
    $("timer").textContent = seconds ? String(seconds) : "∞";
    $("timer").setAttribute("aria-label", seconds ? `每关 ${seconds} 秒` : "不限时");
    document.querySelector(".timer-unit").hidden = !seconds;
    $("timer-fill").style.width = "100%";
    $("challenge-heading").classList.remove("urgent");
    $("timer-fill").classList.remove("urgent");
  }
  function updateTimer() {
    if (!active() || !cfg().seconds) return;
    const seconds = Math.max(0, Math.ceil((state.deadline - Date.now()) / 1000));
    $("timer").textContent = String(seconds).padStart(2, "0");
    $("timer").setAttribute("aria-label", `剩余 ${seconds} 秒`);
    $("timer-fill").style.width = `${Math.max(0, (state.deadline - Date.now()) / (cfg().seconds * 1000)) * 100}%`;
    $("challenge-heading").classList.toggle("urgent", seconds <= 5);
    $("timer-fill").classList.toggle("urgent", seconds <= 5);
    lastTimer = seconds;
    if (seconds <= 0) submit(true);
  }

  /* ============ 流程 ============ */
  function reset() {
    clearTimeout(autoNext);
    cleanupDrag();
    stopTimer();
    Object.assign(state, {
      phase: "ready", rounds: [], index: 0, selected: new Set(), results: [],
      mistakes: 0, awarded: false, sequence: settings.attempts + 1
    });
    if ($("result-dialog").open) $("result-dialog").close();
    $("question-kicker").textContent = "分类入口 · 等待验证";
    $("question-title").textContent = state.level === "toddler" ? "请选出所有动物或水果" : `请选出所有${state.type}`;
    $("question-meta").innerHTML = `<span>${state.level === "toddler" ? "幼儿难度" : `${state.type} · ${cfg().name}`}</span><span>NO. ${String(state.sequence).padStart(3, "0")}</span>`;
    $("selection-count").textContent = "尚未开始";
    $("answer-feedback").hidden = true;
    $("drop-zone").hidden = true;
    $("icon-grid").classList.remove("drag-mode");
    timerReady();
    renderTiles(previewTiles(), true);
    setButton("开始挑战", "arrow-right");
    updateControls();
    updateSidebar();
  }

  async function beginQuestion() {
    clearTimeout(autoNext);
    cleanupDrag();
    state.phase = "loading";
    state.selected.clear();
    state.mistakes = 0;
    pendingDrag = null;
    $("answer-feedback").hidden = true;
    setButton("载入中", "loader-circle", true);
    updateControls();
    await new Promise(resolve => setTimeout(resolve, 120));
    const question = current();
    state.phase = "active";
    $("question-kicker").textContent = question.mode === "drag" ? "请拖入所有目标图标" : "请选择所有";
    $("question-title").textContent = question.target;
    $("question-meta").innerHTML = `<span>${cfg().name}</span><span>第 ${state.index + 1} / ${total()} 关</span>`;
    renderTiles(question.tiles);
    $("icon-grid").classList.toggle("drag-mode", question.mode === "drag");
    $("drop-zone").hidden = question.mode !== "drag";
    $("drop-zone").disabled = question.mode !== "drag";
    $("drop-title").textContent = `目标区域 · 所有${question.target}`;
    $("drop-images").replaceChildren();
    $("drop-count").textContent = `0 / ${question.correctIds.length}`;
    $("selection-count").textContent = "已选择 0 个";
    setButton(question.mode === "drag" ? "移入目标区" : "确认选择", question.mode === "drag" ? "move-down" : "arrow-right", question.mode !== "replace" && question.mode !== "drag");
    timerReady();
    state.deadline = Date.now() + cfg().seconds * 1000;
    lastTimer = -1;
    stopTimer();
    if (cfg().seconds) state.timer = setInterval(updateTimer, 100);
    updateTimer();
    updateControls();
    updateSidebar();
    $("icon-grid").querySelector("button")?.focus({ preventScroll: true });
  }

  async function start() {
    if (state.phase !== "ready") return;
    state.rounds = Array.from({ length: total() }, () => buildQuestion(state.level, state.type));
    state.index = 0;
    state.sequence = ++settings.attempts;
    persist();
    await beginQuestion();
  }

  function selectTile(id) {
    if (!active()) return;
    if (cfg().seconds && Date.now() >= state.deadline) { submit(true); return; }
    const question = current();
    if (question.mode === "drag") {
      pendingDrag = pendingDrag === id ? null : id;
      $("icon-grid").querySelectorAll(".icon-tile").forEach(tile => {
        tile.classList.toggle("selected", tile.dataset.id === pendingDrag);
        tile.setAttribute("aria-pressed", String(tile.dataset.id === pendingDrag));
      });
      $("main-button").disabled = !pendingDrag;
      return;
    }
    if (state.selected.has(id)) state.selected.delete(id);
    else state.selected.add(id);
    const tile = $("icon-grid").querySelector(`[data-id="${id}"]`);
    tile.classList.toggle("selected", state.selected.has(id));
    tile.setAttribute("aria-pressed", String(state.selected.has(id)));
    $("selection-count").textContent = `已选择 ${state.selected.size} 个`;
    $("main-button").disabled = state.selected.size === 0;
  }

  function dropTile(id) {
    if (!id || !active()) return;
    const question = current();
    if (question.mode !== "drag" || state.selected.has(id)) return;
    if (Date.now() >= state.deadline) { submit(true); return; }
    pendingDrag = null;
    $("icon-grid").querySelectorAll(".selected").forEach(tile => {
      tile.classList.remove("selected");
      tile.setAttribute("aria-pressed", "false");
    });
    $("main-button").disabled = true;
    const tile = $("icon-grid").querySelector(`[data-id="${id}"]`);
    if (!tile) return;
    if (!question.correctIds.includes(id)) {
      state.mistakes++;
      tile.classList.add("incorrect");
      toast(`这个图标不属于「${question.target}」，本关失败。`);
      submit(false, true);
      return;
    }
    state.selected.add(id);
    tile.classList.add("delivered");
    tile.disabled = true;
    const chip = document.createElement("span");
    chip.className = "emoji-chip";
    chip.textContent = tile.querySelector(".emoji").textContent;
    $("drop-images").append(chip);
    $("drop-count").textContent = `${state.selected.size} / ${question.correctIds.length}`;
    $("selection-count").textContent = `已移入 ${state.selected.size} 个`;
    if (state.selected.size === question.correctIds.length) submit();
  }

  function reveal(result) {
    const question = current();
    const expected = new Set(question.correctIds);
    $("icon-grid").querySelectorAll(".icon-tile").forEach(tile => {
      const id = tile.dataset.id;
      const selected = state.selected.has(id);
      tile.disabled = true;
      tile.classList.remove("selected");
      const status = expected.has(id) ? (selected ? "correct" : "missed") : selected ? "incorrect" : "";
      if (status) tile.classList.add(status);
      tile.querySelector(".tile-status").innerHTML = status
        ? `<i data-lucide="${status === "incorrect" ? "x" : status === "missed" ? "plus" : "check"}"></i>` : "";
    });
    const answers = question.tiles.filter(tile => expected.has(tile.id)).map(tile => tile.emoji).join(" ");
    const heading = result.correct ? "验证正确，分类无误。" : result.timedOut ? "时间到，本关未通过。" : "验证未通过，再看看图标。";
    const detail = result.correct
      ? `目标图标：${answers}`
      : `目标图标：${answers}${result.missed.length ? `。漏选 ${result.missed.length} 个` : ""}${result.extra.length ? `，多选 ${result.extra.length} 个` : ""}。`;
    $("answer-feedback").innerHTML = `<strong>${heading}</strong><span>${escape(detail)}</span>`;
    $("answer-feedback").classList.toggle("failure", !result.correct);
    $("answer-feedback").hidden = false;
    icons();
  }

  function submit(timedOut = false, mistake = false) {
    if (!active()) return;
    timedOut ||= !!cfg().seconds && Date.now() >= state.deadline;
    state.phase = "feedback";
    stopTimer();
    cleanupDrag();
    $("drop-zone").disabled = true;
    const question = current();
    const chosen = new Set(state.selected);
    const expected = new Set(question.correctIds);
    const result = {
      correct: !timedOut && !mistake && chosen.size === expected.size && [...expected].every(id => chosen.has(id)),
      timedOut,
      missed: [...expected].filter(id => !chosen.has(id)),
      extra: [...chosen].filter(id => !expected.has(id)).concat(Array.from({ length: state.mistakes }, () => "mistake"))
    };
    reveal(result);
    $("selection-count").textContent = result.correct ? "本关通过" : result.timedOut ? "本关超时" : "本关未通过";
    if (cfg().retry && !result.correct) {
      state.phase = "retry";
      setButton("重试本关", "rotate-ccw");
      updateControls();
      updateSidebar();
      return;
    }
    state.results.push(result);
    updateSidebar();
    if (state.index === total() - 1) {
      finish();
    } else {
      setButton("进入下一关", "arrow-right");
      updateControls();
      updateSidebar();
      autoNext = setTimeout(() => { if (state.phase === "feedback") { state.index += 1; beginQuestion(); } }, 1100);
    }
  }

  function finish() {
    const passed = correctCount() >= required();
    state.phase = "finished";
    if (passed && !state.awarded) {
      state.awarded = true;
      settings.passed += 1;
      persist();
    }
    setButton("查看验证结果", "badge-check");
    updateControls();
    updateSidebar();
    showResult();
  }

  function showResult() {
    const passed = state.awarded;
    const dialog = $("result-dialog");
    dialog.classList.toggle("failed", !passed);
    dialog.classList.remove("review");
    $("result-number").textContent = `NO. ${String(state.sequence).padStart(3, "0")}`;
    $("result-emblem").innerHTML = `<i data-lucide="${passed ? "badge-check" : "bot"}"></i>`;
    $("result-eyebrow").textContent = passed ? "HUMAN CONFIRMED" : "VERIFICATION INCOMPLETE";
    $("result-title").textContent = passed ? "验证通过，分类高手！" : "本次分类识别失败";
    $("result-copy").textContent = passed
      ? `${cfg().name}难度 · ${state.type} · ${total()} 关答对 ${correctCount()} 关，欢迎入境二次元。`
      : `${cfg().name}难度 · ${state.type} · ${total()} 关答对 ${correctCount()} 关，还差 ${Math.max(0, required() - correctCount())} 关。`;
    $("result-score").innerHTML = state.results.map((result, i) =>
      `<span class="${result.correct ? "" : "failed"}"><i data-lucide="${result.correct ? "check" : "x"}"></i>第 ${i + 1} 关</span>`
    ).join("");
    $("result-stamp").hidden = !passed;
    icons();
    if (!dialog.open) dialog.showModal();
  }

  function confirm(title, copy, action) {
    confirmAction = action;
    $("confirm-title").textContent = title;
    $("confirm-copy").textContent = copy;
    $("confirm-dialog").showModal();
  }

  function cleanupDrag() {
    pointer?.ghost?.remove();
    pointer?.tile?.classList.remove("dragging");
    pointer = null;
    $("drop-zone").classList.remove("over");
  }

  /* ============ 事件绑定 ============ */
  $("drop-zone").addEventListener("click", () => dropTile(pendingDrag));
  $("icon-grid").addEventListener("pointerdown", event => {
    const tile = event.target.closest(".icon-tile");
    if (!active() || current()?.mode !== "drag" || !tile || tile.disabled || event.button !== 0 || pointer) return;
    pointer = { id: event.pointerId, tile, x: event.clientX, y: event.clientY, ghost: null };
    tile.setPointerCapture(event.pointerId);
  });
  $("icon-grid").addEventListener("pointermove", event => {
    if (!pointer || pointer.id !== event.pointerId) return;
    if (!pointer.ghost && Math.hypot(event.clientX - pointer.x, event.clientY - pointer.y) > 6) {
      const rect = pointer.tile.getBoundingClientRect();
      const ghost = document.createElement("div");
      ghost.className = "drag-ghost emoji-ghost";
      ghost.textContent = pointer.tile.querySelector(".emoji").textContent;
      ghost.style.width = `${rect.width * .72}px`;
      ghost.style.height = `${rect.height * .72}px`;
      ghost.style.fontSize = `${rect.width * .4}px`;
      ghost.setAttribute("aria-hidden", "true");
      document.body.append(ghost);
      pointer.ghost = ghost;
      pointer.tile.classList.add("dragging");
    }
    if (!pointer.ghost) return;
    pointer.ghost.style.left = `${event.clientX - pointer.ghost.offsetWidth / 2}px`;
    pointer.ghost.style.top = `${event.clientY - pointer.ghost.offsetHeight / 2}px`;
    const rect = $("drop-zone").getBoundingClientRect();
    $("drop-zone").classList.toggle("over",
      event.clientX >= rect.left && event.clientX <= rect.right && event.clientY >= rect.top && event.clientY <= rect.bottom);
    event.preventDefault();
  });
  $("icon-grid").addEventListener("pointerup", event => {
    if (!pointer || pointer.id !== event.pointerId) return;
    const id = pointer.tile.dataset.id;
    const moved = !!pointer.ghost, over = $("drop-zone").classList.contains("over");
    cleanupDrag();
    if (moved) {
      suppressClick = true;
      setTimeout(() => { suppressClick = false; }, 0);
      if (over) dropTile(id);
    }
  });
  $("icon-grid").addEventListener("pointercancel", cleanupDrag);
  $("icon-grid").addEventListener("click", event => {
    if (suppressClick) return;
    const tile = event.target.closest("[data-id]");
    if (tile && !tile.disabled) selectTile(tile.dataset.id);
  });

  $("main-button").addEventListener("click", () => {
    if (state.phase === "ready") start();
    else if (active()) { if (current().mode === "drag") dropTile(pendingDrag); else submit(); }
    else if (state.phase === "feedback") { clearTimeout(autoNext); state.index += 1; beginQuestion(); }
    else if (state.phase === "retry") beginQuestion();
    else if (state.phase === "finished") showResult();
  });
  $("restart-button").addEventListener("click", () => {
    if (state.phase === "ready") { reset(); return; }
    confirm("结束当前挑战？", "当前答题进度将清空，下一位玩家可以开始新的验证。", reset);
  });
  $("result-primary").addEventListener("click", () => { reset(); $("main-button").focus({ preventScroll: true }); });
  $("result-secondary").addEventListener("click", () => $("result-dialog").close());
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

  renderSidebar();
  state.phase = "ready";
  reset();
})();
