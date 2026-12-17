
import {createHash} from "node:crypto";
import {readdir, readFile} from "node:fs/promises";
import {pathToFileURL} from "node:url";
import {selectPayload, validDate, validId} from "../rolling.mjs";
import {check, topicKey, validatePayload, validateRecord} from "./content-schema.mjs";

export const MAX_AUDIO_BYTES = 150_000_000;
export const MAX_ROLLING = 21 * 9;
export const readJSON = async path => JSON.parse(await readFile(path, "utf8"));
export const hash = bytes => createHash("sha256").update(bytes).digest("hex");
export const printJSON = (listKey, entries) => "{\n  \"version\": 1,\n  \"" + listKey + "\": [\n" +
  entries.map(entry => "    " + JSON.stringify(entry)).join(",\n") + "\n  ]\n}\n";

export async function inspectContent(pool, ledger) {
  check(pool?.version === 1 && Array.isArray(pool.items) && pool.items.length > 0, "Invalid pool");
  check(ledger?.version === 1 && Array.isArray(ledger.entries), "Invalid generation ledger");
  const ids = new Map();
  const topics = new Map();
  for (const entry of ledger.entries) {
    check(validId(entry.id) && typeof entry.theme === "string" && entry.theme.trim() &&
      ["B2", "C1"].includes(entry.level) && validDate(entry.generatedAt), "Invalid ledger entry");
    check(!ids.has(entry.id), "Reused ledger id: " + entry.id);
    const key = topicKey(entry);
    check(!topics.has(key), "Duplicate theme/level: " + entry.id + " and " + topics.get(key));
    topics.set(key, entry.id);
    ids.set(entry.id, entry);
  }

  const documents = new Map();
  const seen = new Set();
  const payloads = new Map();
  const media = new Map();
  const payloadHashes = new Set();
  const audioOwners = new Map();
  async function readDocument(path) {
    if (!documents.has(path)) documents.set(path, await readFile(path, "utf8"));
    return documents.get(path);
  }

  for (const record of pool.items) {
    validateRecord(record);
    check(!seen.has(record.id), "Duplicate pool id: " + record.id);
    seen.add(record.id);
    const entry = ids.get(record.id);
    check(entry?.theme === record.theme && entry.level === record.level &&
      entry.generatedAt === record.generatedAt, "Missing or inconsistent ledger entry: " + record.id);
    const serialized = await readDocument(record.source.path);
    const payload = selectPayload(JSON.parse(serialized), record);
    validatePayload(record, payload);
    payloads.set(record.id, payload);

    if (!record.manifest) continue;
    const manifest = JSON.parse(await readDocument(record.manifest));
    if (!payloadHashes.has(record.manifest)) {
      check(hash(serialized.replace(/\r\n?/g, "\n")) === manifest.dataSha256,
        "Audio manifest payload hash mismatch: " + record.manifest);
      payloadHashes.add(record.manifest);
    }
    for (const path of record.audio) {
      check(!audioOwners.has(path) || audioOwners.get(path) === record.id, "Shared audio path: " + path);
      audioOwners.set(path, record.id);
      const track = manifest.tracks?.[path];
      const file = await readFile(path);
      check(file.length > 0 && track && Number.isFinite(track.seconds) && track.seconds > 0 &&
        track.sha256 === hash(file) && Array.isArray(track.cues), "Missing or invalid audio metadata: " + path);
      const pairIndex = payload.pairs?.findIndex(pair => pair.questionAudio === path || pair.answerAudio === path);
      const segments = pairIndex >= 0 ? [payload.segments[pairIndex * 2 +
        Number(payload.pairs[pairIndex].answerAudio === path)]] : payload.segments;
      let end = 0;
      for (const cue of track.cues) {
        const [segment, first, last, start, finish] = cue;
        check(Array.isArray(cue) && cue.length === 5 && Number.isInteger(segment) && segments[segment] &&
          Number.isInteger(first) && Number.isInteger(last) && first >= 0 && last > first &&
          last <= segments[segment].en.length && Number.isFinite(start) && Number.isFinite(finish) &&
          start >= end && finish > start && finish <= track.seconds + 0.05, "Invalid audio cue: " + path);
        end = finish;
      }
      media.set(path, file.length);
    }
  }

  const files = await readdir("audio", {recursive: true, withFileTypes: true});
  for (const file of files) {
    if (!file.name.toLowerCase().endsWith(".mp3")) continue;
    const name = (file.parentPath + "/" + file.name).replaceAll("\\", "/");
    check(file.isFile() && media.has(name), "Unlisted MP3: " + name);
  }
  return {payloads, media, audioBytes: [...media.values()].reduce((total, bytes) => total + bytes, 0)};
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    const pool = await readJSON("data/pool.json");
    const info = await inspectContent(pool, await readJSON("data/generation-ledger.json"));
    check(info.audioBytes <= MAX_AUDIO_BYTES, "Audio exceeds 150 MB");
    console.log("OK: " + pool.items.length + " items, " + info.media.size + " MP3s, " + info.audioBytes + " bytes");
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
