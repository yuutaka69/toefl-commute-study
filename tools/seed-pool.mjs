
import {readFile, writeFile} from "node:fs/promises";
import {execFileSync} from "node:child_process";
import {audioPaths} from "../rolling.mjs";
import {questionCount, sectionOptions, titleOf} from "./content-schema.mjs";

const json = async path => JSON.parse(await readFile(path, "utf8"));
const items = [];
function stamp(path) {
  const date = execFileSync("git", ["log", "-1", "--format=%aI", "origin/site", "--", path], {encoding: "utf8"}).trim();
  if (!date) throw new Error("No source date for " + path);
  return date.slice(0, 10);
}
function add(path, collection, list, kind, manifest = null, format = null) {
  const generatedAt = stamp(path);
  list.forEach((item, index) => {
    const category = format || item.category;
    const title = titleOf(item);
    const id = item.id || ["commute-order", collection.at(-1), index + 1].join("-");
    items.push({id, kind, category, title, theme: title, level: item.level ||
      (kind === "reading" && category === "academic" ? "C1" : "B2"),
    generatedAt, legacy: true, sections: sectionOptions(kind, category), questionCount: questionCount(item),
    source: {path, collection, index}, manifest, audio: audioPaths(item)});
  });
}
for (let day = 1; day <= 7; day += 1) {
  const code = "day0" + day;
  const path = "data/" + code + ".json";
  const doc = await json(path);
  add(path, ["items"], doc.items, "audio", "audio/" + code + "/manifest.json");
}
const listening = "data/exam-listening.json";
add(listening, ["items"], (await json(listening)).items, "audio", "audio/exam/manifest.json");
const exam = await json("data/exam.json");
for (const kind of ["reading", "writing"]) {
  for (const [category, list] of Object.entries(exam[kind])) add("data/exam.json", [kind, category], list, kind, null, category);
}
for (const [day, list] of Object.entries(exam.commuteOrder)) add("data/exam.json", ["commuteOrder", day], list, "writing", null, "order");

await writeFile("data/pool.json", "{\n  \"version\": 1,\n  \"items\": [\n" +
  items.map(item => "    " + JSON.stringify(item)).join(",\n") + "\n  ]\n}\n", {flag: "wx"});
await writeFile("data/generation-ledger.json", "{\n  \"version\": 1,\n  \"entries\": [\n" +
  items.map(({id, theme, level, generatedAt}) => "    " + JSON.stringify({id, theme, level, generatedAt})).join(",\n") +
  "\n  ]\n}\n", {flag: "wx"});
