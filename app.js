"use strict";

const byId = id => document.getElementById(id);
const audio = byId("audio");
const categories = {
  all: "すべて",
  academic: "Academic Talk",
  conversation: "Conversation",
  announcement: "Announcement",
  response: "Choose a Response",
  repeat: "Listen and Repeat",
  interview: "Take an Interview",
};
const themes = ["環境科学と身近な話題", "認知心理学と大学生活", "生物学と生態系", "歴史・考古学と芸術",
  "経済学と社会学", "地学と天文学", "分野横断と初見演習"];
const storageKey = "toefl-shadowing-v1";
const initialStudyParams = new URLSearchParams(location.search);
const studyDays = themes.map((_, index) => index + 1);
const requestedStudyDay = Number(initialStudyParams.get("day"));

function readSettings() {
  try {
    return JSON.parse(localStorage.getItem(storageKey)) || {};
  } catch {
    return {};
  }
}

const stored = readSettings();
const settings = {
  day: Number.isInteger(stored.day) && stored.day >= 1 && stored.day <= 7 ? stored.day : 1,
  studyDay: [requestedStudyDay, stored.studyDay, stored.day].find(number => studyDays.includes(number)) || 1,
  lessons: stored.lessons && typeof stored.lessons === "object" ? stored.lessons : {},
  rate: ["0.75", "0.9", "1", "1.1", "1.25"].includes(stored.rate) ? stored.rate : "1",
  repeat: ["1", "3", "5", "infinite"].includes(stored.repeat) ? stored.repeat : "1",
  auto: stored.auto === true,
  english: stored.english !== false,
  gloss: stored.gloss !== false,
  japanese: stored.japanese === true,
};

let day = settings.day;
let items = [];
let trackManifest = {};
let current = null;
let category = "all";
let question = 0;
let clip = "question";
let repetitions = 0;
let resumeAt = 0;
let requestNumber = 0;
let sourceNumber = 0;
let lastSaved = 0;
let timerId = null;
let transcriptCues = [];
let activeCue = null;
let viewingPractice = false;
let shadowingLoaded = false;
let rollingShadowing = false;
const menu = byId("navigation");
const wideLayout = window.matchMedia("(min-width: 900px)");
const settingsPanel = byId("playback-settings");
const initialDaily = initialStudyParams.get("mode") === "daily" ||
  (!initialStudyParams.has("mode") && !initialStudyParams.has("day") && navigator.onLine);
const initialOtherMode = initialDaily ||
  /^(listening|speaking|reading|writing|commute-(am|pm))$/.test(initialStudyParams.get("mode") || "");
let menuTab = initialOtherMode ? "modes" : "materials";

function updateMenuState() {
  byId("menu-toggle").setAttribute("aria-expanded", String(menu.open));
  byId("app-frame").classList.toggle("sidebar-open", wideLayout.matches && menu.open);
}

function showMenuTab(tab, loadMaterials = true) {
  menuTab = tab;
  const materials = tab === "materials";
  byId("materials-tab").setAttribute("aria-pressed", String(materials));
  byId("modes-tab").setAttribute("aria-pressed", String(!materials));
  byId("library").hidden = !materials;
  byId("mode-menu").hidden = materials;
  if (materials && loadMaterials) ensureShadowingLoaded();
}

function openMenu(tab = menuTab, loadMaterials = true) {
  settingsPanel.open = false;
  showMenuTab(tab, loadMaterials);
  if (!menu.open) {
    if (wideLayout.matches) {
      const opener = document.activeElement;
      menu.show();
      if (opener === document.body) document.activeElement?.blur();
      else opener?.focus({preventScroll: true});
    } else menu.showModal();
  }
  updateMenuState();
}

function closeMobileMenu() {
  if (!wideLayout.matches && menu.open) menu.close();
}

function syncStudyNavigation(studyMode) {
  const shadowing = studyMode === "shadowing";
  closeMobileMenu();
  showMenuTab(shadowing ? "materials" : "modes", shadowing);
}

function ensureShadowingLoaded() {
  if (!rollingShadowing && (!shadowingLoaded || day !== settings.studyDay)) void loadDay(settings.studyDay);
}

function make(tag, content, className) {
  const node = document.createElement(tag);
  if (content) node.textContent = content;
  if (className) node.className = className;
  return node;
}

