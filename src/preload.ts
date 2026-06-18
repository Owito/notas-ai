// Puente seguro entre el renderer (navegador) y el proceso main (Node).
// El renderer NO tiene acceso directo a Node ni a la API key; solo a esto.
import { contextBridge, ipcRenderer } from "electron";

const api = {
  status: () => ipcRenderer.invoke("app:status"),
  importFile: () => ipcRenderer.invoke("import:file"),
  summarize: (transcript: string) => ipcRenderer.invoke("ai:summarize", transcript),
  ask: (payload: {
    transcript: string;
    summary: string;
    history: { role: "user" | "assistant"; content: string }[];
    question: string;
  }) => ipcRenderer.invoke("ai:ask", payload),
  saveSession: (session: unknown) => ipcRenderer.invoke("session:save", session),
  listSessions: () => ipcRenderer.invoke("session:list"),
  getSession: (id: string) => ipcRenderer.invoke("session:get", id),

  // Grabación de reuniones (audio del sistema + micrófono → WAV → transcripción).
  saveRecording: (wav: ArrayBuffer, id: string) =>
    ipcRenderer.invoke("recording:save", wav, id),
  transcribeRecording: (wavPath: string) =>
    ipcRenderer.invoke("recording:transcribe", wavPath),
  onTranscribeProgress: (cb: (line: string) => void) => {
    const handler = (_e: unknown, line: string) => cb(line);
    ipcRenderer.on("transcribe:progress", handler);
    return () => ipcRenderer.removeListener("transcribe:progress", handler);
  },
};

contextBridge.exposeInMainWorld("notas", api);

export type NotasApi = typeof api;
