const databaseName = "toefl-speaking-recordings:" + new URL("./", location.href).pathname;
const storeName = "clips";
let databaseRequest;
const sessionClips = new Map();

function database() {
  if (!databaseRequest) {
    databaseRequest = new Promise((resolve, reject) => {
      const request = indexedDB.open(databaseName, 1);
      request.onupgradeneeded = () => {
        request.result.createObjectStore(storeName, {keyPath: "id"}).createIndex("exercise", "key");
      };
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
      request.onblocked = () => reject(new Error("録音データを開けません"));
    }).catch(error => {
      databaseRequest = null;
      throw error;
    });
  }
  return databaseRequest;
}

async function operation(mode, that) {
  const connection = await database();
  return new Promise((resolve, reject) => {
    const transaction = connection.transaction(storeName, mode);
    const request = that(transaction.objectStore(storeName));
    transaction.oncomplete = () => resolve(request.result);
    transaction.onabort = () => reject(transaction.error);
    transaction.onerror = () => reject(transaction.error);
  });
}

function element(tag, text = "", className = "") {
  const node = document.createElement(tag);
  node.textContent = text;
  if (className) node.className = className;
  return node;
}

function button(label, action) {
  const node = element("button", label);
  node.type = "button";
  node.addEventListener("click", action);
  return node;
}

function durationLabel(ms) {
  const seconds = Math.floor(ms / 1000);
  return Math.floor(seconds / 60) + ":" + String(seconds % 60).padStart(2, "0");
}

function extension(type) {
  if (type.includes("mp4")) return "m4a";
  if (type.includes("ogg")) return "ogg";
  if (type.includes("wav")) return "wav";
  return "webm";
}

function stopTracks(stream) {
  stream?.getTracks().forEach(track => track.stop());
}