function persist() {
  if (!rollingShadowing) settings.day = current?.day ?? settings.day;
  if (current && !rollingShadowing) {
    settings.lessons[day] = {
      id: current.id, category, question, clip,
      position: resumeAt || (Number.isFinite(audio.currentTime) ? audio.currentTime : 0),
    };
  }
  try {
    localStorage.setItem(storageKey, JSON.stringify(settings));
  } catch {
    // Playback stays available when browser storage is disabled.
  }
}

function timeLabel(seconds) {
  const elapsed = Number.isFinite(seconds) ? Math.floor(seconds) : 0;
  return Math.floor(elapsed / 60) + ":" + String(elapsed % 60).padStart(2, "0");
}

function updateTimes() {
  const duration = Number.isFinite(audio.duration) ? audio.duration : 0;
  const seek = byId("seek");
  seek.disabled = !duration;
  seek.max = duration;
  seek.value = audio.currentTime || 0;
  byId("elapsed").textContent = timeLabel(audio.currentTime);
  byId("duration").textContent = timeLabel(duration);
  byId("back").disabled = !duration;
  byId("forward").disabled = !duration;
  highlightTranscript();
}

function highlightTranscript(followAfterSeek = false) {
  const time = audio.currentTime;
  const cue = audio.ended ? null : transcriptCues.find(entry => time >= entry.start && time < entry.end);
  if (cue !== activeCue) {
    activeCue?.node.classList.remove("spoken");
    activeCue?.line.classList.remove("current-line");
    activeCue = cue;
    cue?.node.classList.add("spoken");
    cue?.line.classList.add("current-line");
  } else if (!followAfterSeek) return;
  if (!cue) return;
  if (viewingPractice || (audio.paused && !followAfterSeek) || !byId("follow-transcript").checked) return;
  const panel = byId("reading-pane");
  const visible = panel.getBoundingClientRect();
  const line = cue.line.getBoundingClientRect();
  if (line.top < visible.top || line.bottom > visible.bottom) {
    panel.scrollTop += line.top - visible.top - 12;
  }
}

function syncPlayButton() {
  const playing = !audio.paused && !audio.ended;
  const play = byId("play");
  play.textContent = playing ? "❚❚" : "▶";
  play.setAttribute("aria-label", playing ? "一時停止" : "再生");
}

function stopTimer() {
  clearInterval(timerId);
  timerId = null;
  byId("timer").textContent = current?.category === "interview" ? "回答時間 " + current.responseSeconds + "秒" : "";
  byId("timer-notice").textContent = "";
}

function startTimer() {
  stopTimer();
  const deadline = Date.now() + current.responseSeconds * 1000;
  byId("timer-notice").textContent = "回答を始めてください。";
  function tick() {
    const remaining = Math.max(0, Math.ceil((deadline - Date.now()) / 1000));
    byId("timer").textContent = remaining ? "回答の残り " + remaining + "秒" : "時間終了 · 回答例を再生できます";
    if (!remaining) {
      clearInterval(timerId);
      timerId = null;
      byId("timer-notice").textContent = "回答時間が終了しました。";
    }
  }
  tick();
  timerId = setInterval(tick, 250);
}

function visibleItems() {
  return category === "all" ? items : items.filter(item => item.category === category);
}

function renderList() {
  const shown = visibleItems();
  const index = shown.indexOf(current);
  byId("count").textContent = shown.length + "教材";
  byId("materials").replaceChildren(...shown.map(item => {
    const row = make("li");
    const button = make("button", item.title);
    button.type = "button";
    if (item === current) button.setAttribute("aria-current", "true");
    button.append(make("small", categories[item.category] + " · " + item.level));
    button.addEventListener("click", () => {
      if (byId("shadowing-view").hidden) document.querySelector('[data-study="shadowing"]').click();
      if (item !== current) selectItem(item);
      if (!wideLayout.matches) {
        closeMobileMenu();
        byId("play").focus({preventScroll: true});
      } else {
        byId("materials").querySelector('[aria-current="true"]')?.focus({preventScroll: true});
      }
    });
    row.append(button);
    return row;
  }));
  byId("previous").disabled = index <= 0;
  byId("next").disabled = index < 0 || index >= shown.length - 1;
}

