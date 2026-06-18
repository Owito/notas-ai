// Lógica de la UI. Corre en el navegador (renderer de Electron) y habla con el
// proceso main exclusivamente a través de window.notas (definido en preload).
import { MeetingRecorder } from "./recorder";

interface ChatTurn { role: "user" | "assistant"; content: string; }
interface Session {
  id: string;
  title: string;
  kind: "clase" | "reunion" | "otro";
  createdAt: string;
  transcript: string;
  summaryMarkdown: string;
  chat: ChatTurn[];
}

interface EngineStatus {
  available: boolean;
  model: string;
  host: string;
  hasModel: boolean;
  models: string[];
  message?: string;
}
interface WhisperStatus {
  available: boolean;
  bin: string | null;
  model: string | null;
  message?: string;
}
interface NotasApi {
  status(): Promise<{ ok: boolean; engine: EngineStatus; whisper: WhisperStatus; dataPath: string }>;
  importFile(): Promise<any>;
  summarize(t: string): Promise<{ ok: boolean; summaryMarkdown?: string; error?: string }>;
  ask(p: { transcript: string; summary: string; history: ChatTurn[]; question: string }):
    Promise<{ ok: boolean; answer?: string; error?: string }>;
  saveSession(s: Session): Promise<{ ok: boolean; error?: string }>;
  listSessions(): Promise<{ ok: boolean; sessions?: Session[]; error?: string }>;
  getSession(id: string): Promise<{ ok: boolean; session?: Session | null }>;
  saveRecording(wav: ArrayBuffer, id: string): Promise<{ ok: boolean; path?: string; error?: string }>;
  transcribeRecording(wavPath: string): Promise<{ ok: boolean; text?: string; error?: string }>;
  onTranscribeProgress(cb: (line: string) => void): () => void;
}
declare global { interface Window { notas: NotasApi; } }

const $ = <T extends HTMLElement = HTMLElement>(sel: string) =>
  document.querySelector(sel) as T;

// ---- Estado ----
let current: Session = blankSession();

function blankSession(): Session {
  return {
    id: crypto.randomUUID(),
    title: "",
    kind: "clase",
    createdAt: new Date().toISOString(),
    transcript: "",
    summaryMarkdown: "",
    chat: [],
  };
}

// ---- Mini-render de Markdown (suficiente para los apuntes) ----
function escapeHtml(s: string): string {
  return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}
