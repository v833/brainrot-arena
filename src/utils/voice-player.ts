import type { FighterState } from "../../shared/types";

const MAX_CACHED_AUDIO_URLS = 128;

export interface VoiceQueueItem {
  key: string;
  text: string;
  voiceId: string;
  rate?: string;
  pan: number; // -1 left (Fighter A), 0 center (Instigator/Guest), +1 right (Fighter B)
  interrupt?: {
    key: string;
    text: string;
    voiceId: string;
    pan: number;
    cutRatio: number;
    onCut?: () => void;
  };
}

export function computeFighterVoiceParams(fighter: FighterState): {
  voiceId: string;
  rate?: string;
} {
  const voiceId = fighter.voiceId || "zh-CN-XiaoyiNeural";

  // Preserve consistent voice timbre; only speed up speaking rate as blood pressure rises.
  let ratePct = 6;
  if (fighter.bloodPressure >= 180) ratePct = 22;
  else if (fighter.bloodPressure >= 150) ratePct = 15;
  else if (fighter.bloodPressure >= 130) ratePct = 10;

  return {
    voiceId,
    rate: `+${ratePct}%`,
  };
}

export class ArenaVoicePlayer {
  private audioCtx: AudioContext | null = null;
  private readonly urlCache = new Map<string, Promise<string | null>>();
  private readonly activeAudios = new Map<HTMLAudioElement, () => void>();
  private readonly playingKeys = new Set<string>();
  private readonly queue: VoiceQueueItem[] = [];
  private generation = 0;
  private drainingGeneration: number | null = null;
  private disposed = false;
  private onPlayingChange?: (keys: Set<string>) => void;

  setListener(cb: (keys: Set<string>) => void) {
    this.onPlayingChange = cb;
  }

  private notify() {
    this.onPlayingChange?.(new Set(this.playingKeys));
  }

