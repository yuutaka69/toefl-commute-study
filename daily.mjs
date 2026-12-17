
import {
  buildPlan, initialState, loadState, localDate, mistakeTypes, recordResult, selectPayload,
} from "./rolling.mjs";
import {renderProgress, updateState} from "./progress.mjs";

const defaults = {Reading: "読み違い", Listening: "聞き取り", Writing: "表現", Speaking: "表現", Shadowing: "聞き取り"};

export function createDaily({dashboard, toolbar, fetchJSON, showDashboard, showExercise}) {
  const documents = new Map();
  let pool;
  let course = 3;
  let activity = null;
  let lastDate;
  let importedMessage = "";

  function element(tag, text) {
    const result = document.createElement(tag);
    if (text !== undefined) result.textContent = text;
    return result;
  }

  function button(text, handle) {
    const result = element("button", text);
    result.type = "button";
    result.addEventListener("click", handle);
    return result;
  }

  function status() {
    const message = element("p", "");
    message.setAttribute("role", "status");
    return message;
  }

  function request(path) {
    if (!documents.has(path)) {
      documents.set(path, fetchJSON(path).catch(error => {
        documents.delete(path);
        throw error;
      }));
    }
    return documents.get(path);
  }

  function endActivity() {
    activity?.stop?.();
    activity = null;
    toolbar.hidden = true;
    toolbar.replaceChildren();
  }

  function startClock(entry) {
    let then = document.hidden ? null : performance.now();
    let elapsed = 0;
    const tick = () => {
      const now = performance.now();
      if (then !== null) elapsed += now - then;
      then = document.hidden ? null : now;
    };
    document.addEventListener("visibilitychange", tick);
    entry.stop = () => {
      document.removeEventListener("visibilitychange", tick);
      tick();
      then = null;
      return Math.floor(elapsed / 1000);
    };
  }

  async function render(isCurrent) {
    endActivity();
    const date = localDate();
    const note = status();
    note.textContent = "日替わり教材を読み込み中…";
    dashboard.replaceChildren(note);
    const openAfterImport = message => {
      importedMessage = message;
      showDashboard();
    };
    try {
      pool = lastDate === date && pool ? pool : await fetchJSON("data/pool.json");
      if (!isCurrent()) return;
      lastDate = date;
      if (pool.version !== 1 || !Array.isArray(pool.items) || !pool.items.length) throw new Error("Invalid pool");
      const index = new Map(pool.items.map(item => [item.id, item]));
      const state = await updateState(previous => previous.plans[date] ? previous :
        {...previous, plans: {...previous.plans, [date]: buildPlan(pool, previous, date)}});
      if (!isCurrent()) return;

      const courseControls = element("div");
      courseControls.className = "exam-actions";
      const slots = element("ol");
      const planNote = element("p");
      const steps = state.plans[date];
      const courses = [3, 9].map(count => button(count * 5 + "分", () => {
        course = count;
        if (localDate() !== date) showDashboard();
        else renderCourse();
      }));
      courseControls.append(...courses);
      function renderCourse() {
        courses.forEach((control, index) => control.setAttribute("aria-pressed", String(course === [3, 9][index])));
        const available = steps.slice(0, course);
        planNote.textContent = "1教材約5分 · 新規 " + available.filter(step => !step.targets.length).length +
          "件 / 復習 " + available.filter(step => step.targets.length).length + "件";
        slots.replaceChildren(...available.map(step => {
          const line = element("li");
          const record = index.get(step.id);
          const done = state.logs.some(log => log.date === date && log.id === step.id && log.section === step.section);
          const label = step.section + " · " + (record?.title || step.id) + (record ? " · " + record.level : "") +
            (step.targets.length ? " · 復習" : "") + (done ? " · 学習済み" : "");
          const control = button(label, () => {
            if (localDate() !== date) {
              showDashboard();
              return;
            }
            void open(step, record);
          });
          control.disabled = !record;
          line.append(control);
          if (!record) line.append(element("span", " 配信終了"));
          return line;
        }));
      }
      renderCourse();
      const progress = element("details");
      const progressBody = element("div");
      progress.append(element("summary", "学習記録・設定"), progressBody);
      progress.addEventListener("toggle", () => {
        if (!progress.open) return;
        try {
          renderProgress(progressBody, loadState(), openAfterImport);
        } catch {
          showDashboard();
        }
      });
      const missing = state.queue.filter(entry => !index.has(entry.id)).length;
      dashboard.replaceChildren(element("p", date), courseControls, planNote, slots, progress);
      if (importedMessage) {
        note.textContent = importedMessage;
        importedMessage = "";
        dashboard.prepend(note);
        progress.open = true;
      }
      if (missing) dashboard.prepend(element("p", "配信が終了した復習教材が " + missing + " 件あります。"));
    } catch {
      if (isCurrent()) {
        note.textContent = "日替わり教材または学習データを読み込めません。接続とブラウザの保存設定を確認してください。";
        dashboard.append(button("再読み込み", showDashboard));
        const recovery = element("details");
        const progressBody = element("div");
        recovery.append(element("summary", "学習データを復元"), progressBody);
        recovery.addEventListener("toggle", () => {
          if (recovery.open) renderProgress(progressBody, initialState(), openAfterImport);
        });
        dashboard.append(recovery);
      }
    }
  }

  async function open(step, record) {
    endActivity();
    const entry = {step, record};
    activity = entry;
    const message = status();
    message.textContent = "教材を読み込み中…";
    toolbar.append(button("今日のコースに戻る", showDashboard), message);
    toolbar.hidden = false;
    try {
      const [document, media] = await Promise.all([
        request(record.source.path), record.manifest && request(record.manifest),
      ]);
      if (activity !== entry) return;
      const item = selectPayload(document, record);
      if (!item || (item.id && item.id !== record.id) || (record.manifest && !media?.tracks)) throw new Error("Missing item");
      const reasonList = record.kind === "audio" && record.legacy && record.sections.includes("Listening")
        ? await request("data/exam.json") : null;
      if (activity !== entry) return;
      const reasons = reasonList?.listening[record.category]?.find(([id]) => id === record.id)?.[2] || [];
      const normalized = {...item, id: record.id, level: record.level};
      showExercise(entry, normalized, media, reasons);
      startClock(entry);
      message.textContent = step.section + " · " + (step.targets.length ? "復習" : "新規");
      if (step.section === "Writing" && record.questionCount === 0) return;
      if (step.section === "Speaking" || step.section === "Shadowing") {
        toolbar.append(button("練習を終了", () => results([{target: null, correct: true}])),
          button("できなかった箇所を復習", () => results([{target: null, correct: false}])));
      }
    } catch {
      if (activity === entry) message.textContent = "教材を開けません。今日のコースに戻って再試行してください。";
    }
  }

  function results(answers, expired = false) {
    const entry = activity;
    if (!entry?.stop || entry.result) return;
    entry.result = true;
    const seconds = entry.stop();
    const note = status();
    const fields = element("div");
    fields.className = "rolling-form";
    const errors = answers.filter(answer => !answer.correct).map(answer => {
      const label = element("label", answer.target === null ? "間違いの分類 " : "設問 " + (answer.target + 1) + " ");
      const select = element("select");
      select.setAttribute("aria-label", answer.target === null ? "間違いの分類" : label.textContent.trim() + "の分類");
      select.replaceChildren(...mistakeTypes.map(type => new Option(type, type)));
      select.value = expired && answer.unanswered ? "時間切れ" : defaults[entry.step.section];
      label.append(select);
      fields.append(label);
      return {answer, select};
    });
    const save = button("学習結果を保存", async () => {
      save.disabled = true;
      try {
        const date = localDate();
        const types = Object.fromEntries(errors.map(({answer, select}) => [String(answer.target), select.value]));
        await updateState(previous => recordResult(previous, {step: entry.step, date, seconds, answers, types}));
        if (activity !== entry) return;
        for (const {select} of errors) select.disabled = true;
        note.textContent = "学習結果を保存しました。";
        toolbar.append(button("次の教材を選ぶ", showDashboard));
      } catch {
        if (activity !== entry) return;
        save.disabled = false;
        note.textContent = "学習結果を保存できませんでした。";
      }
    });
    toolbar.replaceChildren(button("今日のコースに戻る", showDashboard), fields, save, note);
  }

  function refreshDate() {
    if (!activity && lastDate && localDate() !== lastDate) showDashboard();
  }

  return {render, endActivity, results, refreshDate};
}