function inline(s: string): string {
  return escapeHtml(s)
    .replace(/\*\*(.+?)\*\*/g, "<strong>$1</strong>")
    .replace(/`(.+?)`/g, "<code>$1</code>");
}
function renderMarkdown(md: string): string {
  const lines = md.split(/\r?\n/);
  let html = "";
  let inList = false;
  const closeList = () => { if (inList) { html += "</ul>"; inList = false; } };

  for (const raw of lines) {
    const line = raw.trimEnd();
    if (!line.trim()) { closeList(); continue; }
    const h2 = line.match(/^##\s+(.*)/);
    if (h2) { closeList(); html += `<h2>${inline(h2[1])}</h2>`; continue; }
    const task = line.match(/^[-*]\s+\[( |x|X)\]\s+(.*)/);
    if (task) {
      if (!inList) { html += "<ul>"; inList = true; }
      const checked = task[1].toLowerCase() === "x" ? "☑" : "☐";
      html += `<li class="task">${checked} ${inline(task[2])}</li>`;
      continue;
    }
    const li = line.match(/^[-*]\s+(.*)/);
    if (li) {
      if (!inList) { html += "<ul>"; inList = true; }
      html += `<li>${inline(li[1])}</li>`;
      continue;
    }
    closeList();
    html += `<p>${inline(line)}</p>`;
  }
  closeList();
  return html;
}

// ---- Toast ----
let toastTimer: number | undefined;
function toast(msg: string, kind: "ok" | "error" = "ok") {
  const el = $("#toast");
  el.textContent = msg;
  el.className = `toast ${kind}`;
  if (toastTimer) clearTimeout(toastTimer);
  toastTimer = window.setTimeout(() => el.classList.add("hidden"), 4000);
}

// ---- Tabs ----
function switchTab(name: string) {
  document.querySelectorAll(".tab").forEach((t) =>
    t.classList.toggle("active", (t as HTMLElement).dataset.tab === name));
  document.querySelectorAll(".tab-panel").forEach((p) =>
    p.classList.toggle("active", (p as HTMLElement).dataset.panel === name));
}

// ---- Pintar estado actual ----
function paint() {
  ($("#titleInput") as HTMLInputElement).value = current.title;
  ($("#kindSelect") as HTMLSelectElement).value = current.kind;
  ($("#transcriptArea") as HTMLTextAreaElement).value = current.transcript;
  updateCharCount();

  const sv = $("#summaryView");
  sv.innerHTML = current.summaryMarkdown
    ? renderMarkdown(current.summaryMarkdown)
    : `<p class="muted">Aún no hay apuntes. Ve a “Entrada”, pega/importa el contenido y pulsa “Generar apuntes”.</p>`;

  const log = $("#chatLog");
  log.innerHTML = "";
  if (current.chat.length === 0) {
    log.innerHTML = `<p class="muted">Genera primero los apuntes y luego pregunta lo que quieras sobre esta sesión.</p>`;
  }
  for (const turn of current.chat) addBubble(turn.role, turn.content, false);
}

function updateCharCount() {
  const n = ($("#transcriptArea") as HTMLTextAreaElement).value.length;
  $("#charCount").textContent = n ? `${n.toLocaleString("es")} caracteres` : "";
}

function addBubble(role: "user" | "assistant", content: string, scroll = true) {
  const log = $("#chatLog");
  const placeholder = log.querySelector(".muted");
  if (placeholder) placeholder.remove();
  const b = document.createElement("div");
  b.className = `bubble ${role}`;
  b.textContent = content;
  log.appendChild(b);
  if (scroll) log.scrollTop = log.scrollHeight;
  return b;
}

// ---- Lista de sesiones ----
async function refreshSessions() {
  const res = await window.notas.listSessions();
  const list = $("#sessionList");
  list.innerHTML = "";
  if (!res.ok || !res.sessions || res.sessions.length === 0) {
    list.innerHTML = `<p class="muted" style="font-size:12px">Sin sesiones guardadas todavía.</p>`;
    return;
  }
  for (const s of res.sessions) {
    const item = document.createElement("div");
    item.className = "session-item" + (s.id === current.id ? " active" : "");
    const date = new Date(s.createdAt).toLocaleString("es");
    item.innerHTML =
      `<div class="s-title">${escapeHtml(s.title || "(sin título)")}</div>` +
      `<div class="s-meta">${s.kind} · ${escapeHtml(date)}</div>`;
    item.onclick = async () => {
      const r = await window.notas.getSession(s.id);
      if (r.ok && r.session) { current = r.session; paint(); refreshSessions(); switchTab("summary"); }
    };
    list.appendChild(item);
  }
}

function syncFromInputs() {
  current.title = ($("#titleInput") as HTMLInputElement).value.trim();
  current.kind = ($("#kindSelect") as HTMLSelectElement).value as Session["kind"];
  current.transcript = ($("#transcriptArea") as HTMLTextAreaElement).value;
}

async function autoSave() {
  syncFromInputs();
  if (!current.transcript && !current.summaryMarkdown) return;
  if (!current.title) current.title = "(sin título)";
  await window.notas.saveSession(current);
  refreshSessions();
}

// ---- Acciones ----
async function doImport() {
  const res = await window.notas.importFile();
  if (!res.ok) { toast(res.error || "Error importando", "error"); return; }
  if (res.canceled) return;
  ($("#transcriptArea") as HTMLTextAreaElement).value = res.text;
  if (!($("#titleInput") as HTMLInputElement).value && res.source) {
    ($("#titleInput") as HTMLInputElement).value = res.source.replace(/\.[^.]+$/, "");
  }
  updateCharCount();
  toast(`Importado: ${res.source} (${res.format})`, "ok");
}

async function doSummarize() {
  syncFromInputs();
  if (!current.transcript.trim()) { toast("Pega o importa contenido primero.", "error"); return; }
  const btn = $("#summarizeBtn") as HTMLButtonElement;
  btn.disabled = true; btn.textContent = "✨ Generando...";
  try {
    const res = await window.notas.summarize(current.transcript);
    if (!res.ok || !res.summaryMarkdown) { toast(res.error || "Error generando apuntes", "error"); return; }
    current.summaryMarkdown = res.summaryMarkdown;
    paint();
    switchTab("summary");
    await autoSave();
    toast("Apuntes generados y guardados.", "ok");
  } finally {
    btn.disabled = false; btn.textContent = "✨ Generar apuntes";
  }
}

async function doAsk() {
  syncFromInputs();
  const input = $("#questionInput") as HTMLInputElement;
  const q = input.value.trim();
  if (!q) return;
  if (!current.transcript.trim()) { toast("No hay contenido de sesión para preguntar.", "error"); return; }
  input.value = "";
  addBubble("user", q);
  current.chat.push({ role: "user", content: q });

  const thinking = addBubble("assistant", "Pensando...");
  const btn = $("#askBtn") as HTMLButtonElement;
  btn.disabled = true;
  try {
    const res = await window.notas.ask({
      transcript: current.transcript,
      summary: current.summaryMarkdown,
      history: current.chat.slice(0, -1),
      question: q,
    });
    if (!res.ok || !res.answer) {
      thinking.textContent = `⚠️ ${res.error || "Error"}`;
      thinking.classList.add("error");
      current.chat.pop();
      return;
    }
    thinking.textContent = res.answer;
    current.chat.push({ role: "assistant", content: res.answer });
    await autoSave();
  } finally {
    btn.disabled = false;
  }
}

// ---- Grabación de reuniones ----
let recorder: MeetingRecorder | null = null;
let recTimer: number | undefined;
let whisperReady = false;

function fmtTime(total: number): string {
  const s = Math.floor(total);
  const mm = String(Math.floor(s / 60)).padStart(2, "0");
  const ss = String(s % 60).padStart(2, "0");
  return `${mm}:${ss}`;
}

async function startRecording() {
  if (recorder) return;
  if (!whisperReady) {
    toast("Falta instalar whisper.cpp para transcribir (ver aviso lateral).", "error");
    return;
  }
  $("#recHint").classList.remove("hidden");
  const rec = new MeetingRecorder();
  try {
    const sources = await rec.start();
    recorder = rec;
    const parts: string[] = [];
    if (sources.system) parts.push("audio del sistema");
    if (sources.mic) parts.push("micrófono");
    $("#recSources").textContent = `Capturando: ${parts.join(" + ")}`;
    if (!sources.system) {
      toast("Sin audio del sistema: solo se grabará tu micrófono.", "error");
    }
  } catch (e) {
    $("#recHint").classList.add("hidden");
    toast(e instanceof Error ? e.message : "No se pudo iniciar la grabación.", "error");
    return;
  }

  ($("#recordBtn") as HTMLButtonElement).classList.add("hidden");
  ($("#stopBtn") as HTMLButtonElement).classList.remove("hidden");
  $("#recPanel").classList.remove("hidden");
  ($("#importBtn") as HTMLButtonElement).disabled = true;

  recTimer = window.setInterval(() => {
    if (!recorder) return;
    $("#recTime").textContent = fmtTime(recorder.elapsedSeconds());
    ($("#recLevel") as HTMLElement).style.width =
      `${Math.min(100, Math.round(recorder.currentLevel() * 140))}%`;
  }, 100);
}

async function stopRecording() {
  if (!recorder) return;
  const rec = recorder;
  recorder = null;
  if (recTimer) { clearInterval(recTimer); recTimer = undefined; }

  const stopBtn = $("#stopBtn") as HTMLButtonElement;
  stopBtn.disabled = true; stopBtn.textContent = "⏳ Procesando...";
  $("#recHint").classList.add("hidden");

  try {
    const wav = await rec.stop();
    if (wav.byteLength <= 44) { toast("No se capturó audio.", "error"); return; }

    const id = crypto.randomUUID();
    const saved = await window.notas.saveRecording(wav, id);
    if (!saved.ok || !saved.path) { toast(saved.error || "Error guardando el audio.", "error"); return; }

    $("#recSources").textContent = "Transcribiendo con whisper.cpp...";
    const off = window.notas.onTranscribeProgress((line) => {
      const m = line.match(/(\d{1,3})%/);
      if (m) $("#recTime").textContent = `${m[1]}%`;
    });

    const res = await window.notas.transcribeRecording(saved.path);
    off();
    if (!res.ok || res.text === undefined) { toast(res.error || "Error transcribiendo.", "error"); return; }

    const area = $("#transcriptArea") as HTMLTextAreaElement;
    const prev = area.value.trim();
    area.value = prev ? `${prev}\n\n${res.text}` : res.text;
    updateCharCount();
    if (!($("#titleInput") as HTMLInputElement).value) {
      ($("#titleInput") as HTMLInputElement).value =
        `Reunión ${new Date().toLocaleString("es")}`;
    }
    toast(res.text.trim() ? "Reunión transcrita. Ya puedes generar apuntes." : "Transcripción vacía (¿hubo audio?).",
      res.text.trim() ? "ok" : "error");
  } catch (e) {
    toast(e instanceof Error ? e.message : "Error procesando la grabación.", "error");
  } finally {
    $("#recPanel").classList.add("hidden");
    $("#recSources").textContent = "";
    $("#recTime").textContent = "00:00";
    stopBtn.classList.add("hidden");
    stopBtn.disabled = false; stopBtn.textContent = "⏹ Detener y transcribir";
    ($("#recordBtn") as HTMLButtonElement).classList.remove("hidden");
    ($("#importBtn") as HTMLButtonElement).disabled = false;
  }
}

function showWhisperStatus(w: WhisperStatus) {
  whisperReady = w.available;
  const el = $("#whisperWarning");
  const btn = $("#recordBtn") as HTMLButtonElement;
  if (w.available) {
    el.classList.add("hidden");
    btn.disabled = false;
    btn.title = "";
    return;
  }
  btn.disabled = true;
  btn.title = w.message || "whisper.cpp no está instalado";
  el.innerHTML =
    `🎙️ <b>Grabación no disponible</b>: falta whisper.cpp. ` +
    `Ejecuta en PowerShell <code>scripts/setup-whisper.ps1</code> para instalarlo.`;
  el.classList.remove("hidden");
}

function showEngineStatus(engine: EngineStatus) {
  const el = $("#engineWarning");
  if (!engine.available) {
    el.innerHTML =
      `⚠️ <b>Ollama no está corriendo</b> en <code>${escapeHtml(engine.host)}</code>. ` +
      `Instálalo desde ollama.com y déjalo abierto, o ejecuta <code>ollama serve</code>.`;
    el.classList.remove("hidden");
    return;
  }
  if (!engine.hasModel) {
    el.innerHTML =
      `⚠️ Falta descargar el modelo <code>${escapeHtml(engine.model)}</code>. ` +
      `En una terminal ejecuta: <code>ollama pull ${escapeHtml(engine.model)}</code>`;
    el.classList.remove("hidden");
    return;
  }
  el.classList.add("hidden");
}

function newSession() {
  current = blankSession();
  paint();
  refreshSessions();
  switchTab("input");
  ($("#titleInput") as HTMLInputElement).focus();
}

// ---- Init ----
async function init() {
  document.querySelectorAll(".tab").forEach((t) =>
    t.addEventListener("click", () => switchTab((t as HTMLElement).dataset.tab!)));

  $("#newBtn").addEventListener("click", newSession);
  $("#recordBtn").addEventListener("click", startRecording);
  $("#stopBtn").addEventListener("click", stopRecording);
  $("#importBtn").addEventListener("click", doImport);
  $("#summarizeBtn").addEventListener("click", doSummarize);
  $("#askBtn").addEventListener("click", doAsk);
  $("#questionInput").addEventListener("keydown", (e) => {
    if ((e as KeyboardEvent).key === "Enter") doAsk();
  });
  $("#transcriptArea").addEventListener("input", updateCharCount);
  $("#titleInput").addEventListener("blur", autoSave);

  const status = await window.notas.status();
  if (status.ok) {
    showEngineStatus(status.engine);
    showWhisperStatus(status.whisper);
  }

  paint();
  await refreshSessions();
}

init();
