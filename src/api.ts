import type {
  ArenaSnapshot,
  CurseDefinition,
  CurseId,
  FighterId,
  GuestNpcId,
  GuestNpcPreset,
  HallOfFameEntry,
  LlmConfigUpdate,
  RouletteRuleId,
  ScenarioPreset,
  VoiceOption,
  WhisperPreset,
} from "../shared/types";

async function postJson<T>(url: string, body?: unknown): Promise<T> {
  const res = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  if (!res.ok) {
    const text = await res.text();
    throw new Error(text || `HTTP ${res.status}`);
  }
  return res.json() as Promise<T>;
}

export async function fetchMeta(): Promise<{
  scenarios: ScenarioPreset[];
  curses: CurseDefinition[];
  whispers: WhisperPreset[];
  voices: VoiceOption[];
  guests: GuestNpcPreset[];
  rouletteRules: Array<{
    id: RouletteRuleId;
    name: string;
    emoji: string;
    description: string;
  }>;
  instigatorVoiceId: string;
}> {
  const res = await fetch("/api/meta");
  return res.json();
}

export async function fetchHallOfFame(): Promise<HallOfFameEntry[]> {
  const res = await fetch("/api/hall-of-fame");
  const data = (await res.json()) as { entries: HallOfFameEntry[] };
  return data.entries || [];
}

export const api = {
  stepTurn: () => postJson<{ ok: boolean; state: ArenaSnapshot }>("/api/turn"),
  setAutoPlay: (enabled: boolean) =>
    postJson<ArenaSnapshot>("/api/autoplay", { enabled }),
  loadScenario: (scenarioId: string) =>
    postJson<ArenaSnapshot>("/api/scenario", { scenarioId }),
  loadCustomScenario: (custom: {
    topic: string;
    fighterA: { name: string; avatar: string; stance: string; basePersona: string };
    fighterB: { name: string; avatar: string; stance: string; basePersona: string };
    toxicRelayEnabled: boolean;
    deathMatchMode: boolean;
  }) => postJson<ArenaSnapshot>("/api/scenario", { custom }),
  loadScreenshotRevenge: (payload: {
    imageBase64: string;
    mimeType: string;
    extraContext?: string;
  }) =>
    postJson<{ snapshot: ArenaSnapshot; summary: string }>(
      "/api/scenario/from-screenshot",
      payload,
    ),
  advanceGauntlet: (winnerId?: FighterId) =>
    postJson<{ snapshot: ArenaSnapshot; hallOfFame: HallOfFameEntry[] }>(
      "/api/gauntlet/next",
      { winnerId },
    ),
  lobotomize: (target: FighterId, damage = 28) =>
    postJson<ArenaSnapshot>("/api/god/lobotomy", { target, damage }),
  healBrain: (target: FighterId) =>
    postJson<ArenaSnapshot>("/api/god/heal", { target }),
  setToxicRelay: (enabled: boolean) =>
    postJson<ArenaSnapshot>("/api/god/toxic-relay", { enabled }),
  exposeInstigator: () => postJson<ArenaSnapshot>("/api/god/expose"),
  setDeathMatch: (enabled: boolean) =>
    postJson<ArenaSnapshot>("/api/god/death-match", { enabled }),
  setDirtyTools: (enabled: boolean) =>
    postJson<ArenaSnapshot>("/api/god/dirty-tools", { enabled }),
  setInnerThought: (enabled: boolean) =>
    postJson<ArenaSnapshot>("/api/god/inner-thought", { enabled }),
  setInterruptMode: (enabled: boolean) =>
    postJson<ArenaSnapshot>("/api/god/interrupt-mode", { enabled }),
  swapSouls: () => postJson<ArenaSnapshot>("/api/god/swap-souls"),
  summonGuest: (npcId?: GuestNpcId) =>
    postJson<{ ok: boolean; state: ArenaSnapshot }>("/api/god/summon-guest", {
      npcId,
    }),
  spinRoulette: (ruleId?: RouletteRuleId, autoEnabled?: boolean) =>
    postJson<ArenaSnapshot>("/api/god/roulette", { ruleId, autoEnabled }),
  clearRoulette: () =>
    postJson<ArenaSnapshot>("/api/god/roulette", { action: "clear" }),
  apologizeToAis: () => postJson<ArenaSnapshot>("/api/god/apologize"),
  toggleCurse: (target: FighterId, curseId: CurseId) =>
    postJson<ArenaSnapshot>("/api/god/curse", { target, curseId }),
  injectWhisper: (target: FighterId, text: string) =>
    postJson<ArenaSnapshot>("/api/god/whisper", { target, text }),
  gaslightMessage: (messageId: string, target: FighterId, tamperedText: string) =>
    postJson<ArenaSnapshot>("/api/god/gaslight", {
      messageId,
      target,
      tamperedText,
    }),
  updateLandmines: (target: FighterId, words: string[]) =>
    postJson<ArenaSnapshot>("/api/god/landmines", { target, words }),
  setFighterVoice: (target: FighterId, voiceId: string) =>
    postJson<ArenaSnapshot>("/api/god/voice", { target, voiceId }),
  crowdAction: (target: FighterId, action: "tomato" | "rocket") =>
    postJson<ArenaSnapshot>("/api/god/crowd", { target, action }),
  slamTable: () => postJson<ArenaSnapshot>("/api/god/slam"),
  updateLlmConfig: (patch: LlmConfigUpdate) =>
    postJson<{ state: ArenaSnapshot }>("/api/config/llm", patch),
};
