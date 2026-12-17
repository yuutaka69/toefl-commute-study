
import {
  baseline, goals, loadState, localDate, mistakeTypes, parseState, scoreFields, storageKey, summarize, validScore,
} from "./rolling.mjs";

function withStorageLock(save) {
  return navigator.locks ? navigator.locks.request(storageKey, save) : Promise.resolve().then(save);
}

export function updateState(change) {
  return withStorageLock(() => {
    const previous = loadState();
    const next = change(previous);
    if (next !== previous) localStorage.setItem(storageKey, JSON.stringify(next));
    return next;
  });
}

const labels = {...Object.fromEntries(scoreFields.map(key => [key, key])), overall: "総合"};

function node(tag, value) {
  const element = document.createElement(tag);
  if (value !== undefined) element.textContent = String(value);
  return element;
}

function action(label, run) {
  const button = node("button", label);
  button.type = "button";
  button.addEventListener("click", run);
  return button;
}

function table(headers, rows) {
  const result = node("table");
  const head = result.createTHead().insertRow();
  for (const title of headers) {
    const header = node("th", title);
    header.scope = "col";
    head.append(header);
  }
  const body = result.createTBody();
  for (const row of rows) {
    const line = body.insertRow();
    for (const value of row) line.insertCell().textContent = value;
  }
  const wrap = node("div");
  wrap.className = "progress-table";
  wrap.append(result);
  return wrap;
}

function exportProgress() {
  const snapshot = {...loadState(), exportedOn: localDate()};
  const link = node("a");
  link.href = URL.createObjectURL(new Blob([JSON.stringify(snapshot, null, 2)], {type: "application/json"}));
  link.download = "toefl-progress-" + snapshot.exportedOn + ".json";
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 1000);
}

export function renderProgress(host, state, onImport) {
  const today = localDate();
  const {streak, seconds} = summarize(state, today);
  const overview = node("p", "連続 " + streak + "日 · 復習待ち " + state.queue.length + "件");
  const detail = node("p", Object.entries(seconds)
    .map(([section, time]) => section + " " + Math.floor(time / 60) + "分" + time % 60 + "秒").join(" ／ "));
  const categories = mistakeTypes.map(type =>
    type + " " + state.logs.reduce((total, log) => total + log.errors.filter(error => error.type === type).length, 0));
  const scoreTable = table(["日付", ...scoreFields.map(key => labels[key])], [
    ...[...state.scores].sort((a, b) => a.date.localeCompare(b.date))
      .map(score => [score.date, ...scoreFields.map(key => score[key].toFixed(1))]),
    ["目標", ...scoreFields.map(key => goals[key].toFixed(1))],
  ]);

  const status = node("p");
  status.setAttribute("role", "status");
  const finish = async (change, message) => {
    try {
      const next = await updateState(change);
      renderProgress(host, next, onImport).textContent = message;
    } catch (error) {
      status.textContent = error.message || "学習データを保存できませんでした。";
    }
  };

  const weightForm = node("form");
  weightForm.className = "rolling-form";
  for (const name of ["Reading", "Speaking"]) {
    const label = node("label", name + " ");
    const input = node("input");
    Object.assign(input, {type: "number", min: 1, max: 5, step: 0.5, name, value: state.weights[name], required: true});
    label.append(input);
    weightForm.append(label);
  }
  weightForm.append(node("button", "重みを保存"));
  weightForm.addEventListener("submit", event => {
    event.preventDefault();
    const values = new FormData(weightForm);
    void finish(previous => ({...previous, weights: {Reading: Number(values.get("Reading")),
      Speaking: Number(values.get("Speaking"))}}), "次の日替わりから反映します。");
  });

  const scoreForm = node("form");
  scoreForm.className = "rolling-form";
  for (const key of ["date", ...scoreFields]) {
    const label = node("label", (labels[key] || "受験日") + " ");
    const input = node("input");
    Object.assign(input, key === "date" ? {type: "date", value: today, max: today} :
      {type: "number", min: 1, max: 6, step: 0.5});
    Object.assign(input, {name: key, required: true});
    label.append(input);
    scoreForm.append(label);
  }
  scoreForm.append(node("button", "スコアを記録"));
  scoreForm.addEventListener("submit", event => {
    event.preventDefault();
    const values = new FormData(scoreForm);
    const score = {date: values.get("date")};
    for (const key of scoreFields) score[key] = Number(values.get(key));
    if (!validScore(score)) return;
    if (score.date === baseline.date) {
      status.textContent = "初回の本番スコアは記録済みです。";
      return;
    }
    void finish(previous => ({...previous, scores: [...previous.scores.filter(entry => entry.date !== score.date), score]}),
      "スコアを記録しました。");
  });

  const choose = node("input");
  choose.type = "file";
  choose.accept = ".json,application/json";
  choose.hidden = true;
  const transfer = node("div");
  transfer.className = "exam-actions";
  transfer.append(action("JSONエクスポート", () => {
    try {
      exportProgress();
      status.textContent = "JSONを書き出しました。";
    } catch (error) {
      status.textContent = error.message;
    }
  }), action("JSONインポート", () => choose.click()), choose);
  choose.addEventListener("change", async () => {
    try {
      const file = choose.files[0];
      if (!file) return;
      const next = parseState(JSON.parse(await file.text()));
      if (confirm("この端末の日替わり学習データを、選んだJSONの内容で置き換えますか？")) {
        await withStorageLock(() => localStorage.setItem(storageKey, JSON.stringify(next)));
        onImport("学習データを取り込みました。");
      }
    } catch {
      status.textContent = "学習データのJSONを読み込めませんでした。";
    } finally {
      choose.value = "";
    }
  });

  const logs = state.logs.slice().reverse().slice(0, 20).map(log => [log.date, log.section,
    Math.floor(log.seconds / 60) + "分" + log.seconds % 60 + "秒",
    log.total ? Math.round(log.correct / log.total * 100) + "% (" + log.correct + "/" + log.total + ")" : "—",
    log.errors.map(error => (error.target === null ? "" : (error.target + 1) + ". ") + error.type).join("、") || "—"]);
  const feedback = node("div");
  feedback.append(status);
  host.replaceChildren(overview, detail, node("p", categories.join(" ／ ")), node("h2", "学習ログ（最新20件）"),
    logs.length ? table(["日付", "セクション", "時間", "正答率", "間違いの分類"], logs) : node("p", "学習記録はまだありません。"),
    node("h2", "スコア推移"), scoreTable, scoreForm, node("h2", "日替わりの出題の重み（1〜5）"), weightForm,
    node("h2", "学習データの移行"), transfer, feedback);
  return status;
}
