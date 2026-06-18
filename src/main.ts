// Proceso principal de Electron. Crea la ventana y expone, vía IPC, las
// operaciones sensibles (API de Claude, lectura de archivos, almacenamiento).
import { config } from "dotenv";
import path from "node:path";
config({ path: path.join(__dirname, "..", ".env") });

import {
  app,
  BrowserWindow,
  ipcMain,
  dialog,
  session as electronSession,
  desktopCapturer,
} from "electron";
import { mkdir, writeFile, unlink } from "node:fs/promises";
import { parseFile } from "./transcripts";
import { summarize, ask, status as engineStatus, EngineError } from "./engine";
import {
  transcribe,
  status as whisperStatus,
  WhisperError,
} from "./whisper";
import {
  saveSession,
  listSessions,
  getSession,
  dataPath,
  type Session,
} from "./storage";

function createWindow(): void {
  const win = new BrowserWindow({
    width: 1200,
    height: 820,
    title: "Notas AI",
    webPreferences: {
      preload: path.join(__dirname, "preload.js"),
      contextIsolation: true,
      nodeIntegration: false,
    },
  });
  win.removeMenu();
  win.loadFile(path.join(__dirname, "..", "public", "index.html"));
}

app.whenReady().then(() => {
  // Permite que el renderer use el micrófono y la captura de pantalla/audio.
  electronSession.defaultSession.setPermissionRequestHandler(
    (_wc, permission, callback) => {
      callback(permission === "media" || permission === "display-capture");
    }
  );

  // Captura de audio del sistema (loopback) para grabar reuniones de Teams.
  // En Windows el loopback llega junto a una fuente de pantalla; el renderer
  // descarta el vídeo y se queda sólo con el audio.
  electronSession.defaultSession.setDisplayMediaRequestHandler(
    (_request, callback) => {
      desktopCapturer
        .getSources({ types: ["screen"] })
        .then((sources) => {
          callback({ video: sources[0], audio: "loopback" });
        })
        .catch(() => callback({}));
    },
    { useSystemPicker: false }
  );

  createWindow();
  app.on("activate", () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on("window-all-closed", () => {
  if (process.platform !== "darwin") app.quit();
});

// ---- IPC handlers ----

function wrapError(e: unknown): { ok: false; error: string } {
  if (e instanceof EngineError || e instanceof WhisperError) {
    return { ok: false, error: e.message };
  }
  const msg = e instanceof Error ? e.message : String(e);
  return { ok: false, error: msg };
}

ipcMain.handle("app:status", async () => {
  const engine = await engineStatus();
  return { ok: true, engine, whisper: whisperStatus(), dataPath: dataPath() };
});

// ---- Grabación de reuniones ----

function recordingsDir(): string {
  return path.join(app.getPath("userData"), "recordings");
}

// Guarda el WAV capturado por el renderer y devuelve su ruta en disco.
ipcMain.handle("recording:save", async (_e, wav: ArrayBuffer, id: string) => {
  try {
    const dir = recordingsDir();
    await mkdir(dir, { recursive: true });
    const file = path.join(dir, `${id}.wav`);
    await writeFile(file, Buffer.from(wav));
    return { ok: true, path: file };
  } catch (e) {
    return wrapError(e);
  }
});

// Transcribe un WAV con whisper.cpp. Emite progreso a la ventana que invoca.
ipcMain.handle(
  "recording:transcribe",
  async (e, wavPath: string, deleteAfter = true) => {
    try {
      const text = await transcribe(wavPath, (line) => {
        if (!e.sender.isDestroyed()) e.sender.send("transcribe:progress", line);
      });
      if (deleteAfter) unlink(wavPath).catch(() => {});
      return { ok: true, text };
    } catch (err) {
      return wrapError(err);
    }
  }
);

ipcMain.handle("import:file", async () => {
  const res = await dialog.showOpenDialog({
    title: "Importar transcripción o notas",
    properties: ["openFile"],
    filters: [
      { name: "Transcripciones/Notas", extensions: ["vtt", "docx", "txt", "md"] },
      { name: "Todos", extensions: ["*"] },
    ],
  });
  if (res.canceled || res.filePaths.length === 0) return { ok: true, canceled: true };
  try {
    const parsed = await parseFile(res.filePaths[0]);
    return { ok: true, ...parsed };
  } catch (e) {
    return wrapError(e);
  }
});

ipcMain.handle("ai:summarize", async (_e, transcript: string) => {
  try {
    const summaryMarkdown = await summarize(transcript);
    return { ok: true, summaryMarkdown };
  } catch (e) {
    return wrapError(e);
  }
});

ipcMain.handle(
  "ai:ask",
  async (
    _e,
    payload: { transcript: string; summary: string; history: Session["chat"]; question: string }
  ) => {
    try {
      const answer = await ask(
        payload.transcript,
        payload.summary,
        payload.history,
        payload.question
      );
      return { ok: true, answer };
    } catch (e) {
      return wrapError(e);
    }
  }
);

ipcMain.handle("session:save", async (_e, session: Session) => {
  try {
    await saveSession(session);
    return { ok: true };
  } catch (e) {
    return wrapError(e);
  }
});

ipcMain.handle("session:list", async () => {
  try {
    return { ok: true, sessions: await listSessions() };
  } catch (e) {
    return wrapError(e);
  }
});

ipcMain.handle("session:get", async (_e, id: string) => {
  try {
    return { ok: true, session: await getSession(id) };
  } catch (e) {
    return wrapError(e);
  }
});
