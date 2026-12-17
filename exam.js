"use strict";

(() => {
  const tabs = document.querySelectorAll("[data-study]");
  const view = byId("exam-view");
  const body = byId("exam-body");
  const listeningDock = byId("listening-dock");
  const types = {
    listening: {response: "Choose a Response", conversation: "Conversation", announcement: "Announcement", academic: "Academic Talk"},
    speaking: {repeat: "Listen and Repeat", interview: "Take an Interview"},
    reading: {cloze: "Complete the Words", daily: "Read in Daily Life", academic: "Academic Passage"},
    writing: {order: "Build a Sentence", email: "Write an Email", discussion: "Academic Discussion"},
  };
  const intros = {
    listening: "音声を一度聞いてから答えます。画面下で英文と日本語訳を開けます。",
    speaking: "初見で声に出してから、台本や回答例と一緒に聞き直せます。面接は質問ごとに45秒です。",
    reading: "時間を測って解き、答えを判断した根拠を本文の中で確認します。",
    writing: "まず制限時間内に書き、最後に回答例とチェック項目で見直します。",
  };
  const spokenSets = {
    repeat: [["repeat-01", "大学の温室ツアー"]],
    interview: [["interview-01", "大学での学び方と授業録画"]],
  };
  const commutePlans = {
    "commute-am": {
      title: "朝通勤",
      intro: "英語の耳慣らしから始め、短い文章と講義で要点をつかむ練習です。",
      steps: [
        {label: "短い応答", minutes: 2, kind: "listening", id: "exam-response"},
        {label: "大学での会話", minutes: 4, kind: "listening", id: "exam-conversation"},
        {label: "心理学の講義", minutes: 5, kind: "listening", id: "exam-academic"},
        {label: "実用文を読む", minutes: 3, kind: "daily", id: "daily-lab"},
        {label: "学術文を読む", minutes: 6, kind: "academic", id: "reading-seeds"},
      ],
    },
    "commute-pm": {
      title: "夜通勤",
      intro: "聞き取りの後に、実用文の読み取りと語順の練習をします。",
      steps: [
        {label: "学内の告知", minutes: 3, kind: "listening", id: "exam-announcement"},
        {label: "生態学の講義", minutes: 5, kind: "listening", id: "academic-04"},
        {label: "短い応答", minutes: 2, kind: "listening", id: "response-03"},
        {label: "メールを読む", minutes: 3, kind: "daily", id: "daily-books"},
        {label: "語句をタップで整序", minutes: 7, kind: "order"},
      ],
    },
  };
  let mode = "shadowing";
  let task = "";
  let variant = 0;
  let revision = 0;
  let media = null;
  let interval = null;
  let practiceData = null;
  let audioData = null;
  let baseAudioRequest = null;
  let extraAudioRequest = null;
  const dailyAudioRequests = new Map();
  let commute = null;
  let commuteInterval = null;
  let offlineRegistration = null;
  let activeRecording = null;
  const packCache = "toefl-commute-v1";
  let daily = null;
  const packVersion = "rolling-1";
  const packResources = ["./", "style.css?v=" + packVersion, "app.js?v=" + packVersion, "exam.js?v=" + packVersion, "data/exam.json", "data/exam-listening.json",
    "data/day01.json", "audio/day01/manifest.json", "audio/exam/manifest.json"];

  function dayCode(number) {
    return "day" + String(number).padStart(2, "0");
  }

  function practicePaths(number) {
    const code = dayCode(number);
    return ["data/" + code + ".json", "audio/" + code + "/manifest.json"];
  }

  function commutePlan(key, number) {
    const plan = commutePlans[key];
    if (number === 1) return plan;
    const prefix = dayCode(number) + "-";
    const ids = key === "commute-am"
      ? [prefix + "response-01", prefix + "conversation-01", prefix + "academic-01", "daily-day" + number + "-1", "academic-day" + number]
      : [prefix + "announcement-01", prefix + "academic-02", prefix + "response-02", "daily-day" + number + "-2"];
    return {...plan, steps: plan.steps.map((step, index) => ({
      ...step,
      id: ids[index],
      label: step.label.endsWith("の講義") ? "学術講義を聞く" : step.kind === "daily" ? "実用文を読む" : step.label,
    }))};
  }

  function syncUrl() {
    const url = new URL(location.href);
    url.searchParams.set("mode", mode);
    if (mode !== "daily" && mode !== "writing") url.searchParams.set("day", settings.studyDay);
    else url.searchParams.delete("day");
    history.replaceState(null, "", url);
  }

  function daySelector() {
    const label = make("label", "学習日", "exam-variant");
    const select = make("select");
    select.setAttribute("aria-label", "学習日");
    studyDays.forEach(number => select.add(new Option("Day " + number, number)));
    select.value = settings.studyDay;
    select.addEventListener("change", () => {
      if (setStudyDay(Number(select.value))) view.querySelector('select[aria-label="学習日"]')?.focus();
    });
    label.append(select);
    return label;
  }

  function button(label, fn, primary = false) {
    const element = make("button", label, primary ? "exam-primary" : "");
    element.type = "button";
    element.addEventListener("click", fn);
    return element;
  }

  function english(tag, value, className) {
    const element = make(tag, value, className);
    element.lang = "en";
    return element;
  }

  function list(values, englishText = false) {
    const element = make("ul", "", "exam-bullets");
    values.forEach(value => element.append(englishText ? english("li", value) : make("li", value)));
    return element;
  }

  function block(text) {
    return english("div", text, "exam-passage");
  }

  function status() {
    const node = make("p", "", "exam-status");
    node.setAttribute("role", "status");
    return node;
  }

  function clearTimer() {
    clearInterval(interval);
    interval = null;
  }

  function stopMedia() {
    if (media) {
      media.pause();
      media = null;
    }
  }

  function countdown(node, seconds, done) {
    clearTimer();
    const until = Date.now() + seconds * 1000;
    const update = () => {
      const left = Math.max(0, Math.ceil((until - Date.now()) / 1000));
      node.textContent = left ? "残り " + timeLabel(left) : "時間終了";
      if (!left) {
        clearTimer();
        done();
      }
    };
    update();
    interval = setInterval(update, 200);
  }

  async function getJSON(path) {
    const result = await fetch(path, {cache: "no-store"});
    if (!result.ok) throw new Error(path);
    return result.json();
  }

  async function getAudioData(includeListening) {
    if (!baseAudioRequest) {
      baseAudioRequest = Promise.all([getJSON("data/day01.json"), getJSON("audio/day01/manifest.json")])
        .then(([day, manifest]) => ({day, manifest})).catch(error => {
          baseAudioRequest = null;
          throw error;
        });
    }
    if (includeListening && !extraAudioRequest) {
      extraAudioRequest = Promise.all([getJSON("data/exam-listening.json"), getJSON("audio/exam/manifest.json")])
        .then(([fresh, examManifest]) => ({fresh, examManifest})).catch(error => {
          extraAudioRequest = null;
          throw error;
        });
    }
    const [base, extra] = await Promise.all([baseAudioRequest, includeListening ? extraAudioRequest : null]);
    return {...base, ...extra};
  }

  function getDailyAudio(number) {
    if (!dailyAudioRequests.has(number)) {
      const request = Promise.all(practicePaths(number).map(getJSON))
        .then(([day, manifest]) => {
          if (day.day !== number || !day.items.every(item => {
            const files = item.pairs?.flatMap(pair => [pair.questionAudio, pair.answerAudio]) || [item.audio];
            return files.every(path => manifest.tracks[path]?.seconds > 0);
          })) throw new Error("Incomplete Day " + number);
          return {day, manifest};
        }).catch(error => {
          dailyAudioRequests.delete(number);
          throw error;
        });
      dailyAudioRequests.set(number, request);
    }
    return dailyAudioRequests.get(number);
  }

  function mediaUrl(path, bundle = audioData) {
    const manifest = path.startsWith("audio/exam/") ? bundle.examManifest : bundle.manifest;
    const record = manifest.tracks[path];
    if (!record) throw new Error("Missing audio " + path);
    return path + "?v=" + record.sha256.slice(0, 12);
  }

  function listeningItem(id, bundle = audioData) {
    return (bundle.fresh?.items || []).concat(bundle.day.items).find(item => item.id === id);
  }

  function setupAudio(path) {
    stopMedia();
    media = new Audio();
    media.preload = "metadata";
    media.src = mediaUrl(path);
    return media;
  }

  function play(element, feedback, onFailure = () => {}) {
    activeRecording?.pausePlayback();
    feedback.textContent = "";
    void element.play().catch(error => {
      if (error.name === "AbortError" || element !== media) return;
      feedback.textContent = "音声を再生できません。接続を確認して、もう一度押してください。";
      onFailure();
    });
  }

  function resetExercise() {
    clearTimer();
    closeRollingShadowing();
    stopMedia();
    activeRecording?.dispose();
    activeRecording = null;
    listeningDock.hidden = true;
    listeningDock.replaceChildren();
    body.replaceChildren();
  }

  function showDailyExercise(entry, item, manifest, reasons) {
    const {record, step} = entry;
    resetExercise();
    byId("exam-heading").textContent = record.title;
    byId("exam-intro").textContent = "";
    byId("exam-scroll").scrollTop = 0;
    const shadow = step.section === "Shadowing";
    byId("shadowing-view").hidden = !shadow;
    view.hidden = shadow;

    if (shadow) {
      openRollingShadowing(item, manifest.tracks);
      return;
    }
    if (manifest) audioData = {manifest, examManifest: manifest};
    if (step.section === "Listening") renderListening(item, reasons, step.targets);
    else if (record.category === "repeat") renderRepeat(item);
    else if (record.category === "interview") renderInterviewExercise(item);
    else if (record.kind === "reading") renderReading(item, record.category, step.targets);
    else if (record.category === "order") renderOrder([item]);
    else renderWriting(item);
  }

  async function renderDaily(request) {
    byId("shadowing-view").hidden = true;
    view.hidden = false;
    byId("exam-heading").textContent = "今日の学習";
    byId("exam-intro").textContent = "";
    byId("exam-tasks").replaceChildren();
    byId("commute-controls").hidden = true;
    if (!daily) {
      try {
        const {createDaily} = await import("./daily.mjs");
        if (request !== revision) return;
        daily = createDaily({dashboard: body, toolbar: byId("daily-toolbar"), fetchJSON: getJSON,
          showDashboard: () => void render(), showExercise: showDailyExercise});
      } catch {
        if (request === revision) body.append(make("p", "日替わり学習を読み込めません。"),
          button("再読み込み", () => void render()));
        return;
      }
    }
    await daily.render(() => request === revision);
  }

  async function render() {
    const request = ++revision;
    resetExercise();
    daily?.endActivity();
    if (mode === "shadowing") return;
    if (mode === "daily") {
      await renderDaily(request);
      return;
    }
    byId("commute-controls").hidden = !commute;
    if (commute) {
      await renderCommute(request);
      return;
    }
    byId("exam-heading").textContent = mode[0].toUpperCase() + mode.slice(1);
    byId("exam-intro").textContent = intros[mode];
    byId("exam-tasks").replaceChildren(...Object.entries(types[mode]).map(([key, label]) => {
      const element = button(label, () => {
        if (task === key) return;
        task = key;
        variant = 0;
        void render();
        byId("exam-tasks").querySelector('[aria-pressed="true"]')?.focus();
      });
      element.setAttribute("aria-pressed", String(key === task));
      return element;
    }));
    const audioMode = mode === "speaking" || mode === "listening";
    if (audioMode || mode === "reading") body.append(daySelector());
    const loading = make("p", "教材を読み込み中…");
    body.append(loading);
    try {
      if (!practiceData) practiceData = await getJSON("data/exam.json");
      if (request !== revision) return;
      const studyDay = settings.studyDay;
      const weekDay = audioMode && studyDay > 1;
      const daily = weekDay ? await getDailyAudio(studyDay) : audioMode ? await getAudioData(mode === "listening") : null;
      if (request !== revision) return;

      loading.remove();
      if (daily) audioData = {...audioData, ...daily};
      if (mode === "writing" && task === "order") {
        renderOrder(practiceData.writing.order);
        return;
      }
      const items = weekDay ? daily.day.items.filter(item => item.category === task).map(item => [item.id, item.title])
        : mode === "speaking" ? spokenSets[task]
        : mode === "reading" ? practiceData.reading[task].filter(item => (item.day || 1) === studyDay)
        : practiceData[mode][task];
      const selected = items[variant];
      if (!selected) throw new Error("Missing exercise");
      addVariant(items);
      if (audioMode) {
        const item = listeningItem(selected[0]);
        if (!item) throw new Error("Missing lesson");
        if (mode === "listening") renderListening(item, selected[2]);
        else if (task === "repeat") renderRepeat(item);
        else renderInterviewExercise(item);
      } else if (mode === "reading") {
        renderReading(selected);
      } else {
        renderWriting(selected);
      }
    } catch {
      if (request === revision) {
        loading.remove();
        body.append(make("p", "教材を読み込めません。接続を確認してから再試行してください。"),
          button("再読み込み", () => void render()));
      }
    }
  }

  function readCommute(route, number) {
    const key = number === 1 ? route : route + "-" + dayCode(number);
    const steps = commutePlans[route].steps.length;
    let saved = null;
    try {
      saved = JSON.parse(localStorage.getItem(key));
    } catch {
      // The session is still usable with storage disabled.
    }
    return {
      key,
      route,
      day: number,
      index: Number.isInteger(saved?.index) && saved.index >= 0 && saved.index <= steps ? saved.index : 0,
      remaining: Number.isFinite(saved?.remaining) ? Math.min(1200, Math.max(0, saved.remaining)) : 1200,
      deadline: null,
    };
  }

  function remainingTime(session) {
    return session.deadline === null ? session.remaining : Math.max(0, Math.ceil((session.deadline - Date.now()) / 1000));
  }

  function saveCommute() {
    if (!commute) return;
    try {
      localStorage.setItem(commute.key, JSON.stringify({index: commute.index, remaining: remainingTime(commute)}));
    } catch {
      // Saving is optional.
    }
  }

  async function workerRegistration() {
    if (!offlineRegistration) {
      offlineRegistration = navigator.serviceWorker.register("sw.js")
        .then(() => navigator.serviceWorker.ready)
        .catch(error => {
          offlineRegistration = null;
          throw error;
        });
    }
    return offlineRegistration;
  }

  async function offlineUrls(scope) {
    const laterDays = studyDays.slice(1);
    const bundles = await Promise.all([getAudioData(true), ...laterDays.map(getDailyAudio)]);
    const assetUrls = studyDays.flatMap((number, index) => Object.keys(commutePlans).flatMap(route => {
      const bundle = bundles[index];
      return commutePlan(route, number).steps.filter(step => step.kind === "listening")
        .map(step => mediaUrl(listeningItem(step.id, bundle).audio, bundle));
    }));
    return [...packResources, ...laterDays.flatMap(practicePaths), ...new Set(assetUrls)].map(path => new URL(path, scope));
  }

  function offlineControls() {
    const wrap = make("div", "", "commute-offline");
    if (!("serviceWorker" in navigator) || !("caches" in window)) return wrap;
    const feedback = status();
    const scope = new URL("./", location.href);
    const receipt = new URL("?offline-pack=" + packVersion, scope);
    const download = button("朝・夜の7日分をオフライン保存", async () => {
      download.disabled = true;
      feedback.textContent = "教材と音声を保存中…";
      try {
        const registration = await workerRegistration();
        const store = await caches.open(packCache + ":" + registration.scope);
        const urls = await offlineUrls(registration.scope);
        await store.addAll(urls.map(url => new Request(url, {cache: "reload"})));
        await store.put(receipt, new Response(packVersion));
        feedback.textContent = "保存済み。通信がなくても朝・夜のDay 1〜7を使えます。";
        download.textContent = "オフライン教材を更新";
      } catch {
        feedback.textContent = "保存できませんでした。接続を確認して再試行してください。";
      } finally {
        download.disabled = false;
      }
    });
    wrap.append(download, feedback);
    void caches.match(receipt, {cacheName: packCache + ":" + scope.href}).then(response => {
      if (!response || download.disabled) return;
      feedback.textContent = "朝・夜の7日分を保存済み";
      download.textContent = "オフライン教材を更新";
    }).catch(() => {});
    return wrap;
  }

  function advanceCommute() {
    commute.index += 1;
    saveCommute();
    void render();
    byId("exam-heading").scrollIntoView({block: "start"});
  }

  function nextOrRetry() {
    return commute ? button("次の練習へ", advanceCommute, true) : button("もう一度", () => void render());
  }

  async function renderCommute(request) {
    const session = commute;
    const plan = commutePlan(session.route, session.day);
    const step = plan.steps[session.index];
    const controls = byId("commute-controls");
    clearInterval(commuteInterval);
    byId("exam-heading").textContent = plan.title + " · Day " + session.day + " · 20分";
    byId("exam-intro").textContent = plan.intro;
    const picker = make("nav", "", "days commute-days");
    picker.id = "commute-days";
    picker.setAttribute("aria-label", "通勤の学習日");
    renderDayButtons(picker);
    byId("exam-tasks").replaceChildren(picker);
    controls.replaceChildren();
    body.append(make("p", "教材を読み込み中…"));
    try {
      const [, dailyAudio] = await Promise.all([
        practiceData ? null : getJSON("data/exam.json").then(data => { practiceData = data; }),
        session.day === 1 ? getAudioData(true) : getDailyAudio(session.day),
      ]);
      if (request !== revision) return;
      audioData = dailyAudio;
      body.replaceChildren();
      if (!step) {
        session.deadline = null;
        session.remaining = 1200;
        saveCommute();
        body.append(make("h2", "通勤メニュー完了"), button("最初から", () => {
          session.index = 0;
          saveCommute();
          void render();
        }, true));
        return;
      }
      if (session.deadline === null) {
        const overview = make("ol", "", "commute-plan");
        plan.steps.forEach(entry => {
          const item = entry.kind === "listening" ? listeningItem(entry.id)
            : entry.kind === "order" ? null : practiceData.reading[entry.kind].find(row => row.id === entry.id);
          const row = make("li");
          row.append(make("span", entry.label + " · " + entry.minutes + "分"));
          if (item) row.append(make("small", item.title));
          overview.append(row);
        });
        const label = session.index || session.remaining < 1200 ? "続きから始める" : "通勤練習を始める";
        body.append(overview, button(label, () => {
          session.deadline = Date.now() + session.remaining * 1000;
          void render();
        }, true), offlineControls());
        return;
      }

      const clock = make("span");
      clock.setAttribute("role", "timer");
      const tick = () => {
        const left = remainingTime(session);
        clock.textContent = left ? "全体の残り " + timeLabel(left) : "20分の目安に到達";
        if (!left) clearInterval(commuteInterval);
      };
      tick();
      if (remainingTime(session)) commuteInterval = setInterval(tick, 250);
      const heading = make("h2", step.label);
      const tools = make("div", "", "exam-actions commute-progress");
      tools.append(make("span", (session.index + 1) + " / " + plan.steps.length + " · 目安 " + step.minutes + "分"), clock,
        button("中断", () => {
          session.remaining = remainingTime(session);
          session.deadline = null;
          saveCommute();
          void render();
        }), button("スキップ", advanceCommute));
      controls.append(tools);
      body.append(heading);
      if (step.kind === "listening") {
        const item = listeningItem(step.id);
        const review = practiceData.listening[item.category].find(row => row[0] === step.id);
        renderListening(item, review?.[2]);
      } else if (step.kind === "order") {
        renderOrder(session.day === 1 ? practiceData.writing.order : practiceData.commuteOrder[session.day]);
      } else {
        const item = practiceData.reading[step.kind].find(entry => entry.id === step.id);
        if (session.day > 1) body.append(make("h3", item.title));
        renderReading(item);
      }
    } catch {
      if (request === revision) body.replaceChildren(make("p", "通勤教材を読み込めません。接続を確認してください。"),
        button("再読み込み", () => void render()));
    }
  }

  function addVariant(items) {
    const chosen = items[variant];
    const title = Array.isArray(chosen) ? chosen[1] : chosen.title;
    if (items.length === 1) {
      body.append(make("h2", title));
      return;
    }
    const label = make("label", "教材", "exam-variant");
    const select = make("select");
    select.setAttribute("aria-label", "教材");
    items.forEach((item, index) => select.add(new Option(Array.isArray(item) ? item[1] : item.title, index)));
    select.value = variant;
    select.addEventListener("change", () => {
      variant = Number(select.value);
      void render().then(() => body.querySelector(".exam-variant:last-of-type select")?.focus());
    });
    label.append(select);
    body.append(label);
  }

  function makeTimed(seconds, content, complete, label = "時間を測って始める", initiallyHidden = true) {
    if (mode === "daily") seconds = Math.min(seconds, 300);
    const time = make("p", "制限時間 " + timeLabel(seconds), "exam-clock");
    time.setAttribute("role", "timer");
    const notice = status();
    const tools = make("div", "", "exam-actions");
    const start = button(label, () => {
      content.hidden = false;
      start.hidden = true;
      submit.hidden = false;
      countdown(time, seconds, () => finish(true));
    }, true);
    const submit = button("終了して答えを確認", () => finish(false), true);
    function finish(expired) {
      clearTimer();
      submit.hidden = true;
      time.textContent = expired ? "時間終了" : "練習終了";
      notice.textContent = expired ? "制限時間になりました。" : "";
      complete(expired);
      if (done) done.hidden = false;
    }
    const done = mode === "daily" ? null : nextOrRetry();
    content.hidden = initiallyHidden;
    submit.hidden = true;
    tools.append(start, submit);
    if (done) {
      done.hidden = true;
      tools.append(done);
    }
    body.append(time, content, tools, notice);
  }

  function choices(questions, parent, reasons = [], targets = []) {
    const entries = questions.flatMap((item, index) => {
      if (targets.length && !targets.includes(index)) return [];
      const group = make("fieldset", "", "exam-choice");
      group.append(english("legend", (index + 1) + ". " + item.prompt));
      const inputs = item.options.map((option, optionIndex) => {
        const label = make("label");
        const input = make("input");
        input.type = "radio";
        input.name = "exam-choice-" + index;
        input.value = optionIndex;
        label.append(input, english("span", option));
        group.append(label);
        return input;
      });
      parent.append(group);
      return [{item, group, inputs, index}];
    });
    return () => {
      let score = 0;
      const results = entries.map(({item, group, inputs, index}) => {
        inputs.forEach(input => { input.disabled = true; });
        const correct = inputs[item.answer].checked;
        score += Number(correct);
        inputs[item.answer].parentElement.classList.add("exam-correct");
        const result = make("p", correct ? "正解" : "正解 · " + item.options[item.answer], "exam-result");
        group.append(result, make("p", item.reason || reasons[index] || "", "exam-reason"));
        return {target: index, correct, unanswered: inputs.every(input => !input.checked)};
      });
      const result = status();
      result.textContent = "正解 " + score + " / " + entries.length;
      parent.prepend(result);
      return results;
    };
  }

  function cloze(exercise, parent, targets) {
    const paragraph = english("p", "", "exam-passage");
    const inputs = [];
    exercise.passage.split(/(\{\d+\})/).forEach(part => {
      if (!part.startsWith("{")) {
        paragraph.append(part);
        return;
      }
      const index = Number(part.slice(1, -1));
      const [prefix, answer] = exercise.blanks[index];
      if (targets.length && !targets.includes(index)) {
        paragraph.append(prefix + answer);
        return;
      }
      const label = make("label", prefix, "exam-blank");
      const input = make("input");
      input.type = "text";
      input.maxLength = answer.length;
      input.size = answer.length + 1;
      input.autocomplete = "off";
      input.setAttribute("autocapitalize", "off");
      input.spellcheck = false;
      input.setAttribute("aria-label", "空欄 " + (index + 1) + " · " + prefix + "で始まる語");
      label.append(input);
      paragraph.append(label);
      inputs.push({label, input, prefix, answer, index});
    });
    parent.append(paragraph);
    return () => {
      let total = 0;
      const results = inputs.map(({label, input, prefix, answer, index}) => {
        const correct = input.value.trim().toLowerCase() === answer.toLowerCase();
        total += Number(correct);
        const word = english("strong", prefix + answer, correct ? "cloze-correct" : "cloze-correction");
        word.title = correct ? "正解" : "入力した文字: " + (input.value.trim() || "未回答");
        label.replaceWith(word);
        return {target: index, correct, unanswered: !input.value.trim()};
      });
      const result = status();
      result.textContent = "正解 " + total + " / " + inputs.length;
      parent.prepend(result);
      return results;
    };
  }

  function renderReading(exercise, format = task, targets = []) {
    const content = make("div");
    let finish;
    if (format === "cloze") {
      content.append(make("p", "文脈と品詞を手がかりに、空欄に足りない文字を入力してください。"));
      finish = cloze(exercise, content, targets);
    } else {
      content.append(block(exercise.passage));
      finish = choices(exercise.questions, content, [], targets);
    }
    makeTimed(exercise.seconds, content, expired => {
      const results = finish();
      if (mode === "daily") daily.results(results, expired);
      if (exercise.translation) {
        const translation = make("section", "", "reading-translation");
        translation.lang = "ja";
        translation.append(make("h3", "本文の和訳"),
          ...exercise.translation.split("\n\n").map(paragraph => make("p", paragraph)));
        content.querySelector(".exam-passage").after(translation);
      }
    });
  }

  function renderOrder(exercises) {
    const content = make("div", "", "exam-order");
    content.append(make("p", "語句をタップして、会話に合う語順に並べてください。並べた語句をタップすると戻せます。"));
    const checkers = exercises.map((item, index) => {
      const group = english("fieldset", "", "exam-choice");
      group.append(english("legend", (index + 1) + ". " + item.prompt));
      const selected = [];
      const bank = make("div", "", "exam-words");
      const line = make("div", "", "exam-words exam-order-line");
      function update() {
        line.replaceChildren(english("span", item.before), ...selected.map(part => {
          const word = button(item.parts[part], () => {
            selected.splice(selected.indexOf(part), 1);
            update();
            bank.querySelector('[data-part="' + part + '"]')?.focus();
          });
          word.dataset.part = part;
          return word;
        }), english("span", item.after));
        bank.replaceChildren(...item.parts.flatMap((word, part) => {
          if (selected.includes(part)) return [];
          const choice = button(word, () => {
            selected.push(part);
            update();
            line.querySelector('[data-part="' + part + '"]')?.focus();
          });
          choice.dataset.part = part;
          return [choice];
        }));
      }
      update();
      group.append(line, bank);
      content.append(group);
      return () => {
        const correct = selected.join(",") === item.answer.join(",");
        group.querySelectorAll("button").forEach(node => { node.disabled = true; });
        const sentence = item.before + " " + item.answer.map(part => item.parts[part]).join(" ") +
          (/^[.?!]/.test(item.after) ? "" : " ") + item.after;
        group.append(make("p", correct ? "正解" : "正しい語順", "exam-result"),
          english("p", sentence), make("p", item.reason, "exam-reason"));
        return {target: index, correct, unanswered: selected.length < item.parts.length};
      };
    });
    makeTimed(300, content, expired => {
      const results = checkers.map(check => check());
      const result = status();
      result.textContent = "正解 " + results.filter(answer => answer.correct).length + " / " + results.length;
      content.prepend(result);
      if (mode === "daily") daily.results(results, expired);
    });
  }

  function renderWriting(exercise) {
    const content = make("div");
    content.append(block(exercise.prompt), ...exercise.posts.map(post => block(post)), list(exercise.requirements, true));
    const label = make("label", "回答を書く", "exam-draft");
    const draft = make("textarea");
    draft.lang = "en";
    draft.rows = 9;
    draft.spellcheck = false;
    draft.autocomplete = "off";
    draft.setAttribute("autocapitalize", "off");
    draft.setAttribute("autocorrect", "off");
    const counter = make("p", "", "exam-word-count");
    function count() {
      const words = draft.value.trim().match(/[A-Za-z0-9]+(?:['’\-][A-Za-z0-9]+)*/g) || [];
      counter.textContent = words.length + " words";
    }
    draft.addEventListener("input", count);
    label.append(draft);
    content.append(label, counter);
    count();
    makeTimed(exercise.seconds, content, () => {
      draft.readOnly = true;
      content.append(make("h3", "回答例"), block(exercise.example), make("h3", "自己チェック"),
        selfCheck(exercise.checklist));
      if (mode === "daily") content.append(
        button("練習を終了", () => daily.results([{target: null, correct: true}])),
        button("この課題を復習", () => daily.results([{target: null, correct: false}])));
    }, "時間を測って書き始める");
  }

  function selfCheck(items) {
    const group = make("div", "", "exam-checklist");
    items.forEach(text => {
      const label = make("label");
      const input = make("input");
      input.type = "checkbox";
      label.append(input, make("span", text));
      group.append(label);
    });
    return group;
  }

  function listeningTranscript(item) {
    const script = make("details", "", "practice listening-transcript");
    script.append(make("summary", "全文の英文と日本語訳"));
    const lines = make("div", "", "listening-lines");
    lines.tabIndex = 0;
    item.segments.forEach(segment => {
      const pair = make("div", "", "exam-script");
      pair.append(english("p", segment.en), make("p", segment.ja, "exam-reason"));
      lines.append(pair);
    });
    script.append(lines);
    return script;
  }

  function listeningCaptions(item, sound) {
    const captions = make("div", "", "listening-captions");
    captions.hidden = true;
    const cues = (item.audio.startsWith("audio/exam/") ? audioData.examManifest : audioData.manifest).tracks[item.audio].cues || [];
    const englishLine = english("p", "", "listening-caption");
    const japaneseLine = make("p", "", "listening-caption");
    japaneseLine.lang = "ja";
    const lines = [englishLine, japaneseLine];
    for (const line of lines) {
      line.hidden = true;
      line.tabIndex = 0;
      captions.append(line);
    }
    function update() {
      const cue = cues.findLast(entry => entry[3] <= sound.currentTime) || cues[0];
      const segment = item.segments[cue?.[0] ?? 0];
      const texts = [cue ? segment.en.slice(cue[1], cue[2]) : segment.en, segment.ja];
      lines.forEach((line, index) => {
        if (line.textContent === texts[index]) return;
        line.textContent = texts[index];
        line.scrollTop = 0;
      });
    }
    sound.addEventListener("timeupdate", update);
    update();
    const toggles = ["英文", "日本語訳"].map((label, index) => {
      const toggle = button(label, () => {
        const line = lines[index];
        line.hidden = !line.hidden;
        toggle.setAttribute("aria-pressed", String(!line.hidden));
        captions.hidden = lines.every(entry => entry.hidden);
      });
      toggle.setAttribute("aria-pressed", "false");
      return toggle;
    });
    return {captions, toggles};
  }

  function renderListening(item, reasons, targets = []) {
    const note = status();
    const content = make("div");
    const instruction = make("p", "音声を聞き終えると、設問が表示されます。");
    const time = make("p", "", "exam-clock");
    time.setAttribute("role", "timer");
    const check = choices(item.questions, content, reasons, targets);
    const sound = setupAudio(item.audio);
    let phase = "listen";
    let played = false;

    function updatePlay() {
      let label = "再生";
      let name = "音声を1回だけ再生";
      if (!sound.paused && !sound.ended) label = name = "一時停止";
      else if (phase === "answer") label = name = "解答中";
      else if (phase === "review") {
        label = played && !sound.ended ? "再開" : "もう一度再生";
        name = label === "再開" ? "再生を再開" : "復習でもう一度聞く";
      } else if (played) {
        label = "再開";
        name = "再生を再開";
      }
      control.textContent = label;
      control.setAttribute("aria-label", name);
      control.disabled = phase === "answer";
    }
    const control = button("再生", () => {
      if (!sound.paused && !sound.ended) {
        sound.pause();
        return;
      }
      if (sound.ended) sound.currentTime = 0;
      play(sound, note, updatePlay);
    }, true);
    updatePlay();
    sound.addEventListener("playing", () => {
      played = true;
      updatePlay();
    });
    sound.addEventListener("pause", updatePlay);

    function finish() {
      clearTimer();
      const expired = time.textContent === "時間終了";
      if (!expired) time.textContent = "回答終了";
      submit.hidden = true;
      const results = check();
      if (mode === "daily") daily.results(results, expired);
      phase = "review";
      played = false;
      updatePlay();
      body.append(listeningTranscript(item));
      if (mode !== "daily") body.append(nextOrRetry());
    }
    sound.addEventListener("ended", () => {
      if (sound !== media) return;
      if (phase !== "listen") {
        updatePlay();
        return;
      }
      phase = "answer";
      updatePlay();
      instruction.hidden = true;
      content.hidden = false;
      submit.hidden = false;
      countdown(time, (targets.length || item.questions.length) * 30, finish);
    });
    const submit = button("答え合わせ", finish, true);
    content.hidden = true;
    submit.hidden = true;
    const {captions, toggles} = listeningCaptions(item, sound);
    const transport = make("div", "", "listening-transport");
    transport.append(toggles[0], control, toggles[1]);
    const dockContent = make("div", "", "dock-content");
    dockContent.append(captions, note, transport);
    listeningDock.append(dockContent);
    listeningDock.hidden = false;
    body.append(instruction, time, content, submit);
  }

  function attachRecorder(host, config) {
    activeRecording?.dispose();
    activeRecording = null;
    const target = make("div");
    host.replaceChildren(target);
    void import("./recording.js?v=1").then(module => {
      if (target.isConnected) activeRecording = module.mountRecorder(target, {...config, beforePlayback: stopMedia});
    }).catch(() => {
      if (target.isConnected) target.append(make("p", "録音機能を読み込めませんでした。", "exam-reason"));
    });
  }

  function modelButton(label, path, note, range, accessibleName = label, onPosition = () => {}) {
    let playing = null;
    const control = button(label, () => {
      if (playing && playing === media && !playing.paused) {
        playing.pause();
        return;
      }
      const sound = setupAudio(path);
      playing = sound;
      function setLabel(active) {
        control.textContent = active ? "停止" : label;
        control.setAttribute("aria-label", active ? "お手本の再生を停止" : accessibleName);
        control.setAttribute("aria-pressed", String(active));
        if (!active) onPosition(null);
      }
      sound.addEventListener("pause", () => setLabel(false));
      sound.addEventListener("ended", () => setLabel(false));
      if (range) sound.currentTime = range.start;
      sound.addEventListener("timeupdate", () => {
        if (sound !== media || sound.paused) return;
        if (range && sound.currentTime >= range.end) sound.pause();
        else onPosition(sound.currentTime);
      });
      setLabel(true);
      play(sound, note, () => setLabel(false));
    });
    control.setAttribute("aria-label", accessibleName);
    control.setAttribute("aria-pressed", "false");
    return control;
  }

  function reviewPrompt(item, questionIndex = null) {
    const pronunciation = "発音面は音声から判断できる範囲で、明瞭さ、語強勢、リズムや区切りを見てください。気になった箇所を具体的な語句で示し、改善練習を提案してください。音声を確認できない場合は、発音を推測せずその旨を伝えてください。";
    if (questionIndex !== null) {
      const question = item.segments[questionIndex * 2].en;
      return [
        "TOEFL Speakingの模擬面接です。添付した音声を聞き、日本語でフィードバックしてください。",
        "質問　" + question,
        "内容面は質問に答えているか、結論・理由・例が伝わるかを確認し、改善案を一つ挙げてください。",
        pronunciation,
      ].join("\n\n");
    }
    return [
      "TOEFL SpeakingのListen and Repeat練習です。添付した自分の復唱音声を聞き、日本語でフィードバックしてください。",
      "内容面は下の英文と照合し、録音した文だけについて、抜けた語・置き換え・語順の違いを示してください。録音していない文は評価対象外です。お手本音声が混ざっている場合は私の声だけを評価してください。",
      pronunciation,
      "お手本の英文\n" + item.segments.map((segment, index) => (index + 1) + ". " + segment.en).join("\n"),
    ].join("\n\n");
  }

  function renderRepeat(item) {
    const actions = make("div", "", "exam-actions");
    const note = status();
    const recorderHost = make("div");
    const answer = make("section", "", "repeat-review");
    const cues = audioData.manifest.tracks[item.audio].cues || [];
    const sentences = make("ol", "", "repeat-sentences");
    let activeLine = null;
    function highlightSample(seconds) {
      const cue = seconds === null ? null : cues.find(entry => entry[3] <= seconds && seconds < entry[4]);
      const next = cue ? sentences.children[cue[0]] : null;
      if (next === activeLine) return;
      activeLine?.classList.remove("playing-sample");
      activeLine = next;
      activeLine?.classList.add("playing-sample");
    }
    item.segments.forEach((segment, index) => {
      const row = make("li");
      const script = make("div");
      const timing = cues.filter(cue => cue[0] === index);
      script.append(english("p", segment.en), make("p", segment.ja, "exam-reason"));
      row.append(script);
      if (timing.length) {
        row.append(modelButton("再生", item.audio, note,
          {start: timing[0][3], end: timing.at(-1)[4]}, "第" + (index + 1) + "文のお手本を再生", highlightSample));
      }
      sentences.append(row);
    });
    answer.append(make("h3", "お手本の英文"), sentences, selfCheck([
      "冠詞・前置詞・複数形まで再現できた。", "長い文も、意味のまとまりごとに語順を保てた。",
    ]));
    const backToTest = button("本番形式でもう一度", showTest);
    const playAll = modelButton("お手本を通して再生", item.audio, note, null, undefined, highlightSample);

    function showReview(finished = false) {
      stopMedia();
      activeRecording?.stop();
      note.textContent = finished ? "7文の復唱が終わりました。" : "";
      answer.hidden = false;
      actions.replaceChildren(playAll, backToTest);
    }

    function showTest() {
      stopMedia();
      note.textContent = "";
      answer.hidden = true;
      let sound;
      const start = button("復唱を始める", () => {
        if (!sound) {
          sound = setupAudio(item.audio);
          sound.addEventListener("pause", () => {
            if (!sound.ended && sound === media) {
              start.textContent = "再生を再開";
              start.disabled = false;
            }
          });
          sound.addEventListener("ended", () => {
            if (sound === media) showReview(true);
          });
        }
        start.disabled = true;
        play(sound, note, () => { start.disabled = false; });
      }, true);
      actions.replaceChildren(start, button("英文を見て復習", () => showReview()));
    }

    body.append(make("p", item.context), make("p", "音声が止まったら、聞こえた文を一度そのまま言ってください。"),
      actions, note, recorderHost, answer);
    attachRecorder(recorderHost, {key: item.id, prompt: reviewPrompt(item), maxSeconds: 180});
    showTest();
  }

  function renderInterviewExercise(item) {
    body.append(make("p", item.context));
    const stage = make("div");
    const recorderHost = make("div");
    body.append(stage, recorderHost);

    function questionAt(index) {
      const note = status();
      const clock = make("p", "回答時間 0:45", "exam-clock");
      clock.setAttribute("role", "timer");
      const sound = setupAudio(item.pairs[index].questionAudio);
      const early = button("回答を終える", finish);
      early.hidden = true;
      function finish() {
        clearTimer();
        activeRecording?.stop();
        early.hidden = true;
        clock.textContent = "回答終了";
        const review = make("details", "", "practice");
        review.append(make("summary", "質問と回答例を確認"),
          block(item.segments[index * 2].en), block(item.segments[index * 2 + 1].en));
        const listen = modelButton("回答例を再生", item.pairs[index].answerAudio, note);
        review.append(listen, selfCheck(["最初に結論を伝えた。", "理由を述べ、具体例か条件を一つ添えた。"]));
        stage.append(review, index + 1 < item.pairs.length
          ? button("次の質問", () => questionAt(index + 1), true)
          : button("4問終了 · もう一度", () => void render()));
      }
      const start = button("質問を再生", () => {
        start.disabled = true;
        play(sound, note, () => { start.disabled = false; });
      }, true);
      sound.addEventListener("pause", () => {
        if (!sound.ended && sound === media) {
          start.textContent = "質問の再生を再開";
          start.disabled = false;
        }
      });
      sound.addEventListener("ended", () => {
        if (sound !== media) return;
        start.hidden = true;
        early.hidden = false;
        note.textContent = "回答を始めてください。";
        countdown(clock, item.responseSeconds, finish);
      });
      stage.replaceChildren(make("h3", "質問 " + (index + 1) + " / " + item.pairs.length), start, note, clock, early);
      attachRecorder(recorderHost, {
        key: item.id + "-q" + (index + 1),
        prompt: reviewPrompt(item, index),
        maxSeconds: 90,
      });
    }
    questionAt(0);
  }

  function selectMode(next) {
    if (mode === next) {
      if (mode === "daily") void render();
      closeMobileMenu();
      return;
    }
    audio.pause();
    closeRollingShadowing();
    saveCommute();
    clearInterval(commuteInterval);
    mode = next;
    commute = Object.hasOwn(commutePlans, mode) ? readCommute(mode, settings.studyDay) : null;
    task = types[mode] ? Object.keys(types[mode])[0] : "";
    variant = 0;
    syncUrl();
    tabs.forEach(tab => tab.setAttribute("aria-pressed", String(tab.dataset.study === mode)));
    byId("shadowing-view").hidden = mode !== "shadowing";
    view.hidden = mode === "shadowing";
    byId("study-main").classList.toggle("daily-study", mode === "daily");
    byId("exam-scroll").scrollTop = 0;
    syncStudyNavigation(mode);
    void render();
  }

  tabs.forEach(tab => tab.addEventListener("click", () => selectMode(tab.dataset.study)));
  document.addEventListener("showlegacy", () => {
    if (mode === "daily") selectMode("shadowing");
  });
  document.addEventListener("studydaychange", () => {
    if (mode === "daily") {
      selectMode("shadowing");
      return;
    }
    if (mode === "shadowing" || mode === "writing") return;
    saveCommute();
    if (commute) commute = readCommute(commute.route, settings.studyDay);
    variant = 0;
    syncUrl();
    byId("exam-scroll").scrollTop = 0;
    void render();
  });
  window.addEventListener("pagehide", () => {
    activeRecording?.stop();
    saveCommute();
  });
  document.addEventListener("visibilitychange", () => {
    if (document.hidden) activeRecording?.stop();
    else if (mode === "daily") daily?.refreshDate();
  });
  const initial = initialStudyParams.get("mode");
  if (initialDaily) selectMode("daily");
  else if (Object.hasOwn(commutePlans, initial) || Object.hasOwn(types, initial)) selectMode(initial);
})();
