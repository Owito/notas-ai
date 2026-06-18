# Notas AI

App de escritorio local (Windows) para tomar apuntes de tus **clases** y **reuniones de Teams**:
importa o pega la transcripción → genera **resumen + puntos clave + decisiones + tareas** con un
modelo de IA **local (Ollama)** → hazle **preguntas** sobre la sesión.
**Todo corre en tu PC: gratis, sin API keys y 100% privado.**

## Cómo funciona

- **Motor de IA**: un modelo local servido por [Ollama](https://ollama.com) (no se envía nada a la nube).
- **Transcripción**: tres opciones —
  - **Grabar la reunión** en vivo (audio del sistema + micrófono) y transcribir con **whisper.cpp** local.
  - **Importar** el `.vtt`/`.docx` que exporta Teams.
  - **Pegar** tus notas.
- **Almacenamiento**: cada sesión se guarda como JSON + Markdown en `%APPDATA%\notas-ai\sessions`.

## Requisitos (una sola vez)

1. **Instala Ollama**: descárgalo de https://ollama.com/download (o `winget install Ollama.Ollama`) y déjalo abierto.
2. **Descarga un modelo** (recomendado para español):
   ```powershell
   ollama pull qwen2.5:7b
   ```
   Alternativas: `llama3.1:8b`, `gemma2:9b`, o `qwen2.5:3b` (más liviano si tu PC es modesto).
3. **Instala dependencias del proyecto**:
   ```powershell
   npm install
   ```

> No necesitas crear `.env`. Solo cópialo desde `.env.example` si quieres cambiar el modelo o el contexto.

### Opcional: grabar reuniones (transcripción con whisper.cpp)

Para usar el botón **🎙️ Grabar reunión** necesitas whisper.cpp. Instálalo con un comando:

```powershell
pwsh -File scripts/setup-whisper.ps1
```

Esto descarga el binario (CPU + BLAS, sin CUDA) y el modelo `ggml-small.bin` en `vendor/whisper`.
Opciones:

```powershell
# GPU NVIDIA (mucho más rápido; requiere runtime CUDA 12):
pwsh -File scripts/setup-whisper.ps1 -Variant cuda12 -Model medium
```

No hace falta Python ni ffmpeg: la app graba el audio ya en WAV 16 kHz mono.

## Uso

```powershell
npm start
```

1. **Entrada**: graba la reunión (🎙️), pega la transcripción o pulsa *Importar archivo* (`.vtt` / `.docx` / `.txt`).
2. **Generar apuntes**: el modelo local crea el resumen estructurado.
3. **Preguntas**: pregunta lo que quieras sobre esa sesión.

### Grabar una reunión de Teams

1. Pulsa **🎙️ Grabar reunión**. Se capturan a la vez el **audio del sistema** (las voces de los
   demás participantes) y tu **micrófono**, mezclados.
2. Al terminar pulsa **⏹ Detener y transcribir**: whisper.cpp transcribe en local y el texto
   aparece en *Entrada*. Luego *Generar apuntes* como siempre.

> El audio se procesa y se borra; no se guarda ningún archivo de audio. Las grabaciones temporales
> viven en `%APPDATA%\notas-ai\recordings` solo mientras se transcriben.

## Exportar la transcripción desde Teams

En la reunión/grabación de Teams: **···** → *Transcripción* → *Descargar* (`.vtt` o `.docx`).
Luego impórtala en la app.

## Configuración (opcional, vía `.env`)

| Variable | Por defecto | Para qué |
|---|---|---|
| `OLLAMA_HOST` | `http://localhost:11434` | Servidor de Ollama. |
| `OLLAMA_MODEL` | `qwen2.5:7b` | Modelo a usar. |
| `OLLAMA_CTX` | `8192` | Tokens de contexto (súbelo para transcripciones largas; usa más RAM). |
| `WHISPER_BIN` | `vendor/whisper/whisper-cli.exe` | Ruta al binario de whisper.cpp. |
| `WHISPER_MODEL` | `vendor/whisper/models/ggml-small.bin` | Ruta al modelo GGML. |
| `WHISPER_LANG` | `es` | Idioma forzado de la transcripción. |

## Probar sin abrir la app

```powershell
node dist/cli-test.js samples/reunion-ejemplo.vtt
```

## Roadmap

- **Fase 1** ✅: grabar reunión (audio del sistema + micrófono) y transcribir con whisper.cpp local.
- **Fase 1.1**: transcripción en vivo por bloques mientras dura la reunión.
- **Fase 2**: preguntar a través de TODAS las sesiones (búsqueda + embeddings, también local).

## Estructura

```
src/
  main.ts         proceso principal Electron + IPC + loopback de audio
  preload.ts      puente seguro renderer <-> main
  engine.ts       motor de IA local (Ollama): resumir / preguntar
  whisper.ts      transcripción local con whisper.cpp
  recorder.ts     captura de audio (sistema + micrófono) -> WAV 16 kHz
  transcripts.ts  parser de .vtt / .docx / .txt
  storage.ts      guardado local (JSON + Markdown)
  renderer.ts     lógica de la interfaz
  cli-test.ts     prueba por terminal del flujo
scripts/
  setup-whisper.ps1  instala el binario + modelo de whisper.cpp
public/           index.html, styles.css (UI)
```
