
export const sections = ["Reading", "Listening", "Writing", "Speaking", "Shadowing"];
export const mistakeTypes = ["語彙", "読み違い", "時間切れ", "聞き取り", "表現"];
export const intervals = [1, 3, 7, 21];
export const MIN_ROLLING = 14 * 9;
export const storageKey = "toefl-rolling-v1";
export const baseline = {date: "2026-12-12", overall: 3.5, Reading: 3, Listening: 4, Writing: 4, Speaking: 3};
export const goals = {overall: 5, Reading: 4.5, Listening: 4.5, Writing: 4.5, Speaking: 4.5};
export const scoreFields = Object.keys(goals);
export const initialState = () => ({
  version: 1, weights: {Reading: 2, Speaking: 2}, plans: {}, queue: [], logs: [], scores: [baseline],
});

export function localDate(now = new Date()) {
  return [now.getFullYear(), now.getMonth() + 1, now.getDate()]
    .map(value => String(value).padStart(2, "0")).join("-");
}

export function shiftDate(date, days) {
  const time = new Date(date + "T00:00:00Z");
  time.setUTCDate(time.getUTCDate() + days);
  return time.toISOString().slice(0, 10);
}

export function validDate(date) {
  return typeof date === "string" && /^\d{4}-\d\d-\d\d$/.test(date) &&
    Number.isFinite(Date.parse(date)) && shiftDate(date, 0) === date;
}

export const validId = id => typeof id === "string" && /^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(id);
const isObject = value => value && typeof value === "object" && !Array.isArray(value);
const isTarget = target => target === null || Number.isInteger(target) && target >= 0;
const isCount = value => Number.isSafeInteger(value) && value >= 0;
export const isWeight = value => typeof value === "number" && value >= 1 && value <= 5;
export const validScore = entry => isObject(entry) && validDate(entry.date) && scoreFields.every(key =>
  typeof entry[key] === "number" && entry[key] >= 1 && entry[key] <= 6 && Number.isInteger(entry[key] * 2));
export const targetKey = ({id, section, target}) => JSON.stringify([id, section, target]);
const stepKey = ({id, section}) => JSON.stringify([id, section]);
const unique = (entries, key) => new Set(entries.map(key)).size === entries.length;

export function parseState(value) {
  const validRef = entry => isObject(entry) && validId(entry.id) && sections.includes(entry.section);
  const validStep = entry => validRef(entry) && Array.isArray(entry.targets) && entry.targets.every(isTarget) &&
    unique(entry.targets, target => target);
  if (!isObject(value) || value.version !== 1 || !isObject(value.weights) ||
    !["Reading", "Speaking"].every(key => isWeight(value.weights[key])) ||
    !isObject(value.plans) || !Object.entries(value.plans).every(([date, plan]) =>
      validDate(date) && Array.isArray(plan) && plan.length <= 9 && plan.every(validStep) &&
      unique(plan, entry => entry.id)) ||
    !Array.isArray(value.queue) || !value.queue.every(entry => validRef(entry) && isTarget(entry.target) &&
      isCount(entry.stage) && entry.stage < intervals.length && validDate(entry.due)) || !unique(value.queue, targetKey) ||
    !Array.isArray(value.logs) || !value.logs.every(entry => validRef(entry) && validDate(entry.date) &&
      isCount(entry.seconds) && (entry.correct === null && entry.total === null ||
        isCount(entry.correct) && isCount(entry.total) && entry.total > 0 && entry.correct <= entry.total) &&
      Array.isArray(entry.errors) && entry.errors.every(error => isObject(error) && isTarget(error.target) &&
        mistakeTypes.includes(error.type))) ||
    !Array.isArray(value.scores) || !value.scores.every(validScore)) {
    throw new Error("学習データの形式が正しくありません。");
  }
  return {...value, scores: [baseline, ...value.scores.filter(score => score.date !== baseline.date)]};
}

export function loadState(storage = localStorage) {
  const saved = storage.getItem(storageKey);
  return saved === null ? initialState() : parseState(JSON.parse(saved));
}

function drawValue(seed) {
  let hash = 2166136261;
  for (let index = 0; index < seed.length; index += 1) {
    hash = Math.imul(hash ^ seed.charCodeAt(index), 16777619);
  }
  hash = Math.imul(hash ^ (hash >>> 16), 0x85ebca6b);
  return ((hash >>> 0) + 1) / 4294967297;
}

