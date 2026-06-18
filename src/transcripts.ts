// Convierte distintos formatos de transcripción/notas a texto plano legible.
import { readFile } from "node:fs/promises";
import path from "node:path";
import mammoth from "mammoth";

export interface ParsedTranscript {
  text: string;
  source: string; // nombre de archivo o "texto pegado"
  format: "vtt" | "docx" | "txt" | "text";
}

/**
 * Parsea un .vtt (formato de subtítulos que exporta Teams).
 * Quita encabezados WEBVTT, timestamps y números de cue. Conserva el
 * nombre del hablante cuando viene en formato "<v Nombre>texto</v>".
 */
export function parseVtt(raw: string): string {
  const lines = raw.split(/\r?\n/);
  const out: string[] = [];
  let lastSpeaker = "";

  for (const line of lines) {
    const t = line.trim();
    if (!t) continue;
    if (t === "WEBVTT") continue;
    if (/^NOTE\b/.test(t)) continue;
    // timestamps: 00:00:01.000 --> 00:00:03.000
    if (/-->/.test(t)) continue;
    // un cue puede ser solo un número o un id tipo "a1b2/3"
    if (/^[\w-]+\/\d+-\d+$/.test(t)) continue;
    if (/^\d+$/.test(t)) continue;

    // Hablante embebido: <v Carlos>hola</v>
    const speakerMatch = t.match(/^<v\s+([^>]+)>(.*?)(?:<\/v>)?$/i);
    if (speakerMatch) {
      const speaker = speakerMatch[1].trim();
      const content = speakerMatch[2].replace(/<\/?[^>]+>/g, "").trim();
      if (!content) continue;
      if (speaker !== lastSpeaker) {
        out.push(`${speaker}: ${content}`);
        lastSpeaker = speaker;
      } else {
        out.push(content);
      }
      continue;
    }

    // línea normal: quita cualquier tag residual
    const clean = t.replace(/<\/?[^>]+>/g, "").trim();
    if (clean) out.push(clean);
  }

  return out.join("\n");
}

export async function parseFile(filePath: string): Promise<ParsedTranscript> {
  const ext = path.extname(filePath).toLowerCase();
  const source = path.basename(filePath);

  if (ext === ".docx") {
    const { value } = await mammoth.extractRawText({ path: filePath });
    return { text: value.trim(), source, format: "docx" };
  }

  const raw = await readFile(filePath, "utf8");
  if (ext === ".vtt") {
    return { text: parseVtt(raw), source, format: "vtt" };
  }
  // .txt, .md o cualquier texto plano
  return { text: raw.trim(), source, format: "txt" };
}
