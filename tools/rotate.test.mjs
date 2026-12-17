
import assert from "node:assert/strict";
import {spawnSync, execFileSync} from "node:child_process";
import {createHash} from "node:crypto";
import {access, mkdir, mkdtemp, readFile, realpath, rm, writeFile} from "node:fs/promises";
import {tmpdir} from "node:os";
import {dirname, join} from "node:path";
import {fileURLToPath} from "node:url";
import test from "node:test";
import {initialState, localDate, shiftDate} from "../rolling.mjs";
import {MAX_ROLLING} from "./validate-content.mjs";

const script = fileURLToPath(new URL("./rotate.mjs", import.meta.url));
const audio = new URL("../audio/day01/response-01.mp3", import.meta.url);
const date = localDate();
const sha = value => createHash("sha256").update(value).digest("hex");

test("rotation previews, preserves protected audio and history, and archives eligible JSON and MP3", async () => {
  const prefix = join(await realpath(tmpdir()), "toefl-rotation-");
  const root = await mkdtemp(prefix);
  try {
    const file = path => join(root, path);
    async function put(path, data) {
      await mkdir(dirname(file(path)), {recursive: true});
      await writeFile(file(path), data);
    }
    const json = (path, value) => put(path, JSON.stringify(value));
    const read = async path => JSON.parse(await readFile(file(path), "utf8"));
    async function create(id, generatedAt, withAudio = false) {
      const source = {path: "data/items/" + id + ".json", collection: [], index: null};
      const title = "Topic " + id;
      const item = withAudio
        ? {id, title, category: "response", audio: "audio/" + id + "/clip.mp3", focus: "intent", wordCount: 4,
          segments: [{speaker: "Student", voice: "en-US-JennyNeural", en: "Is anyone sitting here?", ja: "座っていますか？"}],
          questions: [{prompt: "What is the best response?", options: ["No, go ahead.", "Yesterday."], answer: 0}]}
        : {id, title, seconds: 180, passage: "A reading passage", questions: [
          {prompt: "What kind of passage is it?", options: ["A reading passage", "A poem"], answer: 0},
        ]};
      await json(source.path, item);
      const manifest = withAudio ? "audio/" + id + "/manifest.json" : null;
      if (manifest) {
        const mp3 = await readFile(audio);
        await put(item.audio, mp3);
        await json(manifest, {dataSha256: sha(JSON.stringify(item)),
          tracks: {[item.audio]: {sha256: sha(mp3), seconds: 4, cues: []}}});
      }
      return {source, id, title, theme: title, level: "B2", generatedAt, legacy: false,
        kind: withAudio ? "audio" : "reading", category: withAudio ? "response" : "daily", manifest,
        audio: withAudio ? [item.audio] : [], sections: withAudio ? ["Listening", "Shadowing"] : ["Reading"],
        questionCount: 1};
    }
    const old = shiftDate(date, -40);
    const items = [
      await create("a-review", old, true),
      await create("b-recent-study", old, true),
      await create("c-retire", old, true),
      await create("d-recent-generation", shiftDate(date, -6), true),
    ];
    for (let index = items.length; index < MAX_ROLLING; index += 1) {
      items.push(await create("practice-" + index, old));
    }
    const ledger = items.map(({id, theme, level, generatedAt}) => ({id, theme, level, generatedAt}));
    await json("data/pool.json", {version: 1, items});
    await json("data/generation-ledger.json", {version: 1, entries: ledger});

    const git = args => execFileSync("git", args, {cwd: root, stdio: "pipe"});
    git(["init", "-q"]);
    git(["add", "data", "audio"]);
    git(["-c", "user.name=TOEFL Test", "-c", "user.email=test@example.invalid", "-c", "commit.gpgsign=false",
      "commit", "-qm", "Add test inventory"]);

    const snapshot = {...initialState(), exportedOn: date,
      queue: [{id: "a-review", target: null, section: "Shadowing", stage: 0, due: shiftDate(date, 3)}],
      plans: {[shiftDate(date, -6)]: [{id: "b-recent-study", section: "Listening", targets: []}]},
    };
    const incoming = await create("incoming", date);
    await json("batch.json", [incoming]);
    await json("backup.json", {...snapshot, exportedOn: shiftDate(date, -1)});
    const run = (...args) => spawnSync(process.execPath, [script, "--batch", "batch.json", "--progress", "backup.json", ...args],
      {cwd: root, encoding: "utf8"});
    const stale = run("--apply");
    assert.equal(stale.status, 1);
    assert.match(stale.stderr, /Re-export/);
    await json("backup.json", snapshot);
    const preview = run();
    assert.equal(preview.status, 0, preview.stderr);
    assert.match(preview.stdout, /Archive: c-retire/);
    await assert.rejects(access(file("data/archive/c-retire.json")));
    await access(file(items[2].audio[0]));

    const applied = run("--apply");
    assert.equal(applied.status, 0, applied.stderr);
    const archived = await read("data/archive/c-retire.json");
    assert.equal(archived.payload.id, "c-retire");
    await assert.rejects(access(file(items[2].audio[0])));
    await assert.rejects(access(file(items[2].source.path)));
    for (const index of [0, 1, 3]) await access(file(items[index].audio[0]));
    assert.equal((await read("data/pool.json")).items.length, MAX_ROLLING);
    const history = await read("data/generation-ledger.json");
    assert.ok(history.entries.some(entry => entry.id === "c-retire"));
    assert.ok(history.entries.some(entry => entry.id === "incoming"));
    const duplicate = await create("duplicate", date);
    await json("batch.json", [{...duplicate, theme: items[2].theme}]);
    const rejected = run();
    assert.equal(rejected.status, 1);
    assert.match(rejected.stderr, /Duplicate theme\/level/);
  } finally {
    const target = await realpath(root);
    assert.ok(target.startsWith(prefix) && target.length > prefix.length);
    await rm(target, {recursive: true, force: true, maxRetries: 3});
  }
});
