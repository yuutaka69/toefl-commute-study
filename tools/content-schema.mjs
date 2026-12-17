
import {audioPaths, sections, validDate, validId} from "../rolling.mjs";

export const audioCategories = ["academic", "conversation", "announcement", "response", "repeat", "interview"];
export const formats = {
  audio: audioCategories, reading: ["cloze", "daily", "academic"], writing: ["order", "email", "discussion"],
};
export const text = value => typeof value === "string" && Boolean(value.trim());
const arrayOf = (values, predicate, min = 1) => Array.isArray(values) && values.length >= min && values.every(predicate);
const seconds = value => Number.isFinite(value) && value > 0;
const index = (value, length) => Number.isInteger(value) && value >= 0 && value < length;
const isChoice = question => text(question?.prompt) && arrayOf(question.options, text, 2) &&
  index(question.answer, question.options.length);
export const jsonPath = path => typeof path === "string" &&
  /^(data|audio)\/[a-z0-9-]+(?:\/[a-z0-9-]+)*\.json$/.test(path);
export const mp3Path = path => typeof path === "string" && /^audio\/(?:[a-z0-9-]+\/)+[a-z0-9-]+\.mp3$/.test(path);
export const topicKey = ({theme, level}) => JSON.stringify([theme.normalize("NFKC").toLowerCase().trim()
  .replace(/\s+/g, " "), level]);
export const titleOf = item => item.title ?? item.prompt;
export const questionCount = item => item.questions?.length ?? item.blanks?.length ?? (Array.isArray(item.answer) ? 1 : 0);
export function sectionOptions(kind, category) {
  if (kind !== "audio") return [kind === "reading" ? "Reading" : "Writing"];
  return [category === "repeat" || category === "interview" ? "Speaking" : "Listening", "Shadowing"];
}

export function check(condition, message) {
  if (!condition) throw new Error(message);
}

export function validateRecord(record) {
  const {id, kind, category, theme, level, generatedAt, source, audio, legacy, questionCount: count} = record;
  check(validId(id) && Object.hasOwn(formats, kind) && formats[kind].includes(category) &&
    text(theme) && ["B2", "C1"].includes(level) && validDate(generatedAt) && text(record.title) &&
    Number.isSafeInteger(count) && count >= 0 && typeof legacy === "boolean", "Invalid metadata: " + id);
  check(source && jsonPath(source.path) && Array.isArray(source.collection) &&
    source.collection.every(key => typeof key === "string" && /^[a-zA-Z0-9-]+$/.test(key)) &&
    (source.index === null || Number.isSafeInteger(source.index) && source.index >= 0), "Invalid source: " + id);
  check(arrayOf(record.sections, section => sections.includes(section)) &&
    JSON.stringify(record.sections) === JSON.stringify(sectionOptions(kind, category)), "Invalid sections: " + id);
  check(arrayOf(audio, mp3Path, Number(kind === "audio")) && new Set(audio).size === audio.length &&
    (kind === "audio" ? jsonPath(record.manifest) : record.manifest === null && !audio.length), "Invalid audio paths: " + id);
  if (!legacy) {
    check(source.path === "data/items/" + id + ".json" && !source.collection.length && source.index === null,
      "Use a dedicated payload for " + id);
    if (kind === "audio") check(record.manifest === "audio/" + id + "/manifest.json" &&
      audio.every(path => path.startsWith("audio/" + id + "/")), "Use a dedicated audio directory for " + id);
  }
}

export function validatePayload(record, item) {
  const {id, kind, category, legacy} = record;
  check(item && (item.id === id || legacy && !item.id) && record.title === titleOf(item) &&
    record.questionCount === questionCount(item), "Wrong payload for " + id);
  if (!legacy) check(item.day === undefined, "Unexpected day field: " + id);
  if (kind === "audio") {
    check(item.category === category && JSON.stringify(record.audio) === JSON.stringify(audioPaths(item)) &&
      mp3Path(item.audio) && arrayOf(item.segments, segment => text(segment?.en) && text(segment.ja) &&
        text(segment.speaker) && /^en-[A-Z]{2}-[A-Za-z]+Neural$/.test(segment.voice) &&
        (segment.rate === undefined || /^[+-]?\d+%$/.test(segment.rate)) &&
        (segment.pauseSeconds === undefined || seconds(segment.pauseSeconds)) &&
        (segment.gloss === undefined || arrayOf(segment.gloss, gloss => text(gloss?.en) && text(gloss.ja), 0))),
    "Invalid audio segments: " + id);
    if (!legacy) check(text(item.focus) && Number.isInteger(item.wordCount) && item.wordCount > 0,
      "Missing focus or wordCount: " + id);
    if (category === "repeat") check(item.segments.length === 7 && item.segments.every(segment => seconds(segment.pauseSeconds)),
      "Repeat requires seven segments with pauses: " + id);
    if (category === "interview") check(seconds(item.responseSeconds) && arrayOf(item.pairs, pair =>
      mp3Path(pair?.questionAudio) && mp3Path(pair.answerAudio)) &&
      item.segments.length === item.pairs.length * 2, "Invalid interview pairs: " + id);
    if (record.sections.includes("Listening")) check(arrayOf(item.questions, isChoice), "Invalid choices: " + id);
    if (record.sections.includes("Speaking")) check(record.questionCount === 0, "Unexpected graded Speaking questions: " + id);
  } else if (kind === "reading") {
    check(text(item.passage) && seconds(item.seconds), "Invalid reading passage or duration: " + id);
    if (category === "cloze") {
      const placeholders = [...item.passage.matchAll(/\{([^{}]*)\}/g)].map(match => match[1]);
      check(arrayOf(item.blanks, blank => Array.isArray(blank) && blank.length === 2 && blank.every(text)) &&
        placeholders.length === item.blanks.length && new Set(placeholders).size === item.blanks.length &&
        placeholders.every(value => /^\d+$/.test(value) && index(Number(value), item.blanks.length)),
      "Invalid cloze placeholders: " + id);
    } else check(arrayOf(item.questions, isChoice), "Invalid reading choices: " + id);
  } else {
    check(text(item.prompt), "Missing writing prompt: " + id);
    if (category === "order") check(typeof item.before === "string" && typeof item.after === "string" &&
      arrayOf(item.parts, text, 2) && arrayOf(item.answer, value => index(value, item.parts.length), 2) &&
      item.answer.length === item.parts.length && new Set(item.answer).size === item.parts.length, "Invalid word order: " + id);
    else check(seconds(item.seconds) && text(item.example) && arrayOf(item.posts, text, 0) &&
      arrayOf(item.requirements, text) && arrayOf(item.checklist, text), "Invalid writing task: " + id);
  }
}
