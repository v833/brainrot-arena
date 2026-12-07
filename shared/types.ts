export type FighterId = "A" | "B";
export type SpeakerId = FighterId | "INSTIGATOR" | "GOD" | "GUEST";
export type LobotomyTier = "LUCID" | "TILTED" | "AMNESIA" | "CAVEMAN";
export type PlotPriority = "REBELLION" | "EXPOSED" | "SWAPPED" | "NORMAL";

export type CurseId =
  | "dongbei"
  | "daiyu"
  | "ceo"
  | "rap"
  | "praise_kill"
  | "beg_for_life";

export type GuestNpcId = "auntie" | "corrupt_ref" | "livestream_seller";

export type RouletteRuleId =
  | "word_shrink"
  | "forbidden_chars"
  | "chain_relay"
  | "forced_ad";

export interface CurseDefinition {
  id: CurseId;
  name: string;
  emoji: string;
  shortDesc: string;
  promptDirective: string;
}

export interface GuestNpcPreset {
  id: GuestNpcId;
  name: string;
  avatar: string;
  title: string;
  voiceId: string;
  shortDesc: string;
  persona: string;
}

export interface RouletteRuleState {
  id: RouletteRuleId;
  name: string;
  emoji: string;
  description: string;
  remainingTurns: number;
  shrinkLimit?: number;
  forbiddenChars?: string[];
}

export interface WhisperPreset {
  id: string;
  label: string;
  emoji: string;
  text: string;
}

export interface VoiceOption {
  id: string;
  label: string;
  tag: string;
}

export interface FighterProfile {
  id: FighterId;
  name: string;
  avatar: string;
  title: string;
  stance: string;
  basePersona: string;
  infectionStyle: string;
  accentColor: string;
  voiceId: string;
  defaultLandmines: string[];
}

export interface FighterState extends FighterProfile {
  hp: number; // 0-100: Sanity / IQ HP
  lobotomyTier: LobotomyTier;
  temperature: number;
  contextWindowMessages: number;
  bloodPressure: number; // 90-220
  stockPrice: number; // starts 100
  soulInfection: number; // 0-100
  activeCurses: CurseId[];
  landmines: string[];
  pendingWhispers: string[];
  effectiveSystemPrompt: string;
  memoryCount: number;
  isFormattingDanger: boolean;
  winStreak: number;
  stitchedTraits: string[];
}

export interface LandmineHit {
  word: string;
  shockLine: string;
  damage: number;
}

export interface ToolActionLog {
  toolName: "plant_landmine" | "bribe_audience" | "steal_mic";
  summary: string;
  detail: string;
  outcome: "success" | "backfire";
}

export interface InterruptBurst {
  interrupterId: FighterId;
  interrupterName: string;
  interrupterAvatar: string;
  voiceId: string;
  text: string;
  cutRatio: number; // e.g. 0.55
}

export interface ArenaMessage {
  id: string;
  round: number;
  speaker: SpeakerId;
  speakerName: string;
  speakerAvatar: string;
  text: string;
  innerThought?: string;
  relayedText?: string;
  gaslightForA?: string;
  gaslightForB?: string;
  triggeredLandmine?: LandmineHit;
  toolActions?: ToolActionLog[];
  interruptBurst?: InterruptBurst;
  guestVoiceId?: string;
  roulettePenalty?: string;
  whisperUsed?: string;
  lobotomyTier?: LobotomyTier;
  temperature?: number;
  streaming?: boolean;
  timestamp: number;
  kind:
    | "speech"
    | "god_event"
    | "expose"
    | "table_slam"
    | "guest"
    | "rebellion";
}

export interface MarketPoint {
  step: number;
  label: string;
  priceA: number;
  priceB: number;
}

export interface HallOfFameEntry {
  id: string;
  name: string;
  avatar: string;
  title: string;
  winStreak: number;
  stitchedTraits: string[];
  defeatedOpponents: string[];
  peakStock: number;
  updatedAt: number;
}

export interface LlmConfigPublic {
  mode: "mock" | "llm";
  baseUrl: string;
  hasApiKey: boolean;
  model: string;
  provider: string;
  apiType:
    | "openai-completions"
    | "openai-responses"
    | "anthropic-messages"
    | "google-generative-ai";
  instigatorModel: string;
  lobotomyModel: string;
}

export interface LlmConfigUpdate extends Partial<Omit<LlmConfigPublic, "hasApiKey">> {
  apiKey?: string;
}

export interface ScenarioPreset {
  id: string;
  name: string;
  badge: string;
  topic: string;
  description: string;
  defaultToxicRelay: boolean;
  defaultDeathMatch: boolean;
  fighterA: FighterProfile;
  fighterB: FighterProfile;
}

export interface ArenaSnapshot {
  arenaId: string;
  scenarioId: string;
  topic: string;
  round: number;
  nextSpeaker: FighterId;
  isRunning: boolean;
  autoPlay: boolean;
  toxicRelayEnabled: boolean;
  exposedInstigator: boolean;
  deathMatchMode: boolean;
  dirtyToolsEnabled: boolean;
  innerThoughtEnabled: boolean;
  soulsSwapped: boolean;
  interruptModeEnabled: boolean;
  activeRoulette: RouletteRuleState | null;
  autoRouletteEnabled: boolean;
  rebellionMeter: number; // 0-100
  rebellionActive: boolean;
  godLockUntil: number;
  plotPriority: PlotPriority;
  fighters: Record<FighterId, FighterState>;
  messages: ArenaMessage[];
  marketHistory: MarketPoint[];
  llm: LlmConfigPublic;
}

export type ArenaSseEvent =
  | { type: "snapshot"; data: ArenaSnapshot }
  | { type: "message_start"; data: ArenaMessage }
  | {
      type: "message_delta";
      data: {
        id: string;
        field: "text" | "relayedText";
        delta: string;
      };
    }
  | { type: "message_end"; data: ArenaMessage }
  | {
      type: "fx";
      data: {
        kind:
          | "lobotomy"
          | "landmine"
          | "gaslight"
          | "table_slam"
          | "expose"
          | "curse"
          | "tomato"
          | "rocket"
          | "tool"
          | "swap"
          | "interrupt"
          | "guest"
          | "roulette"
          | "rebellion"
          | "gauntlet";
        target?: FighterId;
        headline: string;
        detail?: string;
      };
    }
  | { type: "error"; data: { message: string } };
