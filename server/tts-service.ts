import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { MsEdgeTTS, OUTPUT_FORMAT } from "msedge-tts";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
export const TTS_CACHE_DIR = path.resolve(__dirname, "../data/tts-cache");

export interface SpeechResult {
  url?: string;
  voiceId: string;
}

function pickDefaultVoice(text: string, voiceId?: string): string {
  if (voiceId && voiceId.trim()) return voiceId.trim();
  const hasCjk = /[\u3400-\u9fff]/.test(text);
  return hasCjk ? "zh-CN-XiaoyiNeural" : "en-US-AriaNeural";
}

/**
 * Strips emojis and XML-unsafe chars so Edge-TTS reads dramatic Chinese cleanly.
 */
function sanitizeSpeechText(raw: string): string {
  return raw
    .replace(/[\p{Extended_Pictographic}\uFE0F]/gu, "")
    .replace(/[<>&]/g, " ")
    .replace(/【\s*1000V\s*/g, "，高能电击，")
    .replace(/[【】\[\]]/g, "，")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 420);
}

class Semaphore {
  private active = 0;
  private readonly queue: Array<() => void> = [];

  constructor(private readonly limit: number) {}

  async run<T>(task: () => Promise<T>): Promise<T> {
    if (this.active >= this.limit) {
      await new Promise<void>((resolve) => this.queue.push(resolve));
    }
    this.active++;
    try {
      return await task();
    } finally {
      this.active--;
      this.queue.shift()?.();
    }
  }
}

class TtsService {
  private readonly inflight = new Map<string, Promise<SpeechResult>>();
  private readonly gate = new Semaphore(3);

  constructor() {
    fs.mkdirSync(TTS_CACHE_DIR, { recursive: true });
  }

  private async synthesizeEdge(
    text: string,
    voiceId: string,
    rate?: string,
    pitch?: string,
  ): Promise<Buffer> {
    const tts = new MsEdgeTTS({
      connectionTimeoutMs: 12_000,
      synthesisTimeoutMs: 18_000,
    });

    let timeout: NodeJS.Timeout | undefined;
    try {
      await tts.setMetadata(voiceId, OUTPUT_FORMAT.AUDIO_24KHZ_48KBITRATE_MONO_MP3);

      const prosody: { rate?: string; pitch?: string } = {};
      if (rate) prosody.rate = rate;
      if (pitch) prosody.pitch = pitch;

      const { audioStream } = tts.toStream(
        text,
        Object.keys(prosody).length > 0 ? prosody : undefined,
      );

      const chunks: Buffer[] = [];
      const done = new Promise<void>((resolve, reject) => {
        audioStream.on("data", (chunk: Buffer) => chunks.push(Buffer.from(chunk)));
        audioStream.on("end", () => resolve());
        audioStream.on("error", reject);
      });

      await Promise.race([
        done,
        new Promise<never>((_, reject) => {
          timeout = setTimeout(
            () => reject(new Error("Edge-TTS synthesis timeout (15s)")),
            15_000,
          );
        }),
      ]);
      return Buffer.concat(chunks);
    } finally {
      clearTimeout(timeout);
      try {
        tts.close();
      } catch {
        // ignore close errors
      }
    }
  }

  async synthesize(opts: {
    text: string;
    voiceId?: string;
    rate?: string;
    pitch?: string;
  }): Promise<SpeechResult> {
    const cleanText = sanitizeSpeechText(opts.text);
    const voiceId = pickDefaultVoice(cleanText, opts.voiceId);
    if (!cleanText) return { voiceId };

    const rate = opts.rate?.trim() || "";
    const pitch = opts.pitch?.trim() || "";
    const key = crypto
      .createHash("sha256")
      .update(`${voiceId}\n${rate}\n${pitch}\n${cleanText}`)
      .digest("hex")
      .slice(0, 24);

    const pending = this.inflight.get(key);
    if (pending) return pending;

    const mp3File = path.join(TTS_CACHE_DIR, `${key}.mp3`);
    const job = (async (): Promise<SpeechResult> => {
      const cached = await fs.promises.access(mp3File).then(() => true, () => false);
      if (cached) {
        return { url: `/static/tts/${key}.mp3`, voiceId };
      }

      const audio = await this.gate.run(() =>
        this.synthesizeEdge(cleanText, voiceId, rate || undefined, pitch || undefined),
      );
      if (audio.length > 0) {
        await fs.promises.writeFile(mp3File, audio);
        return { url: `/static/tts/${key}.mp3`, voiceId };
      }
      return { voiceId };
    })();

    this.inflight.set(key, job);
    try {
      return await job;
    } finally {
      this.inflight.delete(key);
    }
  }
}

export const ttsService = new TtsService();
