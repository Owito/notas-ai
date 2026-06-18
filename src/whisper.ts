// Transcripción de audio LOCAL con whisper.cpp. Todo corre en tu PC: el audio
// nunca sale del equipo. Invoca el binario `whisper-cli.exe` sobre un WAV
// (16 kHz mono PCM16, que ya genera la app) y devuelve el texto.
//
// Configuración por .env:
//   WHISPER_BIN   ruta al ejecutable (whisper-cli.exe / main.exe)
//   WHISPER_MODEL ruta al modelo GGML (ej. ggml-small.bin)
//   WHISPER_LANG  idioma forzado (por defecto "es")
// Si no se definen, se busca en <proyecto>/vendor/whisper (lo que instala
// scripts/setup-whisper.ps1).
import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { readFile, unlink } from "node:fs/promises";
import path from "node:path";

export class WhisperError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "WhisperError";
  }
}

const VENDOR = path.join(__dirname, "..", "vendor", "whisper");
const LANG = process.env.WHISPER_LANG || "es";

/** Primer archivo existente de una lista de candidatos. */
function firstExisting(candidates: string[]): string | null {
  for (const c of candidates) {
    if (c && existsSync(c)) return c;
  }
  return null;
}

/** Localiza el ejecutable de whisper.cpp. */
export function findBinary(): string | null {
  return firstExisting([
    process.env.WHISPER_BIN || "",
    path.join(VENDOR, "whisper-cli.exe"),
    path.join(VENDOR, "main.exe"),
  ]);
}

/** Localiza el modelo GGML. */
export function findModel(): string | null {
  if (process.env.WHISPER_MODEL && existsSync(process.env.WHISPER_MODEL)) {
    return process.env.WHISPER_MODEL;
  }
  // Cualquier ggml-*.bin dentro de vendor/whisper/models o vendor/whisper.
  for (const name of ["small", "medium", "base", "large-v3", "large-v3-turbo"]) {
    const hit = firstExisting([
      path.join(VENDOR, "models", `ggml-${name}.bin`),
      path.join(VENDOR, `ggml-${name}.bin`),
    ]);
    if (hit) return hit;
  }
  return null;
}

export interface WhisperStatus {
  available: boolean;
  bin: string | null;
  model: string | null;
  message?: string;
}

/** Comprueba si whisper.cpp está listo (binario + modelo presentes). */
export function status(): WhisperStatus {
  const bin = findBinary();
  const model = findModel();
  if (!bin) {
    return {
      available: false,
      bin,
      model,
      message:
        "Falta el binario de whisper.cpp. Ejecuta scripts/setup-whisper.ps1 o define WHISPER_BIN en .env.",
    };
  }
  if (!model) {
    return {
      available: false,
      bin,
      model,
      message:
        "Falta el modelo GGML. Ejecuta scripts/setup-whisper.ps1 o define WHISPER_MODEL en .env.",
    };
  }
  return { available: true, bin, model };
}

/**
 * Transcribe un WAV (16 kHz mono) a texto. Lanza whisper.cpp pidiéndole salida
 * a un .txt junto al WAV y luego lo lee. `onProgress` recibe líneas de stderr
 * (whisper.cpp reporta el avance ahí) para mostrar feedback en vivo.
 */
export async function transcribe(
  wavPath: string,
  onProgress?: (line: string) => void
): Promise<string> {
  const st = status();
  if (!st.available || !st.bin || !st.model) {
    throw new WhisperError(st.message || "whisper.cpp no está disponible.");
  }

  // whisper.cpp escribe <outPrefix>.txt
  const outPrefix = wavPath.replace(/\.wav$/i, "") + ".out";
  const txtPath = `${outPrefix}.txt`;

  const args = [
    "-m", st.model,
    "-f", wavPath,
    "-l", LANG,
    "-otxt",
    "-of", outPrefix,
    "-nt", // sin timestamps: queremos texto corrido
    "-pp", // print progress
  ];

  await new Promise<void>((resolve, reject) => {
    const child = spawn(st.bin!, args, { windowsHide: true });
    let stderr = "";

    child.stderr.on("data", (buf: Buffer) => {
      const text = buf.toString();
      stderr += text;
      if (onProgress) {
        for (const line of text.split(/\r?\n/)) {
          const t = line.trim();
          if (t) onProgress(t);
        }
      }
    });

    child.on("error", (err) =>
      reject(
        new WhisperError(
          `No se pudo ejecutar whisper.cpp (${st.bin}): ${err.message}`
        )
      )
    );

    child.on("close", (code) => {
      if (code === 0) resolve();
      else
        reject(
          new WhisperError(
            `whisper.cpp terminó con código ${code}.\n${stderr.slice(-500)}`
          )
        );
    });
  });

  let text: string;
  try {
    text = (await readFile(txtPath, "utf8")).trim();
  } catch {
    throw new WhisperError(
      "whisper.cpp no generó el archivo de transcripción esperado."
    );
  }
  // Limpieza del .txt temporal (el .wav lo gestiona quien llama).
  unlink(txtPath).catch(() => {});

  return text;
}
