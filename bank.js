(function (root) {
  "use strict";
  const MAX_BYTES = 20 * 1024 * 1024;
  const MAX_IMAGE_LENGTH = 600000;
  const newId = () => "q-" + (globalThis.crypto?.randomUUID?.() || Date.now().toString(36) + Math.random().toString(36).slice(2));
  const blank = () => ({
    schema: 1, title: "我的题库", author: "", passMessage: "", welcomeMessage: "", duration: 30, rounds: 2, required: 2,
    flow: "score", mode: "image", categories: [], questions: []
  });
  function validate(input, publication = false) {
    const fail = message => { throw new Error(message); };
    if (!input || input.schema !== 1 || !Array.isArray(input.questions)) fail("题库文件格式不正确。");
    if (new TextEncoder().encode(JSON.stringify(input)).length > MAX_BYTES) fail("题库总大小不能超过 20 MB。");
    if (typeof input.title !== "string" || !input.title.trim() || input.title.length > 40) fail("题库名称需要 1 至 40 个字。");
    if (input.author !== undefined && (typeof input.author !== "string" || input.author.length > 40)) fail("作者署名最多 40 个字。");
    if (input.passMessage !== undefined && (typeof input.passMessage !== "string" || input.passMessage.length > 60)) fail("通关标语最多 60 个字。");
    if (input.welcomeMessage !== undefined && (typeof input.welcomeMessage !== "string" || input.welcomeMessage.length > 60)) fail("通关欢迎语最多 60 个字。");
    /* 题库模式：image=图片九宫格（默认），text=纯文字单选/多选。
       题库允许混合两种题型：每道题按自己的选项是否有图判定类型。 */
    const isText = input.mode === "text";
    const questionIsText = question => Array.isArray(question.cards)
      ? (question.cards.length ? !question.cards.some(card => card && typeof card.image === "string" && card.image) : isText)
      : isText;
    if (![0, 20, 30, 45, 60, 90, 120].includes(input.duration)) fail("每题时间无效。");
    if (!Number.isInteger(input.rounds) || input.rounds < 1 || input.rounds > 10) fail("每轮题数应为 1 至 10。");
    if (!Number.isInteger(input.required) || input.required < 1 || input.required > input.rounds) fail("通关题数不能超过每轮题数。");
    /* 题干配图：仅文字题可用，用于给题干补充一张图片 */
    const checkStemImage = (value, label, asText) => {
      if (!asText || !value) return "";
      if (typeof value !== "string" || value.length > MAX_IMAGE_LENGTH ||
        !/^data:image\/(?:webp|png|jpeg);base64,[A-Za-z0-9+/]+={0,2}$/.test(value)) fail(`${label}的题干图片需使用上传的 JPG、PNG 或 WebP。`);
      return value;
    };
    const checkCard = (card, i, label, asText) => {
      if (!card || typeof card.id !== "string" || !/^[a-zA-Z0-9_-]{1,70}$/.test(card.id)) fail(`${label}有无效的选项编号。`);
      if (typeof card.name !== "string" || card.name.length > 120) fail(`${label}选项文字太长。`);
      if (asText) {
        return { id: card.id, name: card.name.trim() || `选项 ${i + 1}`, image: "", world: "custom" };
      }
      if (typeof card.image !== "string" || card.image.length > MAX_IMAGE_LENGTH ||
        !/^data:image\/(?:webp|png|jpeg);base64,[A-Za-z0-9+/]+={0,2}$/.test(card.image)) fail(`${label}含有不支持的图片，需使用上传的 JPG、PNG 或 WebP。`);
      return { id: card.id, name: card.name.trim() || `图片 ${i + 1}`, image: card.image, world: "custom" };
    };
    if (input.categories !== undefined && !Array.isArray(input.categories)) fail("图片分类格式无效。");
    if ((input.categories || []).length > 20) fail("最多添加 20 个图片分类。");
    const categoryIds = new Set(), libraryCardIds = new Set();
    const categories = (input.categories || []).map(category => {
      if (!category || typeof category.id !== "string" || !/^[a-zA-Z0-9_-]{1,70}$/.test(category.id) || categoryIds.has(category.id)) fail("分类编号重复或无效。");
      categoryIds.add(category.id);
      if (typeof category.name !== "string" || !category.name.trim() || category.name.length > 40) fail("分类名称需要 1 至 40 个字。");
      if (!Array.isArray(category.cards) || category.cards.length > 100) fail("每个分类最多保存 100 张图片。");
      const cards = category.cards.map((card, i) => {
        const checked = checkCard(card, i, category.name);
        if (libraryCardIds.has(checked.id)) fail("图库有重复的图片编号。");
        libraryCardIds.add(checked.id);
        return checked;
      });
      return { id: category.id, name: category.name.trim(), cards };
    });
    const questionIds = new Set(), questionTitles = new Map();
    const questions = input.questions.map((question, index) => {
      const label = `第 ${index + 1} 题`;
      if (!question || typeof question.id !== "string" || !/^[a-zA-Z0-9_-]{1,70}$/.test(question.id) || questionIds.has(question.id)) fail(`${label}编号重复或无效。`);
      questionIds.add(question.id);
      if (typeof question.title !== "string" || (publication && !question.title.trim()) || question.title.length > 80) fail(`${label}的题目需要 1 至 80 个字。`);
      if (publication) {
        const key = question.title.normalize("NFKC").toLowerCase()
          .replace(/(?:\s*\(副本\))+$/u, "").replace(/[\s\p{P}\p{S}]/gu, "");
        if (key && questionTitles.has(key)) fail(`${label}与第 ${questionTitles.get(key)} 题的题目重复，请合并或修改后发布。`);
        if (key) questionTitles.set(key, index + 1);
      }
      if (!["static", "replace", "drag"].includes(question.mode)) fail(`${label}玩法无效。`);
      if (question.source === "library") {
        if (!Array.isArray(question.poolIds) || question.poolIds.some(id => !categoryIds.has(id)) ||
          !question.poolIds.includes(question.categoryId) || new Set(question.poolIds).size !== question.poolIds.length) fail(`${label}的目标分类或干扰分类无效。`);
        const target = categories.find(category => category.id === question.categoryId);
        const positives = target.cards.length;
        const negatives = categories.filter(category => question.poolIds.includes(category.id) && category.id !== target.id).reduce((sum, category) => sum + category.cards.length, 0);
        if (publication && (!positives || positives + negatives < 9 || negatives < 1)) fail(`${label}的图库至少需要 9 张图片，并包含目标图和干扰图。`);
        if (publication && question.mode === "replace" && negatives < 9) fail(`${label}的连续换图玩法至少需要 9 张干扰图。`);
        return { id: question.id, title: question.title.trim(), mode: question.mode,
          author: typeof question.author === "string" ? question.author.trim().slice(0, 40) : "",
          difficulty: question.difficulty === "hard" ? "hard" : "easy",
          source: "library", categoryId: question.categoryId, poolIds: [...question.poolIds], stemImage: "", cards: [], correctIds: [] };
      }
      const qText = questionIsText(question);
      if (qText) {
        if (!Array.isArray(question.cards) || (publication && question.cards.length < 2) || question.cards.length > 36) fail(`${label}需要 2 至 36 个文字选项。`);
      } else {
        if (!Array.isArray(question.cards) || (publication && question.cards.length < 9) || question.cards.length > 36) fail(`${label}需要 9 至 36 张图片。`);
        if (publication && question.mode !== "replace" && question.cards.length !== 9) fail(`${label}的普通九宫格需要恰好 9 张图片。`);
      }
      const cardIds = new Set();
      const cards = question.cards.map((card, i) => {
        if (!card || typeof card.id !== "string" || !/^[a-zA-Z0-9_-]{1,70}$/.test(card.id) || cardIds.has(card.id)) fail(`${label}有重复或无效的选项编号。`);
        cardIds.add(card.id);
        if (typeof card.name !== "string" || card.name.length > (qText ? 120 : 40)) fail(`${label}选项文字太长。`);
        return checkCard(card, i, label, qText);
      });
      if (!Array.isArray(question.correctIds) || (publication && question.correctIds.length < 1) ||
        question.correctIds.length > cards.length || new Set(question.correctIds).size !== question.correctIds.length ||
        question.correctIds.some(id => !cardIds.has(id))) fail(`${label}至少需要一个有效的正确答案。`);
      if (publication && question.mode === "replace" && cards.length - question.correctIds.length < 9) fail(`${label}的连续换图玩法至少需要 9 张干扰图。`);
      return { id: question.id, title: question.title.trim(), mode: question.mode,
        author: typeof question.author === "string" ? question.author.trim().slice(0, 40) : "",
        difficulty: question.difficulty === "hard" ? "hard" : "easy",
        keepOrder: question.keepOrder === true, sliced: question.sliced === true,
        stemImage: checkStemImage(question.stemImage, label, qText), cards, correctIds: [...question.correctIds] };
    });
    if (publication && questions.length < input.rounds) fail(`设置了每轮 ${input.rounds} 题，至少需要 ${input.rounds} 道普通题。`);
    return { schema: 1, title: input.title.trim(), author: typeof input.author === "string" ? input.author.trim() : "",
      passMessage: typeof input.passMessage === "string" ? input.passMessage.trim().slice(0, 60) : "",
      welcomeMessage: typeof input.welcomeMessage === "string" ? input.welcomeMessage.trim().slice(0, 60) : "",
      duration: input.duration, rounds: input.rounds,
      required: input.flow === "score" ? input.required : input.rounds, flow: input.flow === "score" ? "score" : "levels",
      mode: isText ? "text" : "image", categories, questions };
  }
  function playable(question, engine, random = Math.random, categories = []) {
    if (question.source === "library") {
      const target = categories.find(category => category.id === question.categoryId);
      const yes = engine.shuffle(target.cards, random);
      const no = engine.shuffle(categories.filter(category => question.poolIds.includes(category.id) && category.id !== target.id).flatMap(category => category.cards), random);
      if (question.mode === "replace") {
        question = { ...question, cards: [...yes.slice(0, 18), ...no.slice(0, 18)], correctIds: yes.slice(0, 18).map(card => card.id), targetName: target.name };
      } else {
        const positiveCount = Math.max(9 - no.length, Math.min(yes.length, 2 + Math.floor(random() * 3)));
        question = { ...question, cards: [...yes.slice(0, positiveCount), ...no.slice(0, 9 - positiveCount)],
          correctIds: yes.slice(0, positiveCount).map(card => card.id), targetName: target.name };
      }
    }
    if (question.mode !== "replace") return {
      ...question, world: "custom", cards: question.keepOrder ? [...question.cards] : engine.shuffle(question.cards, random), mode: question.mode || "static"
    };
    const correct = new Set(question.correctIds);
    const yes = engine.shuffle(question.cards.filter(card => correct.has(card.id)), random);
    const no = engine.shuffle(question.cards.filter(card => !correct.has(card.id)), random);
    const first = Math.min(3, yes.length);
    const cards = engine.shuffle([...yes.slice(0, first), ...no.slice(0, 9 - first)], random);
    // Keep targets ahead of filler images so none are stranded in the queue.
    return { ...question, world: "custom", cards, queue: [...yes.slice(first), ...no.slice(9 - first)],
      mistakes: 0, replacements: 0 };
  }
  function replace(question, id) {
    const index = question.cards.findIndex(card => card.id === id);
    if (index < 0 || question.mode !== "replace") return null;
    if (!question.correctIds.includes(id)) { question.mistakes++; return { incorrect: true }; }
    const next = question.queue.shift();
    if (!next) throw new Error("换图题的干扰图片不足。");
    question.cards[index] = next;
    question.replacements++;
    return { incorrect: false, card: next, index };
  }
  function gradeReplacement(question, timedOut = false) {
    const missed = question.cards.filter(card => question.correctIds.includes(card.id)).map(card => card.id);
    return { correct: !timedOut && !missed.length && !question.mistakes, timedOut,
      missed, extra: Array.from({ length: question.mistakes }, () => "incorrect"), selected: [] };
  }
  function openDB() {
    return new Promise((resolve, reject) => {
      const request = indexedDB.open("dimension-custom-banks", 1);
      request.onupgradeneeded = () => request.result.createObjectStore("banks");
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(new Error("无法打开本机题库存储。"));
    });
  }
  async function localGet(key = "draft") {
    const db = await openDB();
    try {
      return await new Promise((resolve, reject) => {
        const tx = db.transaction("banks", "readonly");
        const request = tx.objectStore("banks").get(key);
        request.onsuccess = () => resolve(request.result || blank());
        request.onerror = () => reject(new Error("读取本机草稿失败。"));
      });
    } finally { db.close(); }
  }
  async function localSave(value, key = "draft") {
    const bank = validate(value);
    const db = await openDB();
    try {
      await new Promise((resolve, reject) => {
        const tx = db.transaction("banks", "readwrite");
        tx.objectStore("banks").put(bank, key);
        tx.oncomplete = resolve;
        tx.onerror = () => reject(new Error("本机存储空间不足，题库未保存。请先导出备份。"));
        tx.onabort = () => reject(new Error("保存草稿失败，请重试。"));
      });
    } finally { db.close(); }
    return bank;
  }
  const api = { MAX_BYTES, MAX_IMAGE_LENGTH, newId, blank, validate, playable, replace, gradeReplacement, localGet, localSave };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  else root.QuestionBank = api;
})(typeof window !== "undefined" ? window : globalThis);