function appendEnglishLine(block, text, glosses, timing) {
  const line = make("div", "", "transcript-line");
  const english = make("p");
  english.lang = "en";
  const sentence = make("span", text, "transcript-sentence");
  english.append(sentence);
  line.append(english);
  if (timing) transcriptCues.push({node: sentence, line, start: timing[3], end: timing[4]});

  const matching = settings.gloss ? glosses.filter(entry => text.includes(entry.en)) : [];
  if (matching.length) {
    const notes = make("dl", "", "transcript-gloss");
    for (const {en, ja} of matching) {
      const entry = make("div");
      const term = make("dt", en);
      term.lang = "en";
      entry.append(term, make("dd", ja));
      notes.append(entry);
    }
    line.append(notes);
  }
  block.append(line);
}

function renderTranscript() {
  const transcript = byId("transcript");
  transcriptCues = [];
  activeCue = null;
  byId("english-toggle").setAttribute("aria-pressed", String(settings.english));
  const gloss = byId("gloss-toggle");
  if (gloss) {
    gloss.hidden = !settings.english;
    gloss.setAttribute("aria-pressed", String(settings.gloss));
  }
  byId("japanese-toggle").setAttribute("aria-pressed", String(settings.japanese));
  byId("follow-control").hidden = !settings.english;
  transcript.hidden = !settings.english && !settings.japanese;
  const timing = trackManifest[trackPath()]?.cues || [];
  const segments = current.category === "interview"
    ? [current.segments[question * 2 + Number(clip === "answer")]]
    : current.segments;
  transcript.replaceChildren(...segments.map((segment, i) => {
    const block = make("div", "", "segment");
    if (current.category === "repeat") {
      block.append(make("p", (i + 1) + " / 7 · 復唱 " + segment.pauseSeconds + "秒", "speaker"));
    } else if (current.category === "conversation") {
      block.append(make("p", segment.speaker, "speaker"));
    }
    if (settings.english) {
      const sentences = timing.filter(cue => cue[0] === i);
      if (sentences.length) {
        for (const cue of sentences) {
          appendEnglishLine(block, segment.en.slice(cue[1], cue[2]), segment.gloss ?? [], cue);
        }
      } else {
        appendEnglishLine(block, segment.en, segment.gloss ?? []);
      }
    }
    if (settings.japanese) block.append(make("p", segment.ja, "translation"));
    return block;
  }), make("p", current.focus, "focus"));
  if (audio.getAttribute("src")?.split("?")[0] === trackPath()) highlightTranscript(true);
}

function renderPractice() {
  const body = byId("practice-body");
  body.replaceChildren(...(current.questions || []).map((task, i) => {
    const group = make("fieldset");
    const legend = make("legend", task.prompt);
    legend.lang = current.category === "response" ? "ja" : "en";
    group.append(legend);
    const result = make("p", "", "practice-result");
    result.setAttribute("role", "status");
    task.options.forEach((option, j) => {
      const label = make("label");
      const input = make("input");
      input.type = "radio";
      input.name = "choice-" + i;
      input.addEventListener("change", () => {
        result.textContent = j === task.answer ? "正解" : "もう一度考えてみましょう";
      });
      const text = make("span", option);
      text.lang = "en";
      label.append(input, text);
      group.append(label);
    });
    group.append(result);
    return group;
  }));
  showPractice(current.category === "response");
}

function showPractice(show) {
  viewingPractice = Boolean(show && current?.questions?.length);
  const toggle = byId("practice-toggle");
  toggle.hidden = !current?.questions?.length;
  toggle.setAttribute("aria-pressed", String(viewingPractice));
  toggle.textContent = viewingPractice ? "台本に戻る" : "理解チェック";
  byId("practice").hidden = !viewingPractice;
  byId("script-pane").hidden = viewingPractice;
  byId("reading-pane").scrollTop = 0;
  if (!viewingPractice) highlightTranscript(true);
}

function trackPath() {
  if (current.category !== "interview") return current.audio;
  const pair = current.pairs[question];
  return clip === "answer" ? pair.answerAudio : pair.questionAudio;
}

