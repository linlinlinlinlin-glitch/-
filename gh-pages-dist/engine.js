(function (root) {
  "use strict";
  const worlds = {
    pokemon: { name: "宝可梦", icon: "circle-dot" },
    genshin: { name: "原神", icon: "sparkles" }
  };
  const rules = [
    { id: "grass", world: "pokemon", level: "easy", title: "草属性宝可梦", match: c => c.types.includes(12) },
    { id: "fire", world: "pokemon", level: "easy", title: "火属性宝可梦", match: c => c.types.includes(10) },
    { id: "water", world: "pokemon", level: "easy", title: "水属性宝可梦", match: c => c.types.includes(11) },
    { id: "electric", world: "pokemon", level: "easy", title: "电属性宝可梦", match: c => c.types.includes(13) },
    { id: "fairy", world: "pokemon", level: "hard", title: "妖精属性宝可梦", match: c => c.types.includes(18) },
    { id: "psychic", world: "pokemon", level: "hard", title: "超能力属性宝可梦", match: c => c.types.includes(14) },
    { id: "poison", world: "pokemon", level: "hard", title: "毒属性宝可梦", match: c => c.types.includes(4) },
    { id: "pyro", world: "genshin", level: "easy", title: "火元素角色", match: c => c.element === "Pyro" },
    { id: "hydro", world: "genshin", level: "easy", title: "水元素角色", match: c => c.element === "Hydro" },
    { id: "cryo", world: "genshin", level: "easy", title: "冰元素角色", match: c => c.element === "Cryo" },
    { id: "electro", world: "genshin", level: "easy", title: "雷元素角色", match: c => c.element === "Electro" },
    { id: "anemo", world: "genshin", level: "hard", title: "风元素角色", match: c => c.element === "Anemo" },
    { id: "geo", world: "genshin", level: "hard", title: "岩元素角色", match: c => c.element === "Geo" },
    { id: "bow", world: "genshin", level: "hard", title: "使用弓的角色", match: c => c.weapon === "Bow" },
    { id: "sword", world: "genshin", level: "hard", title: "使用单手剑的角色", match: c => c.weapon === "Sword" },
    { id: "claymore", world: "genshin", level: "hard", title: "使用双手剑的角色", match: c => c.weapon === "Claymore" },
    { id: "catalyst", world: "genshin", level: "hard", title: "使用法器的角色", match: c => c.weapon === "Catalyst" },
    { id: "polearm", world: "genshin", level: "hard", title: "使用长柄武器的角色", match: c => c.weapon === "Polearm" }
  ];
  function shuffle(items, random = Math.random) {
    const copy = [...items];
    for (let i = copy.length - 1; i > 0; i--) {
      const j = Math.floor(random() * (i + 1));
      [copy[i], copy[j]] = [copy[j], copy[i]];
    }
    return copy;
  }
  function eligibleRules(characters, world) {
    const pool = characters.filter(c => c.world === world);
    return rules.filter(rule => rule.world === world &&
      pool.filter(rule.match).length >= 2 && pool.filter(c => !rule.match(c)).length >= 7);
  }
  /* 某角色与已选正例是否“看起来很像”：同元素 / 同武器 / 同地区 / 同属性 */
  function resembles(card, selected) {
    return selected.some(ref =>
      (ref.element && ref.element === card.element) ||
      (ref.weapon && ref.weapon === card.weapon) ||
      (ref.nation && ref.nation === card.nation) ||
      (Array.isArray(ref.types) && Array.isArray(card.types) && ref.types.some(t => card.types.includes(t))))
    ? 1 : 0;
  }
  function buildQuestion(characters, rule, random = Math.random, difficulty = "easy") {
    const pool = characters.filter(c => c.world === rule.world);
    const positives = shuffle(pool.filter(rule.match), random);
    const hard = difficulty === "hard";
    /* 简单：固定 2 个目标，答案更少更好找；困难：3~4 个目标 */
    const count = Math.min(positives.length, hard ? 3 + Math.floor(random() * 2) : 2);
    const selected = positives.slice(0, count);
    const negativesPool = shuffle(pool.filter(c => !rule.match(c)), random);
    /* 简单：优先挑与目标毫无共同点的角色；困难：优先挑与目标同元素/同武器/同地区的角色制造迷惑 */
    const ranked = [...negativesPool].sort((a, b) => hard
      ? resembles(b, selected) - resembles(a, selected)
      : resembles(a, selected) - resembles(b, selected));
    const negatives = ranked.slice(0, 9 - count);
    const cards = shuffle([...selected, ...negatives], random);
    if (cards.length !== 9) throw new Error(`Insufficient characters for ${rule.id}`);
    return { id: rule.id, world: rule.world, title: rule.title, difficulty: hard ? "hard" : "easy",
      cards, correctIds: selected.map(c => c.id) };
  }
  function buildRounds(characters, world, random = Math.random, difficulty = "easy") {
    const level = difficulty === "hard" ? "hard" : "easy";
    const all = eligibleRules(characters, world);
    const matched = shuffle(all.filter(rule => rule.level === level), random);
    const rest = shuffle(all.filter(rule => rule.level !== level), random);
    const picked = matched.slice(0, 3);
    if (picked.length < 3) picked.push(...rest.slice(0, 3 - picked.length));
    return shuffle(picked, random).map(rule => buildQuestion(characters, rule, random, level));
  }
  function buildReview(characters, world, random = Math.random) {
    const pool = characters.filter(c => c.world === world);
    const targetId = world === "pokemon" ? "p25" : "g-amber";
    const target = pool.find(c => c.id === targetId) || pool[0];
    const cards = shuffle([target, ...shuffle(pool.filter(c => c.id !== target.id), random).slice(0, 8)], random);
    return { id: "review", world, title: target.name, cards, correctIds: [target.id] };
  }
  function grade(question, selected, timedOut = false) {
    const chosen = new Set(selected);
    const expected = new Set(question.correctIds);
    return {
      correct: !timedOut && chosen.size === expected.size && [...expected].every(id => chosen.has(id)),
      timedOut,
      missed: [...expected].filter(id => !chosen.has(id)),
      extra: [...chosen].filter(id => !expected.has(id)),
      selected: [...chosen]
    };
  }
  function remaining(deadline, now) { return Math.max(0, Math.ceil((deadline - now) / 1000)); }
  const api = { worlds, rules, shuffle, eligibleRules, buildQuestion, buildRounds, buildReview, grade, remaining };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  else root.CheckEngine = api;
})(typeof window !== "undefined" ? window : globalThis);
