
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import test from "node:test";
import {buildPlan, initialState, MIN_ROLLING, parseState, recordResult, shiftDate, summarize} from "../rolling.mjs";
import {topicKey, validatePayload, validateRecord} from "./content-schema.mjs";

const pool = JSON.parse(readFileSync(new URL("../data/pool.json", import.meta.url)));
const date = "2026-12-17";

test("daily plan is seeded, fills both courses, and prefers unseen items", () => {
  const state = initialState();
  const first = buildPlan(pool, state, date);
  assert.deepEqual(first, buildPlan(pool, state, date));
  assert.equal(first.length, 9);
  assert.equal(new Set(first.map(step => step.id)).size, 9);
  const next = buildPlan(pool, {...state, plans: {[date]: first}}, shiftDate(date, 1));
  assert.equal(next.length, 9);
  assert.ok(next.every(step => !first.some(earlier => earlier.id === step.id)));
});

test("daily courses prioritize rolling items when the rolling inventory is ready", () => {
  const generated = Array.from({length: MIN_ROLLING}, (_, index) => ({
    ...pool.items[0], id: "new-item-" + index, theme: "New topic " + index, legacy: false,
  }));
  const state = initialState();
  state.plans[shiftDate(date, -1)] = generated.slice(0, 9).map(({id}) => ({id, section: "Listening", targets: []}));
  const plan = buildPlan({items: [...pool.items, ...generated]}, state, date);
  assert.ok(plan.every(step => generated.slice(9).some(item => item.id === step.id)));
});

test("due questions and shadowing get review slots in both courses", () => {
  const audio = pool.items.find(item => item.questionCount >= 2 && item.sections.includes("Listening"));
  const state = initialState();
  state.queue = [
    {id: audio.id, section: "Listening", target: 0, due: date, stage: 0},
    {id: audio.id, section: "Listening", target: 1, due: date, stage: 0},
    ...pool.items.filter(item => item.id !== audio.id && item.sections.includes("Shadowing")).slice(0, 3)
      .map(item => ({id: item.id, section: "Shadowing", target: null, due: shiftDate(date, -1), stage: 0})),
  ];
  state.queue[3].due = shiftDate(date, 1);
  const plan = buildPlan(pool, state, date);
  assert.deepEqual(plan.map((step, index) => step.targets.length ? index : -1).filter(index => index >= 0), [2, 5, 8]);
  assert.deepEqual(plan.find(step => step.id === audio.id)?.targets, [0, 1]);
  assert.ok(plan.every(step => step.id !== state.queue[3].id));
});

test("a failure schedules +1, successful reviews then schedule +3/+7/+21, and regrading today leaves the queue alone", () => {
  const step = {id: "reading-seeds", section: "Reading", targets: []};
  const record = (state, date, correct, targets) => recordResult(state, {
    step: {...step, targets}, date, seconds: 60, answers: [{target: 0, correct}], types: {"0": "語彙"},
  });
  let state = record(initialState(), date, false, []);
  assert.deepEqual(state.logs[0].errors, [{target: 0, type: "語彙"}]);
  assert.equal(state.logs[0].correct, 0);
  assert.equal(state.queue[0].due, shiftDate(date, 1));
  assert.deepEqual(record(state, date, true, []).queue, state.queue);
  for (const gap of [3, 7, 21]) {
    const due = state.queue[0].due;
    state = record(state, due, true, [0]);
    assert.equal(state.queue[0].due, shiftDate(due, gap));
  }
  const lastDue = state.queue[0].due;
  assert.equal(record(state, lastDue, false, [0]).queue[0].stage, 0);
  state = record(state, lastDue, true, [0]);
  assert.deepEqual(state.queue, []);
  assert.deepEqual(parseState(JSON.parse(JSON.stringify(state))), state);
  assert.deepEqual(summarize(state, shiftDate(date, 1)), {streak: 2,
    seconds: {Reading: 300, Listening: 0, Writing: 0, Speaking: 0, Shadowing: 0}});
});

test("imports and generated metadata reject invalid data", () => {
  assert.throws(() => parseState({...initialState(), plans: {"2026-02-30": []}}));
  assert.throws(() => parseState({...initialState(), weights: {Reading: 0, Speaking: 2}}));
  assert.equal(topicKey({theme: " Ｔree   Canopy ", level: "B2"}), topicKey({theme: "tree canopy", level: "B2"}));
  const sample = pool.items.find(item => item.kind === "reading" && item.category === "cloze");
  assert.throws(() => validateRecord({...sample, source: {...sample.source, path: "data/../exam.json"}}));
  assert.throws(() => validatePayload(sample, {id: sample.id, title: sample.title, passage: "{-1}",
    seconds: 15, blanks: Array.from({length: sample.questionCount}, () => ["a", "nswer"])}));
});