  private ensureContext(): AudioContext | null {
    if (typeof window === "undefined") return null;
    const Ctor =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext?: typeof AudioContext })
        .webkitAudioContext;
    if (!Ctor) return null;
    if (!this.audioCtx) {
      this.audioCtx = new Ctor();
    }
    if (this.audioCtx.state === "suspended") {
      void this.audioCtx.resume().catch(() => {});
    }
    return this.audioCtx;
  }

  private fetchAudioUrl(params: {
    text: string;
    voiceId: string;
    rate?: string;
  }): Promise<string | null> {
    const cacheKey = `${params.voiceId}|${params.rate || ""}|${params.text}`;
    const cached = this.urlCache.get(cacheKey);
    if (cached) return cached;

    const job: Promise<string | null> = fetch("/api/speech", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(params),
    })
      .then(async (res) => {
        if (!res.ok) return null;
        const data = (await res.json()) as { url?: string };
        return data.url || null;
      })
      .catch(() => null)
      .then((url) => {
        if (!url && this.urlCache.get(cacheKey) === job) {
          this.urlCache.delete(cacheKey);
        }
        return url;
      });

    this.urlCache.set(cacheKey, job);
    if (this.urlCache.size > MAX_CACHED_AUDIO_URLS) {
      this.urlCache.delete(this.urlCache.keys().next().value!);
    }
    return job;
  }

  private createPannedAudio(url: string, pan: number) {
    const audio = new Audio(url);
    const nodes: AudioNode[] = [];
    audio.crossOrigin = "anonymous";
    audio.preload = "auto";
    const ctx = this.ensureContext();
    if (ctx && typeof ctx.createStereoPanner === "function") {
      try {
        const src = ctx.createMediaElementSource(audio);
        nodes.push(src);
        const panner = ctx.createStereoPanner();
        nodes.push(panner);
        panner.pan.value = Math.max(-1, Math.min(1, pan));
        src.connect(panner);
        panner.connect(ctx.destination);
      } catch {
        // fallback to direct output
      }
    }
    return { audio, disconnect: () => nodes.forEach((node) => node.disconnect()) };
  }

  private playAudio(
    key: string,
    url: string,
    pan: number,
    interrupt?: VoiceQueueItem["interrupt"],
  ): Promise<boolean> {
    const { audio, disconnect } = this.createPannedAudio(url, pan);

    return new Promise<boolean>((resolve) => {
      let settled = false;
      const finish = (wasCut = false) => {
        if (settled) return;
        settled = true;
        audio.removeEventListener("ended", onEnd);
        audio.removeEventListener("error", onEnd);
        audio.removeEventListener("pause", onEnd);
        audio.removeEventListener("timeupdate", onTime);
        this.activeAudios.delete(audio);
        this.playingKeys.delete(key);
        disconnect();
        this.notify();
        resolve(wasCut);
      };
      const onEnd = () => finish();
      const onTime = () => {
        if (
          interrupt &&
          Number.isFinite(audio.duration) &&
          audio.duration > 1.2 &&
          audio.currentTime >= audio.duration * interrupt.cutRatio
        ) {
          finish(true);
          audio.pause();
          interrupt.onCut?.();
        }
      };

      this.activeAudios.set(audio, () => {
        finish();
        audio.pause();
      });
      this.playingKeys.add(key);
      audio.addEventListener("ended", onEnd);
      audio.addEventListener("error", onEnd);
      audio.addEventListener("pause", onEnd);
      if (interrupt) audio.addEventListener("timeupdate", onTime);
      this.notify();
      audio.play().catch(onEnd);
    });
  }

  private async playOne(item: VoiceQueueItem, generation: number): Promise<void> {
    const [mainUrl, interruptUrl] = await Promise.all([
      this.fetchAudioUrl({
        text: item.text,
        voiceId: item.voiceId,
        rate: item.rate,
      }),
      item.interrupt
        ? this.fetchAudioUrl({
            text: item.interrupt.text,
            voiceId: item.interrupt.voiceId,
            rate: "+20%",
          })
        : Promise.resolve(null),
    ]);

    // A stopped request may finish synthesis later, but must never resume playback.
    if (!mainUrl || generation !== this.generation) return;

    const wasCut = await this.playAudio(
      item.key,
      mainUrl,
      item.pan,
      interruptUrl ? item.interrupt : undefined,
    );

    if (wasCut && item.interrupt && interruptUrl && generation === this.generation) {
      await this.playAudio(item.interrupt.key, interruptUrl, item.interrupt.pan);
    }
  }

  private async drainQueue() {
    const generation = this.generation;
    if (this.drainingGeneration === generation) return;
    this.drainingGeneration = generation;
    try {
      while (generation === this.generation && this.queue.length > 0) {
        const next = this.queue.shift();
        if (!next) break;
        await this.playOne(next, generation);
      }
    } finally {
      if (this.drainingGeneration === generation) {
        this.drainingGeneration = null;
      }
    }
  }

  enqueue(item: VoiceQueueItem, overlap = false) {
    if (this.disposed || !item.text.trim()) return;
    void this.fetchAudioUrl({
      text: item.text,
      voiceId: item.voiceId,
      rate: item.rate,
    });

    if (overlap) {
      void this.playOne(item, this.generation);
      return;
    }
    this.queue.push(item);
    void this.drainQueue();
  }

  playNow(item: VoiceQueueItem) {
    if (this.disposed || !item.text.trim()) return;
    this.stopAll();
    void this.playOne(item, this.generation);
  }

  stopAll() {
    this.generation++;
    this.queue.length = 0;
    for (const stop of this.activeAudios.values()) stop();
    this.playingKeys.clear();
    this.notify();
  }

  dispose() {
    this.disposed = true;
    this.stopAll();
    this.urlCache.clear();
    this.onPlayingChange = undefined;
    if (this.audioCtx) {
      void this.audioCtx.close().catch(() => {});
      this.audioCtx = null;
    }
  }
}
