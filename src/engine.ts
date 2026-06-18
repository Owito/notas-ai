// Motor de IA LOCAL vía Ollama. Todo corre en tu PC: nada se envía a la nube
// ni se factura. Habla con el servidor local de Ollama (por defecto :11434).
import type { ChatTurn } from "./storage";

const HOST = process.env.OLLAMA_HOST || "http://localhost:11434";
const MODEL = process.env.OLLAMA_MODEL || "qwen2.5:7b";
// Ollama usa 2048 de contexto por defecto: poco para una transcripción larga.
// Lo subimos para que quepa la sesión completa (a más contexto, más RAM).
const NUM_CTX = parseInt(process.env.OLLAMA_CTX || "8192", 10);

export class EngineError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "EngineError";
  }
}

interface OllamaChatResponse {
  message?: { role: string; content: string };
  error?: string;
}

async function chat(
  messages: { role: "system" | "user" | "assistant"; content: string }[]
): Promise<string> {
  let res: Response;
  try {
    res = await fetch(`${HOST}/api/chat`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        model: MODEL,
        messages,
        stream: false,
        options: { num_ctx: NUM_CTX, temperature: 0.3 },
      }),
    });
  } catch {
    throw new EngineError(
      `No se pudo conectar con Ollama en ${HOST}. ¿Está instalado y corriendo? (abre la app de Ollama o ejecuta "ollama serve").`
    );
  }

  if (!res.ok) {
    const text = await res.text().catch(() => "");
    if (res.status === 404) {
      throw new EngineError(
        `El modelo "${MODEL}" no está descargado. Ejecuta en una terminal:  ollama pull ${MODEL}`
      );
    }
    throw new EngineError(`Ollama respondió ${res.status}: ${text.slice(0, 300)}`);
  }

  const data = (await res.json()) as OllamaChatResponse;
  if (data.error) throw new EngineError(data.error);
  return (data.message?.content || "").trim();
}

/** Verifica que Ollama esté arriba y si el modelo configurado está descargado. */
export async function status(): Promise<{
  available: boolean;
  model: string;
  host: string;
  hasModel: boolean;
  models: string[];
  message?: string;
}> {
  try {
    const res = await fetch(`${HOST}/api/tags`, { method: "GET" });
    if (!res.ok) {
      return { available: false, model: MODEL, host: HOST, hasModel: false, models: [], message: `HTTP ${res.status}` };
    }
    const data = (await res.json()) as { models?: { name: string }[] };
    const models = (data.models || []).map((m) => m.name);
    // Ollama lista como "qwen2.5:7b"; aceptamos coincidencia exacta o por prefijo de nombre.
    const hasModel = models.some((m) => m === MODEL || m.split(":")[0] === MODEL.split(":")[0]);
    return { available: true, model: MODEL, host: HOST, hasModel, models };
  } catch (e) {
    return {
      available: false,
      model: MODEL,
      host: HOST,
      hasModel: false,
      models: [],
      message: e instanceof Error ? e.message : String(e),
    };
  }
}

const SUMMARY_SYSTEM = `Eres un asistente que toma transcripciones de clases y reuniones (en español) y produce apuntes claros y útiles.
Responde SIEMPRE en español y SOLO en Markdown, con esta estructura exacta:

## Resumen
(2-4 párrafos cortos con lo esencial de la sesión.)

## Puntos clave
- (viñetas con los conceptos/temas más importantes)

## Decisiones / Conclusiones
- (acuerdos o conclusiones; si no hubo, escribe "Ninguna registrada".)

## Tareas y compromisos
- [ ] (tarea — responsable si se menciona — fecha si se menciona)
(si no hubo, escribe "Ninguna registrada".)

## Términos y dudas para repasar
- (conceptos que conviene estudiar/aclarar después)

Sé fiel a la transcripción: no inventes datos. Si algo no está claro, dilo.`;

export async function summarize(transcript: string): Promise<string> {
  return chat([
    { role: "system", content: SUMMARY_SYSTEM },
    {
      role: "user",
      content: `Esta es la transcripción/apuntes de la sesión. Genera los apuntes:\n\n<transcripcion>\n${transcript}\n</transcripcion>`,
    },
  ]);
}

const QA_SYSTEM = `Eres un asistente que responde preguntas sobre una sesión concreta (clase o reunión) basándote ÚNICAMENTE en su transcripción.
Reglas:
- Responde en español, claro y conciso.
- Básate solo en la transcripción dada. Si la respuesta no está ahí, dilo explícitamente y, si acaso, ofrece tu mejor interpretación marcándola como tal.
- Cuando ayude, cita brevemente lo que se dijo.`;

export async function ask(
  transcript: string,
  summary: string,
  history: ChatTurn[],
  question: string
): Promise<string> {
  const context = `Contexto de la sesión.

RESUMEN PREVIO:
${summary || "(aún no generado)"}

TRANSCRIPCIÓN COMPLETA:
<transcripcion>
${transcript}
</transcripcion>`;

  return chat([
    { role: "system", content: QA_SYSTEM },
    { role: "user", content: context },
    { role: "assistant", content: "Entendido. Tengo la sesión en contexto. ¿Qué quieres saber?" },
    ...history.map((t) => ({ role: t.role, content: t.content })),
    { role: "user", content: question },
  ]);
}
