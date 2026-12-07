import type { FighterState } from "../../shared/types";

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
  private readonly activeAudios = new Set<HTMLAudioElement>();
  private readonly playingKeys = new Set<string>();
  private readonly queue: VoiceQueueItem[] = [];
  private isDraining = false;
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

    const job = fetch("/api/speech", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(params),
    })
      .then(async (res) => {
        if (!res.ok) return null;
        const data = (await res.json()) as { url?: string };
        return data.url || null;
      })
      .catch(() => null);

    this.urlCache.set(cacheKey, job);
    return job;
  }

  private createPannedAudio(url: string, pan: number): HTMLAudioElement {
    const audio = new Audio(url);
    audio.crossOrigin = "anonymous";
    audio.preload = "auto";
    const ctx = this.ensureContext();
    if (ctx && typeof ctx.createStereoPanner === "function") {
      try {
        const src = ctx.createMediaElementSource(audio);
        const panner = ctx.createStereoPanner();
        panner.pan.value = Math.max(-1, Math.min(1, pan));
        src.connect(panner);
        panner.connect(ctx.destination);
      } catch {
        // fallback to direct output
      }
    }
    return audio;
  }

  private async playSimpleAudio(
    key: string,
    url: string,
    pan: number,
  ): Promise<void> {
    const audio = this.createPannedAudio(url, pan);
    this.activeAudios.add(audio);
    this.playingKeys.add(key);
    this.notify();

    await new Promise<void>((resolve) => {
      let done = false;
      const cleanup = () => {
        if (done) return;
        done = true;
        this.activeAudios.delete(audio);
        this.playingKeys.delete(key);
        this.notify();
        resolve();
      };
      audio.addEventListener("ended", cleanup, { once: true });
      audio.addEventListener("error", cleanup, { once: true });
      audio.addEventListener("pause", () => {
        if (audio.ended || audio.currentTime === 0) cleanup();
      });
      audio.play().catch(cleanup);
    });
  }

  private async playOne(item: VoiceQueueItem): Promise<void> {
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

    if (!mainUrl) return;

    // Standard full playback when no mid-speech interrupt
    if (!item.interrupt || !interruptUrl) {
      await this.playSimpleAudio(item.key, mainUrl, item.pan);
      return;
    }

    // TRUE MID-SPEECH INTERRUPT: cut main audio at cutRatio and blast opponent in opposite ear!
    const audio = this.createPannedAudio(mainUrl, item.pan);
    this.activeAudios.add(audio);
    this.playingKeys.add(item.key);
    this.notify();

    let wasCut = false;
    await new Promise<void>((resolve) => {
      let settled = false;
      const finish = () => {
        if (settled) return;
        settled = true;
        this.activeAudios.delete(audio);
        this.playingKeys.delete(item.key);
        this.notify();
        resolve();
      };

      const onTime = () => {
        if (
          !wasCut &&
          Number.isFinite(audio.duration) &&
          audio.duration > 1.2 &&
          audio.currentTime >= audio.duration * item.interrupt!.cutRatio
        ) {
          wasCut = true;
          audio.pause();
          item.interrupt?.onCut?.();
          finish();
        }
      };

      audio.addEventListener("timeupdate", onTime);
      audio.addEventListener("ended", finish, { once: true });
      audio.addEventListener("error", finish, { once: true });
      // 外部 stopAll() 会 pause 音频：必须结算，否则队列永久卡死
      audio.addEventListener("pause", () => {
        if (!wasCut) finish();
      });
      audio.play().catch(finish);
    });

    if (wasCut && item.interrupt) {
      await this.playSimpleAudio(
        item.interrupt.key,
        interruptUrl,
        item.interrupt.pan,
      );
    }
  }

  private async drainQueue() {
    if (this.isDraining) return;
    this.isDraining = true;
    try {
      while (this.queue.length > 0) {
        const next = this.queue.shift();
        if (!next) break;
        await this.playOne(next);
      }
    } finally {
      this.isDraining = false;
    }
  }

  enqueue(item: VoiceQueueItem, overlap = false) {
    if (!item.text.trim()) return;
    void this.fetchAudioUrl({
      text: item.text,
      voiceId: item.voiceId,
      rate: item.rate,
    });

    if (overlap) {
      void this.playOne(item);
      return;
    }
    this.queue.push(item);
    void this.drainQueue();
  }

  playNow(item: VoiceQueueItem) {
    this.stopAll();
    void this.playOne(item);
  }

  stopAll() {
    this.queue.length = 0;
    for (const audio of this.activeAudios) {
      try {
        audio.pause();
        audio.currentTime = 0;
      } catch {
        // ignore
      }
    }
    this.activeAudios.clear();
    this.playingKeys.clear();
    this.notify();
  }

  dispose() {
    this.stopAll();
    if (this.audioCtx) {
      void this.audioCtx.close().catch(() => {});
      this.audioCtx = null;
    }
  }
}
