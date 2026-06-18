// Persistencia local simple: cada sesión = un JSON + un Markdown del resumen.
// Sin base de datos ni dependencias nativas. Todo vive en la carpeta de datos.
import { app } from "electron";
import { mkdir, readFile, writeFile, readdir } from "node:fs/promises";
import path from "node:path";

export interface ChatTurn {
  role: "user" | "assistant";
  content: string;
}

export interface Session {
  id: string;
  title: string;
  kind: "clase" | "reunion" | "otro";
  createdAt: string; // ISO
  transcript: string;
  summaryMarkdown: string; // resumen + puntos clave + tareas
  chat: ChatTurn[];
}

function dataDir(): string {
  // userData = %APPDATA%\notas-ai en Windows. Persistente entre ejecuciones.
  return path.join(app.getPath("userData"), "sessions");
}

async function ensureDir(): Promise<string> {
  const dir = dataDir();
  await mkdir(dir, { recursive: true });
  return dir;
}

export async function saveSession(session: Session): Promise<void> {
  const dir = await ensureDir();
  await writeFile(
    path.join(dir, `${session.id}.json`),
    JSON.stringify(session, null, 2),
    "utf8"
  );
  // Markdown legible aparte, por si quieres abrirlo fuera de la app.
  if (session.summaryMarkdown) {
    await writeFile(
      path.join(dir, `${session.id}.md`),
      `# ${session.title}\n\n${session.summaryMarkdown}\n`,
      "utf8"
    );
  }
}

export async function listSessions(): Promise<Session[]> {
  const dir = await ensureDir();
  const files = (await readdir(dir)).filter((f) => f.endsWith(".json"));
  const sessions: Session[] = [];
  for (const f of files) {
    try {
      const raw = await readFile(path.join(dir, f), "utf8");
      sessions.push(JSON.parse(raw) as Session);
    } catch {
      // ignora archivos corruptos
    }
  }
  // más reciente primero
  sessions.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  return sessions;
}

export async function getSession(id: string): Promise<Session | null> {
  const dir = await ensureDir();
  try {
    const raw = await readFile(path.join(dir, `${id}.json`), "utf8");
    return JSON.parse(raw) as Session;
  } catch {
    return null;
  }
}

export function dataPath(): string {
  return dataDir();
}
