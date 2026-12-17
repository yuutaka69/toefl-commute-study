
import {execFileSync} from "node:child_process";
import {mkdir, open, readFile, unlink, writeFile} from "node:fs/promises";
import {parseArgs} from "node:util";
import {localDate, MIN_ROLLING, parseState, shiftDate, validDate} from "../rolling.mjs";
import {check} from "./content-schema.mjs";
import {inspectContent, MAX_AUDIO_BYTES, MAX_ROLLING, printJSON, readJSON} from "./validate-content.mjs";

const poolPath = "data/pool.json";
const ledgerPath = "data/generation-ledger.json";
const lockPath = ".toefl-rotate.lock";
const git = args => execFileSync("git", args, {encoding: "utf8", stdio: ["ignore", "pipe", "pipe"]});

async function rotate({batch, progress, apply, date = localDate()}) {
  check(validDate(date) && date === localDate(), "Use today's local date");
  check(progress?.length, "Supply a fresh --progress export for every learning device");
  const protectedIds = new Set();
  const cutoff = shiftDate(date, -6);
  for (const path of progress) {
    const exported = await readJSON(path);
    check(exported.exportedOn === date, "Re-export today's learning data: " + path);
    const state = parseState(exported);
    state.queue.forEach(({id}) => protectedIds.add(id));
    for (const [day, plan] of Object.entries(state.plans)) {
      if (day >= cutoff) plan.forEach(({id}) => protectedIds.add(id));
    }
    state.logs.filter(log => log.date >= cutoff).forEach(({id}) => protectedIds.add(id));
  }

  const pool = await readJSON(poolPath);
  const ledger = await readJSON(ledgerPath);
  const draft = batch ? await readJSON(batch) : [];
  check(Array.isArray(draft) && draft.every(item =>
    item.legacy === false && validDate(item.generatedAt) && item.generatedAt >= cutoff && item.generatedAt <= date),
  "Batch must contain new daily-independent records generated in the last 7 days");
  const incomingIds = new Set(draft.map(({id}) => id));
  const combined = {...pool, items: [...pool.items, ...draft]};
  const combinedLedger = {...ledger, entries: [...ledger.entries,
    ...draft.map(({id, theme, level, generatedAt}) => ({id, theme, level, generatedAt}))]};
  const info = await inspectContent(combined, combinedLedger);
  const rolling = combined.items.filter(item => !item.legacy);
  const candidates = rolling.filter(item => !incomingIds.has(item.id) && !protectedIds.has(item.id) &&
    item.generatedAt < cutoff).sort((a, b) => a.generatedAt.localeCompare(b.generatedAt) || a.id.localeCompare(b.id));
  const archive = [];
  let audioBytes = info.audioBytes;
  for (const item of candidates) {
    if (rolling.length - archive.length <= MAX_ROLLING && audioBytes <= MAX_AUDIO_BYTES) break;
    if (rolling.length - archive.length <= MIN_ROLLING) break;
    archive.push(item);
    for (const path of item.audio) audioBytes -= info.media.get(path);
  }
  const archivedIds = new Set(archive.map(({id}) => id));
  check(rolling.length - archive.length <= MAX_ROLLING && audioBytes <= MAX_AUDIO_BYTES,
    "Capacity cannot be met with eligible items. Reduce the batch or resolve the protected inventory.");
  console.log("Batch: " + draft.length + " / Archive: " + (archive.map(({id}) => id).join(", ") || "none") +
    " / Rolling items: " + (rolling.length - archive.length) + " / Audio: " + audioBytes + " bytes");
  const present = new Set(combined.items.map(({id}) => id));
  const missing = [...protectedIds].filter(id => !present.has(id));
  if (missing.length) console.warn("Previously unavailable protected items: " + missing.join(", "));
  if (!apply || (!draft.length && !archive.length)) return;

  const nextPool = {...pool, items: combined.items.filter(item => !archivedIds.has(item.id))};
  const paths = archive.flatMap(item => [item.source.path, ...(item.manifest ? [item.manifest] : []), ...item.audio]);
  // Each retired asset must be recoverable from the current commit.
  for (const path of paths) {
    git(["cat-file", "-e", "HEAD:" + path]);
    git(["diff", "--quiet", "HEAD", "--", path]);
  }
  const backup = new Map();
  for (const path of [poolPath, ledgerPath, ...paths]) backup.set(path, await readFile(path));
  const created = [];
  const changed = [];
  try {
    if (archive.length) await mkdir("data/archive", {recursive: true});
    for (const record of archive) {
      const path = "data/archive/" + record.id + ".json";
      const snapshot = {archivedOn: date, record, payload: info.payloads.get(record.id)};
      const file = await open(path, "wx");
      created.push(path);
      try {
        await file.writeFile(JSON.stringify(snapshot, null, 2) + "\n");
      } finally {
        await file.close();
      }
    }
    changed.push(poolPath);
    await writeFile(poolPath, printJSON("items", nextPool.items));
    changed.push(ledgerPath);
    await writeFile(ledgerPath, printJSON("entries", combinedLedger.entries));
    for (const path of paths) {
      await unlink(path);
      changed.push(path);
    }
    await inspectContent(nextPool, combinedLedger);
  } catch (error) {
    const restored = await Promise.allSettled([
      ...changed.map(path => writeFile(path, backup.get(path))),
      ...created.map(path => unlink(path)),
    ]);
    const failures = restored.filter(result => result.status === "rejected");
    if (failures.length) throw new AggregateError([error, ...failures.map(result => result.reason)], "Rotation rollback failed");
    throw error;
  }
}

try {
  const {values} = parseArgs({options: {
    batch: {type: "string"}, progress: {type: "string", multiple: true}, apply: {type: "boolean"},
  }});
  if (!values.apply) await rotate(values);
  else {
    const lock = await open(lockPath, "wx");
    try {
      await rotate(values);
    } finally {
      await lock.close();
      await unlink(lockPath);
    }
  }
} catch (error) {
  console.error(error instanceof AggregateError ? error : error.message);
  process.exitCode = 1;
}