function renderInterview() {
  const interview = current.category === "interview";
  byId("interview").hidden = !interview;
  if (!interview) return;
  const buttons = byId("interview-questions");
  buttons.replaceChildren(...current.pairs.map((_, i) => {
    const button = make("button", "Q" + (i + 1));
    button.type = "button";
    button.setAttribute("aria-pressed", String(i === question));
    button.addEventListener("click", () => {
      if (i !== question) {
        selectClip(i, "question", false);
        buttons.children[i].focus();
      }
    });
    return button;
  }));
  byId("listen-question").setAttribute("aria-pressed", String(clip === "question"));
  byId("listen-answer").setAttribute("aria-pressed", String(clip === "answer"));
}

async function playAudio() {
  const version = sourceNumber;
  if (!current || !audio.getAttribute("src")) return;
  byId("audio-status").textContent = "";
  try {
    await audio.play();
  } catch (error) {
    if (version !== sourceNumber || error.name === "AbortError") return;
    byId("audio-status").textContent = audio.error
      ? "音声を読み込めません。ファイルと接続を確認してください。"
      : "再生を開始できません。再生ボタンを押してください。";
  }
}

function loadSource(position = 0) {
  sourceNumber += 1;
  audio.pause();
  byId("reading-pane").scrollTop = 0;
  repetitions = 0;
  resumeAt = position;
  lastSaved = 0;
  stopTimer();
  const path = trackPath();
  byId("audio-status").textContent = "";
  byId("play").disabled = !trackManifest[path];
  if (trackManifest[path]) {
    audio.src = path + "?v=" + trackManifest[path].sha256.slice(0, 12);
  } else {
    audio.removeAttribute("src");
    byId("audio-status").textContent = "この教材の音声は準備中です。";
  }
  audio.defaultPlaybackRate = Number(settings.rate);
  audio.playbackRate = Number(settings.rate);
  audio.load();
  updateTimes();
  syncPlayButton();
}

function selectClip(index, kind, play) {
  if (index !== question || kind !== clip) {
    question = index;
    clip = kind;
    renderInterview();
    renderTranscript();
    loadSource();
    persist();
  } else {
    stopTimer();
    seekTo(0);
    repetitions = 0;
  }
  if (play) void playAudio();
}

function selectItem(item, play = false, saved = {}) {
  current = item;
  question = Number.isInteger(saved.question) && item.pairs?.[saved.question] ? saved.question : 0;
  clip = saved.clip === "answer" ? "answer" : "question";
  byId("track-type").textContent = categories[item.category] + " · " + item.level + " · " + item.wordCount + "語";
  byId("track-title").textContent = item.title;
  byId("context").hidden = !item.context;
  byId("context").textContent = item.context || "";
  renderList();
  renderInterview();
  renderTranscript();
  renderPractice();
  loadSource(Number.isFinite(saved.position) && saved.position >= 0 ? saved.position : 0);
  persist();
  if (play) void playAudio();
}

function step(direction, play = false) {
  const shown = visibleItems();
  const next = shown[shown.indexOf(current) + direction];
  if (next) selectItem(next, play);
}

function seekTo(seconds) {
  if (Number.isFinite(audio.duration)) {
    audio.currentTime = Math.max(0, Math.min(audio.duration, seconds));
  }
}

function renderDayButtons(container) {
  container.replaceChildren(...studyDays.map(number => {
    const button = make("button", "Day");
    button.type = "button";
    button.setAttribute("aria-label", "Day " + number);
    button.append(make("span", String(number)));
    if (settings.studyDay === number) button.setAttribute("aria-current", "true");
    button.addEventListener("click", () => {
      if (setStudyDay(number)) {
        byId(container.id)?.querySelector('[aria-current="true"]')?.focus({preventScroll: true});
      }
    });
    return button;
  }));
}

function renderDays() {
  renderDayButtons(byId("days"));
  renderDayButtons(byId("mode-days"));
  byId("day-shortcut").textContent = "Day " + settings.studyDay;
  byId("day-shortcut").setAttribute("aria-label", "Day " + settings.studyDay + " の学習日を変更");
}

function setStudyDay(number) {
  if (settings.studyDay === number || !studyDays.includes(number)) return false;
  settings.studyDay = number;
  persist();
  renderDays();
  if (menuTab === "materials" || !byId("shadowing-view").hidden) ensureShadowingLoaded();
  document.dispatchEvent(new Event("studydaychange"));
  return true;
}

function openRollingShadowing(item, tracks) {
  if (!rollingShadowing && current) persist();
  rollingShadowing = true;
  shadowingLoaded = false;
  requestNumber += 1;
  day = settings.studyDay;
  items = [item];
  trackManifest = tracks;
  category = "all";
  byId("day-status").textContent = "";
  byId("workspace").hidden = false;
  selectItem(item);
}