export function mountRecorder(host, {key, prompt, maxSeconds, beforePlayback}) {
  const panel = element("details", "", "recording-panel");
  panel.setAttribute("aria-label", "自分の録音");
  const note = element("p", "", "exam-status recording-status");
  note.setAttribute("role", "status");
  const list = element("ul", "", "saved-recordings");
  const review = element("details", "", "practice ai-review");
  const reviewText = element("textarea");
  reviewText.readOnly = true;
  reviewText.rows = 7;
  reviewText.setAttribute("aria-label", "AIレビュー用の依頼文");
  reviewText.value = prompt;
  const copyStatus = element("p", "", "exam-status");
  copyStatus.setAttribute("role", "status");
  const copy = button("依頼文をコピー", async () => {
    try {
      await navigator.clipboard.writeText(prompt);
      copyStatus.textContent = "依頼文をコピーしました。";
    } catch {
      reviewText.focus();
      reviewText.select();
      copyStatus.textContent = "選択した依頼文をコピーしてください。";
    }
  });
  review.append(element("summary", "AIレビュー用の依頼文"),
    element("p", "録音をダウンロードし、音声に対応するAIへファイルと依頼文を添付します。", "exam-reason"),
    reviewText, copy, copyStatus);
  const toggle = button("録音を開始", () => {
    if (active) stop();
    else void start();
  });
  const timer = element("span", "", "recording-clock");
  timer.setAttribute("role", "timer");
  const actions = element("div", "", "exam-actions recording-actions");
  actions.append(toggle, timer);
  panel.append(element("summary", "自分の録音・AIレビュー"), element("p", "このブラウザに保存します。録音中はイヤホンを使うと自分の声を聞き返しやすくなります。", "exam-reason"),
    actions, note, list, review);
  host.replaceChildren(panel);

  let disposed = false;
  let pending = false;
  let active;
  let refresh = 0;
  let urls = [];
  const supported = Boolean(navigator.mediaDevices?.getUserMedia && window.MediaRecorder);
  toggle.disabled = !supported;
  if (!supported) note.textContent = "録音にはHTTPSで開いた公開版と、録音に対応するブラウザが必要です。";

  function pausePlayback() {
    list.querySelectorAll("audio").forEach(audio => audio.pause());
  }

  function clearList() {
    pausePlayback();
    urls.forEach(url => URL.revokeObjectURL(url));
    urls = [];
    list.replaceChildren();
  }

  async function updateList() {
    const sequence = ++refresh;
    let saved = [];
    try {
      saved = await operation("readonly", store => store.index("exercise").getAll(key));
    } catch {
      // Playback and download still work for recordings made in this session.
    }
    if (disposed || sequence !== refresh) return;
    const clips = saved.concat([...sessionClips.values()].filter(clip => clip.key === key));
    clips.sort((a, b) => b.created - a.created);
    clearList();
    for (const clip of clips) {
      const row = element("li");
      const url = URL.createObjectURL(clip.blob);
      urls.push(url);
      const output = element("audio");
      output.controls = true;
      output.preload = "metadata";
      output.setAttribute("aria-label", "自分の録音を再生");
      output.src = url;
      output.addEventListener("play", () => {
        stop();
        beforePlayback();
        list.querySelectorAll("audio").forEach(audio => {
          if (audio !== output) audio.pause();
        });
      });
      const download = element("a", "音声をダウンロード");
      download.href = url;
      download.download = key + "-" + new Date(clip.created).toISOString().replace(/[:.]/g, "-") +
        "." + extension(clip.blob.type);
      const remove = button("削除", async () => {
        if (!window.confirm("この録音を削除しますか？")) return;
        try {
          if (!sessionClips.delete(clip.id)) await operation("readwrite", store => store.delete(clip.id));
          await updateList();
          note.textContent = "録音を削除しました。";
        } catch {
          note.textContent = "録音を削除できませんでした。";
        }
      });
      const rowActions = element("div", "", "recording-links");
      rowActions.append(download, remove);
      const date = new Date(clip.created).toLocaleString("ja-JP");
      row.append(element("p", date + " · " + durationLabel(clip.duration) +
        (clip.temporary ? " · この画面で一時保存" : ""), "exam-reason"), output, rowActions);
      list.append(row);
    }
  }

  function stop() {
    const session = active;
    if (!session || session.stopTime) return;
    session.stopTime = Date.now();
    clearInterval(session.tick);
    clearTimeout(session.limit);
    toggle.disabled = true;
    toggle.textContent = "保存中…";
    if (session.recorder.state !== "inactive") session.recorder.stop();
    stopTracks(session.stream);
  }

  async function save(session) {
    stopTracks(session.stream);
    clearInterval(session.tick);
    clearTimeout(session.limit);
    if (active === session) active = null;
    const data = new Blob(session.chunks, {type: session.mimeType || session.recorder.mimeType});
    if (data.size && !session.error) {
      const clip = {
        id: crypto.randomUUID(), key, created: session.began,
        duration: (session.stopTime || Date.now()) - session.began, blob: data,
      };
      try {
        await operation("readwrite", store => store.put(clip));
        if (!disposed) note.textContent = "録音を保存しました。";
      } catch {
        sessionClips.set(clip.id, {...clip, temporary: true});
        if (!disposed) note.textContent = "ブラウザに保存できませんでした。音声は今のセッション中にダウンロードできます。";
      }
      if (!disposed) await updateList();
    } else if (!disposed) {
      note.textContent = session.error ? "マイクとの接続が切れ、録音を保存できませんでした。" :
        "音声が記録されませんでした。もう一度お試しください。";
    }
    if (disposed) return;
    toggle.textContent = "録音を開始";
    toggle.classList.remove("recording-active");
    toggle.disabled = false;
    timer.textContent = "";
  }

  async function start() {
    if (disposed || pending || !supported) return;
    let stream;
    pending = true;
    toggle.disabled = true;
    note.textContent = "マイクの許可を待っています…";
    try {
      stream = await navigator.mediaDevices.getUserMedia({audio: {echoCancellation: true}, video: false});
      if (disposed || !pending || document.hidden) {
        stopTracks(stream);
        if (!disposed) {
          note.textContent = "画面に戻ってから録音を開始してください。";
          toggle.disabled = false;
        }
        return;
      }
      const format = ["audio/webm;codecs=opus", "audio/mp4", "audio/ogg;codecs=opus"]
        .find(type => MediaRecorder.isTypeSupported(type));
      const recorder = new MediaRecorder(stream, format ? {mimeType: format} : {});
      const session = {stream, recorder, chunks: [], began: Date.now()};
      recorder.addEventListener("dataavailable", event => {
        if (event.data.size) {
          session.chunks.push(event.data);
          session.mimeType ||= event.data.type;
        }
      });
      recorder.addEventListener("error", () => {
        session.error = true;
        stop();
      });
      recorder.addEventListener("stop", () => void save(session), {once: true});
      recorder.start();
      active = session;
      pausePlayback();
      toggle.textContent = "停止して保存";
      toggle.classList.add("recording-active");
      toggle.disabled = false;
      note.textContent = "録音中";
      const update = () => { timer.textContent = durationLabel(Date.now() - session.began); };
      session.tick = setInterval(update, 250);
      session.limit = setTimeout(stop, maxSeconds * 1000);
      update();
    } catch (error) {
      stopTracks(stream);
      if (!disposed) {
        note.textContent = error.name === "NotAllowedError"
          ? "マイクが許可されていません。使う場合はChromeのサイト設定で許可してください。"
          : "マイクを使えませんでした。入力機器やブラウザの設定を確認してください。";
        toggle.disabled = false;
      }
    } finally {
      pending = false;
    }
  }

  function dispose() {
    disposed = true;
    pending = false;
    stop();
    clearList();
  }

  panel.addEventListener("toggle", () => {
    if (!panel.open) stop();
  });
  void updateList();
  return {stop, dispose, pausePlayback};
}
