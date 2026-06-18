// Captura de audio de una reunión de Teams (o cualquier audio del sistema).
// Corre en el renderer (APIs del navegador). Mezcla DOS fuentes:
//   1. Audio del sistema (loopback): las voces de los demás participantes.
//   2. Micrófono: tu voz.
// Las combina en mono a 16 kHz y, al detener, entrega un WAV PCM16 listo para
// whisper.cpp. No usa MediaRecorder/webm: capturamos PCM crudo y escribimos el
// WAV nosotros, así no hace falta ffmpeg para convertir.

export interface RecorderSources {
  system: boolean; // se logró capturar audio del sistema
  mic: boolean; // se logró capturar el micrófono
}

const TARGET_RATE = 16000; // whisper trabaja a 16 kHz

export class MeetingRecorder {
  private ctx: AudioContext | null = null;
  private processor: ScriptProcessorNode | null = null;
  private streams: MediaStream[] = [];
  private chunks: Float32Array[] = [];
  private length = 0;
  private startedAt = 0;
  private level = 0; // pico reciente 0..1 (para el medidor)
  sources: RecorderSources = { system: false, mic: false };

  /** Pide loopback del sistema + micrófono y arranca la captura. */
  async start(): Promise<RecorderSources> {
    // AudioContext directamente a 16 kHz: el resampling lo hace el navegador.
    this.ctx = new AudioContext({ sampleRate: TARGET_RATE });

    let systemStream: MediaStream | null = null;
    let micStream: MediaStream | null = null;

    // 1) Audio del sistema vía getDisplayMedia. Pedimos vídeo porque Windows
    //    sólo entrega el loopback junto a una captura de pantalla; el track de
    //    vídeo se descarta de inmediato.
    try {
      const disp = await navigator.mediaDevices.getDisplayMedia({
        video: true,
        audio: true,
      });
      disp.getVideoTracks().forEach((t) => t.stop());
      if (disp.getAudioTracks().length > 0) {
        systemStream = new MediaStream(disp.getAudioTracks());
        this.streams.push(disp);
        this.sources.system = true;
      }
    } catch {
      // Sin audio del sistema (cancelado o no soportado): seguimos con el mic.
    }

    // 2) Micrófono. Sin cancelación de eco para no recortar la mezcla.
    try {
      micStream = await navigator.mediaDevices.getUserMedia({
        audio: {
          echoCancellation: false,
          noiseSuppression: true,
          autoGainControl: true,
        },
      });
      this.streams.push(micStream);
      this.sources.mic = true;
    } catch {
      // Sin micrófono: seguimos sólo con el sistema (si lo hay).
    }

    if (!systemStream && !micStream) {
      this.cleanup();
      throw new Error(
        "No se pudo capturar audio. Concede permiso al micrófono y/o comparte el audio del sistema al grabar."
      );
    }

    // Mezcla: conectar varias fuentes al mismo nodo las suma.
    this.processor = this.ctx.createScriptProcessor(4096, 1, 1);
    const sink = this.ctx.createGain();
    sink.gain.value = 0; // no reproducir por los altavoces (evita eco/feedback)

    for (const s of [systemStream, micStream]) {
      if (!s) continue;
      const src = this.ctx.createMediaStreamSource(s);
      src.connect(this.processor);
    }
    this.processor.connect(sink);
    sink.connect(this.ctx.destination);

    this.processor.onaudioprocess = (e) => {
      const input = e.inputBuffer.getChannelData(0);
      // Copia: el buffer se reutiliza tras el callback.
      this.chunks.push(new Float32Array(input));
      this.length += input.length;
      let peak = 0;
      for (let i = 0; i < input.length; i++) {
        const a = Math.abs(input[i]);
        if (a > peak) peak = a;
      }
      this.level = peak;
    };

    this.startedAt = Date.now();
    return this.sources;
  }

  /** Segundos transcurridos desde el inicio. */
  elapsedSeconds(): number {
    return this.startedAt ? (Date.now() - this.startedAt) / 1000 : 0;
  }

  /** Nivel de audio reciente (0..1) para pintar un medidor. */
  currentLevel(): number {
    return this.level;
  }

  /** Detiene la captura y devuelve el WAV (16 kHz mono PCM16). */
  async stop(): Promise<ArrayBuffer> {
    if (this.processor) this.processor.onaudioprocess = null;
    const rate = this.ctx?.sampleRate ?? TARGET_RATE;
    const pcm = this.mergeChunks();
    this.cleanup();
    return encodeWav(pcm, rate);
  }

  private mergeChunks(): Float32Array {
    const out = new Float32Array(this.length);
    let offset = 0;
    for (const c of this.chunks) {
      out.set(c, offset);
      offset += c.length;
    }
    return out;
  }

  private cleanup(): void {
    if (this.processor) {
      try { this.processor.disconnect(); } catch {}
      this.processor = null;
    }
    for (const s of this.streams) s.getTracks().forEach((t) => t.stop());
    this.streams = [];
    if (this.ctx) {
      this.ctx.close().catch(() => {});
      this.ctx = null;
    }
    this.chunks = [];
    this.length = 0;
    this.startedAt = 0;
    this.level = 0;
  }
}

/** Codifica PCM Float32 mono a un WAV de 16 bits. */
function encodeWav(samples: Float32Array, sampleRate: number): ArrayBuffer {
  const buffer = new ArrayBuffer(44 + samples.length * 2);
  const view = new DataView(buffer);

  const writeStr = (off: number, s: string) => {
    for (let i = 0; i < s.length; i++) view.setUint8(off + i, s.charCodeAt(i));
  };

  writeStr(0, "RIFF");
  view.setUint32(4, 36 + samples.length * 2, true);
  writeStr(8, "WAVE");
  writeStr(12, "fmt ");
  view.setUint32(16, 16, true); // tamaño del subchunk fmt
  view.setUint16(20, 1, true); // PCM
  view.setUint16(22, 1, true); // mono
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * 2, true); // byte rate (mono * 16 bit)
  view.setUint16(32, 2, true); // block align
  view.setUint16(34, 16, true); // bits por muestra
  writeStr(36, "data");
  view.setUint32(40, samples.length * 2, true);

  let off = 44;
  for (let i = 0; i < samples.length; i++) {
    const s = Math.max(-1, Math.min(1, samples[i]));
    view.setInt16(off, s < 0 ? s * 0x8000 : s * 0x7fff, true);
    off += 2;
  }
  return buffer;
}