function closeRollingShadowing() {
  if (!rollingShadowing) return;
  audio.pause();
  audio.removeAttribute("src");
  audio.load();
  stopTimer();
  sourceNumber += 1;
  rollingShadowing = false;
  current = null;
  items = [];
  byId("workspace").hidden = true;
}

async function loadDay(number) {
  shadowingLoaded = true;
  if (current) persist();
  const version = ++requestNumber;
  sourceNumber += 1;
  current = null;
  audio.pause();
  audio.removeAttribute("src");
  audio.load();
  stopTimer();
  day = number;
  byId("day-title").textContent = "Day " + day + "  " + themes[day - 1];
  items = [];
  byId("materials").replaceChildren();
  byId("count").textContent = "";
  byId("category").disabled = true;
  byId("workspace").hidden = true;
  const setStatus = message => {
    byId("day-status").textContent = message;
    byId("library-status").textContent = message;
  };
  setStatus("教材を読み込み中…");
  const code = "day" + String(day).padStart(2, "0");
  try {
    const [data, manifest] = await Promise.all([
      fetch("data/" + code + ".json", {cache: "no-store"}),
      fetch("audio/" + code + "/manifest.json", {cache: "no-store"}),
    ]);
    if (version !== requestNumber) return;
    if (data.status === 404 || manifest.status === 404) {
      setStatus("Day " + day + " の教材と音声は準備中です。");
      return;
    }
    if (!data.ok || !manifest.ok) throw new Error("Request failed");
    const [source, media] = await Promise.all([data.text(), manifest.json()]);
    const normalized = source.replace(/\r\n?/g, "\n");
    const content = JSON.parse(normalized);
    if (crypto.subtle) {
      const bytes = new TextEncoder().encode(normalized);
      const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", bytes));
      const hash = Array.from(digest, byte => byte.toString(16).padStart(2, "0")).join("");
      if (hash !== media.dataSha256) throw new Error("Audio manifest is outdated");
    }
    if (version !== requestNumber) return;
    if (content.day !== day || !content.items?.length || !media.tracks) throw new Error("Invalid data");
    const paths = content.items.flatMap(item => item.category === "interview"
      ? item.pairs.flatMap(pair => [pair.questionAudio, pair.answerAudio]) : [item.audio]);
    if (!paths.every(path => media.tracks[path]?.seconds > 0)) throw new Error("Incomplete audio");
    items = content.items;
    trackManifest = media.tracks;
    const saved = settings.lessons[day] || {};
    category = Object.hasOwn(categories, saved.category) ? saved.category : "all";
    byId("category").value = category;
    byId("day-title").textContent = "Day " + day + "  " + content.title;
    const item = visibleItems().find(entry => entry.id === saved.id) || visibleItems()[0];
    if (!item) throw new Error("Empty category");
    selectItem(item, false, item.id === saved.id ? saved : {});
    byId("category").disabled = false;
    byId("workspace").hidden = false;
    setStatus("");
  } catch {
    if (version === requestNumber) setStatus("教材または音声を読み込めません。サーバーと教材ファイルを確認してください。");
  }
}