export function buildPlan(pool, state, date) {
  const entries = new Map(pool.items.map(item => [item.id, item]));
  const validTarget = entry => {
    const item = entries.get(entry.id);
    if (!item?.sections.includes(entry.section)) return false;
    const count = entry.section === "Shadowing" ? 0 : item.questionCount;
    return count ? Number.isInteger(entry.target) && entry.target >= 0 && entry.target < count : entry.target === null;
  };
  const reviews = new Map();
  const due = state.queue.filter(entry => entry.due <= date && validTarget(entry)).sort((a, b) =>
    a.due.localeCompare(b.due) || targetKey(a).localeCompare(targetKey(b)));
  for (const entry of due) {
    const key = stepKey(entry);
    if (!reviews.has(key)) reviews.set(key, {id: entry.id, section: entry.section, targets: []});
    reviews.get(key).targets.push(entry.target);
  }

  const previous = Object.entries(state.plans).filter(([day]) => day < date).sort(([a], [b]) => a.localeCompare(b));
  const seen = new Map(previous.flatMap(([day, plan]) => plan.map(({id}) => [id, day])));
  for (const log of state.logs) {
    if (log.date < date && (!seen.has(log.id) || log.date > seen.get(log.id))) seen.set(log.id, log.date);
  }
  const daysStudied = new Set(state.logs.filter(log => log.date < date).map(log => log.date)).size;
  const c1Weight = Math.min(1.5, 0.55 + daysStudied * 0.05);
  const candidates = pool.items.flatMap(item => item.sections.map(section => ({
    id: item.id, section, theme: item.theme, legacy: item.legacy, targets: [],
    priority: -Math.log(drawValue(date + "/" + item.id + "/" + section)) /
      ((state.weights[section] || 1) * (item.level === "C1" ? c1Weight : 1)),
  })));
  const rollingReady = pool.items.filter(item => !item.legacy).length >= MIN_ROLLING;
  const plan = [];
  const used = new Set();
  const themes = new Set();
  const queued = new Set(state.queue.filter(validTarget).map(entry => entry.id));
  for (let slot = 0; slot < 9; slot += 1) {
    const waiting = [...reviews.values()].find(entry => !used.has(entry.id));
    const available = candidates.filter(item => !used.has(item.id) && !queued.has(item.id));
    available.sort((a, b) =>
      (seen.get(a.id) || "").localeCompare(seen.get(b.id) || "") ||
      Number(themes.has(a.theme)) - Number(themes.has(b.theme)) || Number(a.legacy) - Number(b.legacy) ||
      a.priority - b.priority ||
      stepKey(a).localeCompare(stepKey(b)));
    const next = (rollingReady && available.find(item => !item.legacy)) || available[0];
    const picked = ([2, 5, 8].includes(slot) && waiting) || next || waiting;
    if (!picked) break;
    plan.push({id: picked.id, section: picked.section, targets: picked.targets});
    used.add(picked.id);
    themes.add(entries.get(picked.id).theme);
  }
  return plan;
}

export function recordResult(state, {step, date, seconds, answers, types}) {
  const errors = answers.filter(answer => !answer.correct).map(({target}) => ({target, type: types[String(target)]}));
  const measured = answers.filter(answer => answer.target !== null);
  const log = {id: step.id, section: step.section, date, seconds, errors,
    correct: measured.length ? measured.filter(answer => answer.correct).length : null, total: measured.length || null};
  const selected = new Set(step.targets);
  const queue = new Map(state.queue.map(entry => [targetKey(entry), entry]));
  for (const answer of answers) {
    const ref = {id: step.id, section: step.section, target: answer.target};
    const key = targetKey(ref);
    const existing = queue.get(key);
    if (existing && (!selected.has(answer.target) || existing.due > date)) continue;
    if (!existing && answer.correct) continue;
    const stage = answer.correct ? existing.stage + 1 : 0;
    if (stage >= intervals.length) queue.delete(key);
    else queue.set(key, {...ref, stage, due: shiftDate(date, intervals[stage])});
  }
  return {...state, logs: [...state.logs, log], queue: [...queue.values()]};
}

export function summarize(state, today) {
  const days = new Set(state.logs.map(log => log.date));
  let date = days.has(today) ? today : shiftDate(today, -1);
  let streak = 0;
  while (days.has(date)) {
    streak += 1;
    date = shiftDate(date, -1);
  }
  const seconds = Object.fromEntries(sections.map(section => [section, 0]));
  for (const log of state.logs) seconds[log.section] += log.seconds;
  return {streak, seconds};
}

export function selectPayload(document, record) {
  const {collection, index} = record.source;
  const value = collection.reduce((current, key) => current?.[key], document);
  return index === null ? value : value?.[index];
}

export function audioPaths(item) {
  return [...new Set([item.audio, ...(item.pairs || []).flatMap(pair =>
    [pair.questionAudio, pair.answerAudio])].filter(Boolean))];
}