Object.entries(categories).forEach(([key, label]) => byId("category").add(new Option(label, key)));
byId("rate").value = settings.rate;
byId("repeat").value = settings.repeat;
byId("autoplay").checked = settings.auto;
byId("category").addEventListener("change", event => {
  category = event.target.value;
  const shown = visibleItems();
  if (shown.includes(current)) {
    renderList();
    persist();
  } else {
    selectItem(shown[0]);
  }
});
byId("rate").addEventListener("change", event => {
  settings.rate = event.target.value;
  audio.defaultPlaybackRate = Number(settings.rate);
  audio.playbackRate = Number(settings.rate);
  persist();
});
byId("repeat").addEventListener("change", event => {
  settings.repeat = event.target.value;
  repetitions = 0;
  persist();
});
byId("autoplay").addEventListener("change", event => {
  settings.auto = event.target.checked;
  persist();
});
[["english-toggle", "english"], ["gloss-toggle", "gloss"], ["japanese-toggle", "japanese"]].forEach(([id, key]) => {
  byId(id)?.addEventListener("click", () => {
    if (viewingPractice) {
      settings[key] = true;
      showPractice(false);
    } else settings[key] = !settings[key];
    renderTranscript();
    persist();
  });
});
byId("practice-toggle").addEventListener("click", () => showPractice(!viewingPractice));
byId("settings-close").addEventListener("click", () => {
  settingsPanel.open = false;
  settingsPanel.querySelector("summary").focus({preventScroll: true});
});
byId("menu-toggle").addEventListener("click", () => {
  if (menu.open) menu.close();
  else openMenu();
});
byId("day-shortcut").addEventListener("click", () => {
  if (byId("today-shortcut").getAttribute("aria-pressed") === "true") {
    document.dispatchEvent(new Event("showlegacy"));
  }
  openMenu(byId("shadowing-view").hidden ? "modes" : "materials");
});
byId("materials-tab").addEventListener("click", () => {
  document.dispatchEvent(new Event("showlegacy"));
  openMenu("materials");
});
byId("modes-tab").addEventListener("click", () => showMenuTab("modes"));
byId("menu-close").addEventListener("click", () => {
  menu.close();
  byId("menu-toggle").focus();
});
menu.addEventListener("click", event => {
  if (event.target !== menu || wideLayout.matches) return;
  const bounds = menu.getBoundingClientRect();
  if (event.clientX >= bounds.right || event.clientX < bounds.left) menu.close();
});
menu.addEventListener("close", updateMenuState);
wideLayout.addEventListener("change", () => {
  if (menu.open) menu.close();
  if (wideLayout.matches) openMenu(menuTab, false);
  else updateMenuState();
});
document.addEventListener("pointerdown", event => {
  if (settingsPanel.open && !settingsPanel.contains(event.target)) settingsPanel.open = false;
});
document.addEventListener("keydown", event => {
  if (event.key === "Escape" && settingsPanel.open) {
    settingsPanel.open = false;
    settingsPanel.querySelector("summary").focus();
    event.preventDefault();
  }
});
byId("previous").addEventListener("click", () => step(-1, !audio.paused));
byId("next").addEventListener("click", () => step(1, !audio.paused));
byId("back").addEventListener("click", () => seekTo(audio.currentTime - 5));
byId("forward").addEventListener("click", () => seekTo(audio.currentTime + 5));
byId("seek").addEventListener("input", event => seekTo(Number(event.target.value)));
byId("play").addEventListener("click", () => {
  if (audio.paused) {
    if (audio.ended) repetitions = 0;
    stopTimer();
    void playAudio();
  } else audio.pause();
});
byId("listen-question").addEventListener("click", () => selectClip(question, "question", true));
byId("listen-answer").addEventListener("click", () => selectClip(question, "answer", true));
audio.addEventListener("loadedmetadata", () => {
  if (resumeAt > 0 && resumeAt < audio.duration - 0.2) seekTo(resumeAt);
  resumeAt = 0;
  updateTimes();
});
audio.addEventListener("timeupdate", () => {
  updateTimes();
  if (Math.abs(audio.currentTime - lastSaved) >= 3) {
    persist();
    lastSaved = audio.currentTime;
  }
});
audio.addEventListener("seeked", () => {
  updateTimes();
  highlightTranscript(true);
  persist();
});
audio.addEventListener("play", () => {
  syncPlayButton();
  highlightTranscript(true);
});
audio.addEventListener("pause", () => {
  syncPlayButton();
  if (audio.readyState >= 1) persist();
});
audio.addEventListener("error", () => {
  if (!current || !audio.getAttribute("src") || !audio.error) return;
  byId("audio-status").textContent = "音声を読み込めません。ファイルと接続を確認してください。";
  syncPlayButton();
});
audio.addEventListener("ended", () => {
  syncPlayButton();
  highlightTranscript();
  if (!current) return;
  repetitions += 1;
  if (settings.repeat === "infinite" || repetitions < Number(settings.repeat)) {
    seekTo(0);
    void playAudio();
  } else if (current.category === "interview" && clip === "question") {
    startTimer();
  } else if (settings.auto) {
    step(1, true);
  }
});
window.addEventListener("pagehide", persist);

if (studyDays.includes(requestedStudyDay)) persist();
renderDays();
showMenuTab(menuTab, !initialOtherMode);
if (wideLayout.matches) openMenu(menuTab, false);
