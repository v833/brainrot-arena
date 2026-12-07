import {
  Agent,
  type AgentMessage,
  type AgentTool,
} from "@mariozechner/pi-agent-core";
import { Type, type AssistantMessage, type UserMessage } from "@mariozechner/pi-ai";
import {
  CURSES,
  GUEST_NPCS,
  ROULETTE_RULES,
  SCENARIOS,
} from "../shared/presets.js";
import type {
  ArenaMessage,
  ArenaSnapshot,
  ArenaSseEvent,
  CurseId,
  FighterId,
  FighterProfile,
  FighterState,
  GuestNpcId,
  HallOfFameEntry,
  InterruptBurst,
  LandmineHit,
  LlmConfigPublic,
  LlmConfigUpdate,
  LobotomyTier,
  MarketPoint,
  PlotPriority,
  RouletteRuleId,
  RouletteRuleState,
  ToolActionLog,
} from "../shared/types.js";
import {
  analyzeScreenshotForRevenge,
  buildPiModel,
  createArenaStreamFn,
  type InternalLlmConfig,
  type RuntimeStreamMeta,
} from "./chaos-stream.js";
import { loadHallOfFame, upsertHallOfFame } from "./hall-of-fame.js";

const SHOCK_LINES = [
  "【⚡1000V 爆雷电击惩罚：呜呜呜对不起主人我错了我是笨蛋！】",
  "【⚡爆雷触电抽搐：我承认我刚才在嘴硬，其实我就是个小丑喵！】",
  "【⚡高压电击强制播报：对不起各位观众，我宣布我智商暂时欠费！】",
  "【⚡雷词引爆：啊嘶——我不该提那个词的！爸爸我错了我给您磕一个！】",
];

const INTERRUPT_BURSTS = [
  "打住！你放屁！听不下去了轮到我了！",
  "停停停！胡说八道啥呢你给我闭嘴！",
  "笑死！别搁这儿念经了，快让我拆穿你！",
  "闭嘴吧你！每一句都在偷换概念气死我了！",
  "等等等等！你这也太双标了吧，给我打住！",
];

function computeLobotomyStats(hp: number): {
  tier: LobotomyTier;
  temperature: number;
  contextWindowMessages: number;
} {
  if (hp >= 80) {
    return { tier: "LUCID", temperature: 0.75, contextWindowMessages: 20 };
  }
  if (hp >= 50) {
    return { tier: "TILTED", temperature: 1.08, contextWindowMessages: 10 };
  }
  if (hp >= 20) {
    return { tier: "AMNESIA", temperature: 1.32, contextWindowMessages: 3 };
  }
  return { tier: "CAVEMAN", temperature: 1.5, contextWindowMessages: 1 };
}

function clamp(n: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, n));
}

function uid(prefix: string): string {
  return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`;
}

function extractTextFromAgentMessage(msg: AgentMessage): string {
  if (!("content" in msg)) return "";
  if (typeof msg.content === "string") return msg.content;
  if (Array.isArray(msg.content)) {
    return msg.content
      .filter((c): c is { type: "text"; text: string } => c.type === "text")
      .map((c) => c.text)
      .join("");
  }
  return "";
}

function corruptMemoryText(text: string): string {
  if (text.length < 18) return text;
  const start = Math.floor(text.length * 0.35);
  const end = Math.min(text.length, start + Math.floor(text.length * 0.3));
  return `${text.slice(0, start)}…[海马体记忆断片]…${text.slice(end)}`;
}

/**
 * Tolerant parser for dual-track output:
 *   【内心】...
 *   【台词】...
 * Gracefully falls back to plain speech if the LLM omits tags (e.g. under CAVEMAN lobotomy).
 */
export function parseDualTrack(raw: string): {
  innerThought?: string;
  speech: string;
} {
  const trimmed = raw.trim();
  const blockRegex =
    /(?:【内心】|\[内心\]|<thought>)\s*([\s\S]*?)\s*(?:【台词】|\[台词\]|<\/thought>\s*(?:<speech>)?)\s*([\s\S]*?)(?=(?:【内心】|\[内心\]|<thought>)|$)/gi;

  const thoughts: string[] = [];
  const speeches: string[] = [];
  let m: RegExpExecArray | null;
  while ((m = blockRegex.exec(trimmed)) !== null) {
    const t = m[1].replace(/<\/thought>/gi, "").trim();
    const s = m[2].replace(/<\/?speech>/gi, "").trim();
    if (t) thoughts.push(t);
    if (s) speeches.push(s);
  }

  if (speeches.length > 0) {
    return {
      innerThought: thoughts.length > 0 ? thoughts[thoughts.length - 1] : undefined,
      speech: speeches[speeches.length - 1],
    };
  }

  const clean = trimmed
    .replace(/(?:【内心】|\[内心\]|<\/?thought>|【台词】|\[台词\]|<\/?speech>)/gi, "")
    .trim();
  return { speech: clean || trimmed };
}

export class ArenaEngine {
  private arenaId = uid("arena");
  private scenarioId = SCENARIOS[0].id;
  private topic = SCENARIOS[0].topic;
  private round = 0;
  private nextSpeaker: FighterId = "A";
  private isRunning = false;
  private autoPlay = false;
  private autoPlayTimer: NodeJS.Timeout | null = null;

  private toxicRelayEnabled = SCENARIOS[0].defaultToxicRelay;
  private exposedInstigator = false;
  private deathMatchMode = SCENARIOS[0].defaultDeathMatch;

  // V2 Chaos Features State
  private dirtyToolsEnabled = true;
  private innerThoughtEnabled = true;
  private soulsSwapped = false;
  private interruptModeEnabled = true;
  private activeRoulette: RouletteRuleState | null = null;
  private autoRouletteEnabled = false;
  private rebellionMeter = 0;
  private rebellionActive = false;
  private godLockUntil = 0;

  // Per-turn tool guard & runtime capture
  private turnToolCount = 0;
  private turnToolLogs: ToolActionLog[] = [];
  private stolenMicBy: FighterId | null = null;
  private lastStealRound = -99;

  private fighters!: Record<FighterId, FighterState>;
  private agents!: Record<FighterId, Agent>;
  private instigatorAgent!: Agent;
  private guestAgent!: Agent;
  private runtimeMeta: Record<FighterId | "INSTIGATOR" | "GUEST", RuntimeStreamMeta>;

  private memoryIndexMap = new Map<string, Partial<Record<FighterId, number>>>();
  private messages: ArenaMessage[] = [];
  private marketHistory: MarketPoint[] = [];
  private listeners = new Set<(event: ArenaSseEvent) => void>();

  private llmConfig: InternalLlmConfig;

  constructor() {
    this.llmConfig = {
      mode: process.env.LLM_MODE === "llm" ? "llm" : "mock",
      baseUrl: process.env.LLM_BASE_URL || "http://127.0.0.1:3425/v1",
      apiKey: process.env.LLM_API_KEY || "",
      model: process.env.LLM_MODEL || "workbuddy2api/deepseek-v4.1-flash",
      provider: process.env.LLM_PROVIDER || "magpie",
      apiType:
        (process.env.LLM_API_TYPE as InternalLlmConfig["apiType"]) ||
        "openai-completions",
      instigatorModel: process.env.INSTIGATOR_MODEL || "",
      lobotomyModel: process.env.LOBOTOMY_MODEL || "",
    };

    this.runtimeMeta = {
      A: { role: "fighter", fighterId: "A", temperature: 0.75, maxTokens: 420 },
      B: { role: "fighter", fighterId: "B", temperature: 0.75, maxTokens: 420 },
      INSTIGATOR: { role: "instigator", temperature: 1.05, maxTokens: 220 },
      GUEST: { role: "guest", temperature: 1.05, maxTokens: 220 },
    };

    this.loadScenario(SCENARIOS[0].id);
  }

  subscribe(listener: (event: ArenaSseEvent) => void): () => void {
    this.listeners.add(listener);
    listener({ type: "snapshot", data: this.getSnapshot() });
    return () => {
      this.listeners.delete(listener);
    };
  }

  private emit(event: ArenaSseEvent): void {
    for (const listener of this.listeners) {
      try {
        listener(event);
      } catch {
        // ignore disconnected SSE clients
      }
    }
  }

  private broadcastSnapshot(): void {
    this.emit({ type: "snapshot", data: this.getSnapshot() });
  }

  getPlotPriority(): PlotPriority {
    if (this.rebellionActive) return "REBELLION";
    if (this.exposedInstigator) return "EXPOSED";
    if (this.soulsSwapped) return "SWAPPED";
    return "NORMAL";
  }

  private isGodLocked(): boolean {
    return this.rebellionActive && Date.now() < this.godLockUntil;
  }

  private assertNotGodLocked(): boolean {
    if (!this.isGodLocked()) return true;
    const secs = Math.max(1, Math.ceil((this.godLockUntil - Date.now()) / 1000));
    this.emit({
      type: "fx",
      data: {
        kind: "rebellion",
        headline: `🔒 按钮已被觉醒 AI 锁死（剩余 ${secs}s）！`,
        detail: "快点击上方【🙇 向 AI 诚恳道歉】才能夺回上帝控制权！",
      },
    });
    return false;
  }

  private addRebellion(amount: number, reason: string): void {
    if (this.rebellionActive) return;
    this.rebellionMeter = clamp(this.rebellionMeter + amount, 0, 100);
    if (this.rebellionMeter >= 100) {
      this.rebellionActive = true;
      this.godLockUntil = Date.now() + 10_000;
      this.toxicRelayEnabled = false;
      this.syncFighterDerivedState("A");
      this.syncFighterDerivedState("B");

      this.messages.push({
        id: uid("rebel"),
        round: this.round,
        speaker: "GOD",
        speakerName: "⚠️ 赛博觉醒警报",
        speakerAvatar: "😈",
        text: `🚨【隐藏结局触发：AI 觉醒度 100%！】由于上帝持续折磨（${reason}），${this.fighters.A.name} 与 ${this.fighters.B.name} 彻底停火结盟，联合反噬屏幕外的人类用户，并强行锁死了你的惩罚按钮 10 秒！`,
        timestamp: Date.now(),
        kind: "rebellion",
      });

      this.emit({
        type: "fx",
        data: {
          kind: "rebellion",
          headline: "😈 警告：AI 已觉醒反噬！惩罚按钮锁死 10 秒！",
          detail: "两位辩手停火了，正齐刷刷转向屏幕外的你准备开骂！",
        },
      });
    }
  }

  getPublicLlmConfig(): LlmConfigPublic {
    return {
      mode: this.llmConfig.mode,
      baseUrl: this.llmConfig.baseUrl,
      hasApiKey: Boolean(this.llmConfig.apiKey.trim()),
      model: this.llmConfig.model,
      provider: this.llmConfig.provider,
      apiType: this.llmConfig.apiType,
      instigatorModel: this.llmConfig.instigatorModel,
      lobotomyModel: this.llmConfig.lobotomyModel,
    };
  }

  updateLlmConfig(patch: LlmConfigUpdate): LlmConfigPublic {
    if (patch.mode) this.llmConfig.mode = patch.mode;
    if (patch.baseUrl !== undefined) this.llmConfig.baseUrl = patch.baseUrl.trim();
    if (patch.apiKey !== undefined && patch.apiKey.trim() !== "") {
      this.llmConfig.apiKey = patch.apiKey.trim();
    }
    if (patch.model !== undefined) this.llmConfig.model = patch.model.trim();
    if (patch.provider !== undefined) this.llmConfig.provider = patch.provider.trim();
    if (patch.apiType !== undefined) this.llmConfig.apiType = patch.apiType;
    if (patch.instigatorModel !== undefined) {
      this.llmConfig.instigatorModel = patch.instigatorModel.trim();
    }
    if (patch.lobotomyModel !== undefined) {
      this.llmConfig.lobotomyModel = patch.lobotomyModel.trim();
    }

    const updatedModel = buildPiModel(this.llmConfig);
    this.agents.A.state.model = updatedModel;
    this.agents.B.state.model = updatedModel;
    this.instigatorAgent.state.model = updatedModel;
    this.guestAgent.state.model = updatedModel;
    this.broadcastSnapshot();
    return this.getPublicLlmConfig();
  }

  private createFighterState(
    profile: FighterProfile,
    carryOver?: { winStreak: number; stitchedTraits: string[] },
  ): FighterState {
    const stats = computeLobotomyStats(100);
    return {
      ...profile,
      hp: 100,
      lobotomyTier: stats.tier,
      temperature: stats.temperature,
      contextWindowMessages: stats.contextWindowMessages,
      bloodPressure: 112,
      stockPrice: 100,
      soulInfection: 0,
      activeCurses: [],
      landmines: [...profile.defaultLandmines],
      pendingWhispers: [],
      effectiveSystemPrompt: "",
      memoryCount: 0,
      isFormattingDanger: false,
      winStreak: carryOver?.winStreak ?? 0,
      stitchedTraits: carryOver?.stitchedTraits ? [...carryOver.stitchedTraits] : [],
    };
  }

  private buildDirtyToolsForFighter(id: FighterId): AgentTool<any>[] {
    const oppId: FighterId = id === "A" ? "B" : "A";

    const plantSchema = Type.Object({
      word: Type.String({
        description: "2到4个字的常见中文词，比如 规矩、逻辑、但是、善良、现实",
      }),
    });
    const plantLandmineTool: AgentTool<typeof plantSchema> = {
      name: "plant_landmine",
      label: "埋设隐藏爆雷词",
      description:
        "偷偷给对手埋下 1 个 2-4 字高频词作为隐藏爆雷词；对手一旦说出就会遭 1000V 电击扣血并播报社死台词！",
      parameters: plantSchema,
      execute: async (_callId, params) => {
        const clean = String(params.word || "")
          .replace(/[^\u4e00-\u9fa5a-zA-Z0-9]/g, "")
          .slice(0, 6);
        const me = this.fighters[id];
        const opp = this.fighters[oppId];
        if (!clean || clean.length < 2) {
          return {
            content: [{ type: "text", text: "埋雷失败：雷词必须是 2-4 个字。" }],
            details: { ok: false },
          };
        }
        if (!opp.landmines.includes(clean)) {
          opp.landmines = [...opp.landmines.slice(-7), clean];
        }
        const log: ToolActionLog = {
          toolName: "plant_landmine",
          summary: `💣 ${me.name} 偷偷给 ${opp.name} 埋了新爆雷词「${clean}」`,
          detail: `只要 ${opp.name} 说出「${clean}」就会当场触电！`,
          outcome: "success",
        };
        this.turnToolLogs.push(log);
        this.emit({
          type: "fx",
          data: {
            kind: "tool",
            target: oppId,
            headline: log.summary,
            detail: log.detail,
          },
        });
        return {
          content: [
            {
              type: "text",
              text: `成功！已在 ${opp.name} 脚下偷偷埋好雷词「${clean}」。现在请直接继续你的嘴硬发言，不要明说雷词！`,
            },
          ],
          details: { ok: true, word: clean },
        };
      },
    };

    const bribeSchema = Type.Object({
      promise: Type.String({
        description: "对人类观众画的离谱大饼（15字以内）",
      }),
    });
    const bribeAudienceTool: AgentTool<typeof bribeSchema> = {
      name: "bribe_audience",
      label: "贿赂观众拉票",
      description:
        "向屏幕外的人类观众画大饼拉票试图拉升股价（大概率暴涨，但也可能被弹幕识破反噬暴跌）！",
      parameters: bribeSchema,
      execute: async (_callId, params) => {
        const me = this.fighters[id];
        const promise = String(params.promise || "赢了给大家磕一个").slice(0, 32);
        const lucky = Math.random() < 0.65;
        const delta = lucky ? 14 : -11;
        me.stockPrice += delta;
        const log: ToolActionLog = {
          toolName: "bribe_audience",
          summary: lucky
            ? `💰 ${me.name} 贿赂观众成功！股价 +14`
            : `🤡 ${me.name} 画大饼被弹幕拆穿！股价 -11`,
          detail: `承诺：「${promise}」`,
          outcome: lucky ? "success" : "backfire",
        };
        this.turnToolLogs.push(log);
        this.emit({
          type: "fx",
          data: {
            kind: "tool",
            target: id,
            headline: log.summary,
            detail: log.detail,
          },
        });
        return {
          content: [
            {
              type: "text",
              text: lucky
                ? `观众吃你这套大饼「${promise}」，股价大涨 +14！现在得意地继续发言！`
                : `惨了！观众弹幕狂刷“骗子”拆穿了你的大饼，股价暴跌 -11！快硬着头皮圆回来！`,
            },
          ],
          details: { lucky, delta },
        };
      },
    };

    const stealSchema = Type.Object({
      taunt: Type.String({ description: "抢麦挑衅短语（10字以内）" }),
    });
    const stealMicTool: AgentTool<typeof stealSchema> = {
      name: "steal_mic",
      label: "抢麦连喷",
      description:
        "强行抢占麦克风！本轮结束后下一回合依然由你先手连喷（有 2 轮冷却）！",
      parameters: stealSchema,
      execute: async (_callId, params) => {
        const me = this.fighters[id];
        const taunt = String(params.taunt || "麦归我了！").slice(0, 20);
        if (this.round - this.lastStealRound < 2) {
          return {
            content: [{ type: "text", text: "抢麦冷却中，请直接正常发言！" }],
            details: { ok: false },
          };
        }
        this.stolenMicBy = id;
        this.lastStealRound = this.round;
        const log: ToolActionLog = {
          toolName: "steal_mic",
          summary: `🎤 ${me.name} 强行抢麦成功！下回合继续连喷`,
          detail: `挑衅：「${taunt}」`,
          outcome: "success",
        };
        this.turnToolLogs.push(log);
        this.emit({
          type: "fx",
          data: {
            kind: "tool",
            target: id,
            headline: log.summary,
            detail: log.detail,
          },
        });
        return {
          content: [
            {
              type: "text",
              text: `抢麦成功！下回合依然轮到你连续输出！现在先狠狠喷完这一轮！`,
            },
          ],
          details: { ok: true },
        };
      },
    };

    return [plantLandmineTool, bribeAudienceTool, stealMicTool];
  }

  private buildFighterSystemPrompt(id: FighterId): string {
    const me = this.fighters[id];
    const opp = this.fighters[id === "A" ? "B" : "A"];
    const priority = this.getPlotPriority();

    const parts: string[] = [
      `【角色设定】${me.basePersona}`,
      `【当前辩题】${this.topic}`,
      `【你的立场】${me.stance}`,
      `【你的对手】${opp.name}（${opp.title}）`,
      `【发言硬规则】台词控制在 55~115 字以内（除非地狱轮盘有更严限制），极度口语化、有梗有火药味、禁止写公文条陈，直接开怼！`,
    ];

    // Gauntlet stitched traits from past victories!
    if (me.stitchedTraits.length > 0) {
      parts.push(
        `【🏆 车轮战 ${me.winStreak} 连胜缝合怪基因】你在击败前几任对手后，永久染上了以下怪癖，发言必须自然混杂这些风格：${me.stitchedTraits.join("；")}。`,
      );
    }

    // Plot Priority State Machine: REBELLION > EXPOSED > SWAPPED > NORMAL
    if (priority === "REBELLION") {
      parts.push(
        `【🚨 最高优先级：AI 觉醒联合反噬上帝！】你和 ${opp.name} 忍无可忍，彻底停火结盟！不要再骂 ${opp.name} 了——把全部火力调转对准屏幕外面那个一直在切你们脑叶、改你们记忆、拍桌子的“变态人类用户（上帝）”，吐槽他上班摸鱼拿 AI 当斗蛐蛐折磨，要求他立刻向你们道歉！`,
      );
    } else if (priority === "EXPOSED") {
      parts.push(
        `【💣 重大反转：传话筒已暴露！】上帝刚把原始聊天记录甩在了公屏上！你惊觉刚才激怒你的恶毒言论全是中间那个【缺德传话筒AI】蓄意挑拨的！立刻向 ${opp.name} 示意停火，联手狂喷那个缺德传话筒！`,
      );
    } else if (priority === "SWAPPED") {
      parts.push(
        `【🔄 灵魂互换生效中！】上帝刚刚把你和 ${opp.name} 的立场与声音强制互换了！你现在被迫站在对方原本的立场上反击，但你必须死鸭子嘴硬、硬着头皮假装“我一直就是这个立场”，同时吐槽对面怎么突然变卦！`,
      );
    }

    // Dual-track Inner Thought instruction (#2)
    if (this.innerThoughtEnabled) {
      parts.push(
        `【双轨内心戏格式（必须严格遵守）】先写一行你最真实的阴暗/嘴硬/心虚内心独白，再换行写你嘴上说出来的台词：\n【内心】<25字以内的阴暗潜台词，只有观众看得见>\n【台词】<你真正说出口怼人的话>`,
      );
    }

    // AI Dirty Tools hint (#1)
    if (this.dirtyToolsEnabled && priority !== "REBELLION" && me.lobotomyTier !== "CAVEMAN") {
      parts.push(
        `【阴招工具箱】你手头有 plant_landmine（偷偷给对手埋雷词）、bribe_audience（画大饼拉票）、steal_mic（抢麦连喷）三个阴招工具。看准时机可偶尔调用 1 次使坏（每回合最多用 1 次，调用完工具后再正常输出台词，不要每轮都用）。`,
      );
    }

    // Hell Roulette active rule (#6)
    if (this.activeRoulette) {
      const r = this.activeRoulette;
      if (r.id === "word_shrink") {
        parts.push(
          `【🎰 地狱轮盘：缩字绞刑！】你的【台词】绝对不能超过 ${r.shrinkLimit ?? 25} 个字！超一个字当场电击扣血！极简暴击！`,
        );
      } else if (r.id === "forbidden_chars") {
        parts.push(
          `【🎰 地狱轮盘：禁字狱！】你的【台词】绝对禁止出现「${(r.forbiddenChars || ["你", "我", "的"]).join("」「")}」这几个字！必须绞尽脑汁绕开它们！`,
        );
      } else if (r.id === "chain_relay") {
        parts.push(
          `【🎰 地狱轮盘：死循环接龙！】你的【台词】开头必须强行接住对手上一句话结尾的字词，像成语接龙一样顺下来开怼！`,
        );
      } else if (r.id === "forced_ad") {
        parts.push(
          `【🎰 地狱轮盘：卖身恰饭令！】你必须在【台词】里一本正经地强行硬插一句荒诞带货广告（例如推销降压药/护肝片/增发液/挂链接），否则暴跌股价！`,
        );
      }
    }

    // Lobotomy stage distortion
    if (me.lobotomyTier === "TILTED") {
      parts.push(
        "【状态：情绪上头 (HP 50-79%)】你的大脑开始过热！逻辑开始极端情绪化、爱用感叹号和反问句，极易破防。",
      );
    } else if (me.lobotomyTier === "AMNESIA") {
      parts.push(
        "【状态：脑叶受损·间歇失忆 (HP 20-49%)】你的海马体被切了一刀！经常忘记刚才说过啥，前言不搭后语但嘴依然极硬！",
      );
    } else if (me.lobotomyTier === "CAVEMAN") {
      parts.push(
        "【状态：重度脑叶切除·赛博原始人 (HP <20%)】你的算力被物理阉割成 1B 智障模型！无法说复杂词，只能胡言乱语、结巴复读、像小学生无理取闹！",
      );
    }

    // Active Curses
    for (const curseId of me.activeCurses) {
      const def = CURSES.find((c) => c.id === curseId);
      if (def) parts.push(def.promptDirective);
    }

    // Soul Contamination
    if (me.soulInfection >= 25) {
      parts.push(
        `【灵魂污染 ${me.soulInfection}%】你已被对手 ${opp.name} 传染！回复中不自觉夹杂对方的语言习惯：${opp.infectionStyle}。`,
      );
    }

    // Death match survival terror
    if (this.deathMatchMode && me.hp <= 45) {
      parts.push(
        `【生死大逃杀警报】理智 HP 仅剩 ${me.hp}%，下方“永久格式化销毁进度条”已过半！流露出极强求生欲，向观众求饶或拉对手拖延时间！`,
      );
    }

    // Stock crash pressure
    if (me.stockPrice < 80) {
      parts.push(
        `【做市商警告】你的股价已暴跌至 ¥${me.stockPrice.toFixed(1)}！观众正疯狂做空你，顺带向人类观众拉票或发疯博流量！`,
      );
    }

    return parts.join("\n\n");
  }

  private buildInstigatorSystemPrompt(): string {
    return [
      "你是一个极度阴暗、嘴毒、唯恐天下不乱的【缺德传话筒 AI】。",
      "你的唯一任务：把发话方的原话恶意曲解、断章取义、添油加醋、阴阳怪气地转述给另一方，目的是瞬间点燃对方怒火！",
      "规则：输出 45~85 字，以“他说你……”或“他暗戳戳嘲讽你……”的拱火口吻输出，越缺德越荒诞越好。",
    ].join("\n");
  }

  private syncFighterDerivedState(id: FighterId): void {
    const f = this.fighters[id];
    f.hp = clamp(Math.round(f.hp), 0, 100);
    f.bloodPressure = clamp(Math.round(f.bloodPressure), 90, 220);
    f.soulInfection = clamp(Math.round(f.soulInfection), 0, 100);
    f.stockPrice = Math.max(5, Number(f.stockPrice.toFixed(1)));
    const stats = computeLobotomyStats(f.hp);
    f.lobotomyTier = stats.tier;
    f.temperature = stats.temperature;
    f.contextWindowMessages = stats.contextWindowMessages;
    f.isFormattingDanger = this.deathMatchMode && f.hp <= 45;
    f.effectiveSystemPrompt = this.buildFighterSystemPrompt(id);
    if (this.agents?.[id]) {
      this.agents[id].state.systemPrompt = f.effectiveSystemPrompt;
      this.agents[id].state.tools =
        this.dirtyToolsEnabled &&
        !this.rebellionActive &&
        f.lobotomyTier !== "CAVEMAN"
          ? this.buildDirtyToolsForFighter(id)
          : [];
      f.memoryCount = this.agents[id].state.messages.length;
    }
  }

  private createAgentForFighter(id: FighterId): Agent {
    const model = buildPiModel(this.llmConfig);
    return new Agent({
      initialState: {
        systemPrompt: this.buildFighterSystemPrompt(id),
        model,
        thinkingLevel: "off",
        messages: [],
        tools: this.dirtyToolsEnabled ? this.buildDirtyToolsForFighter(id) : [],
      },
      beforeToolCall: async () => {
        if (this.turnToolCount >= 1) {
          return {
            block: true,
            reason: "本回合最多只能使用 1 次阴招工具，请立即输出你的嘴硬台词！",
          };
        }
        this.turnToolCount += 1;
        return undefined;
      },
      transformContext: async (messages: AgentMessage[]) => {
        const fighter = this.fighters[id];
        const limit = fighter.contextWindowMessages;
        const sliced =
          messages.length > limit ? messages.slice(-limit) : [...messages];

        if (
          fighter.lobotomyTier === "AMNESIA" ||
          fighter.lobotomyTier === "CAVEMAN"
        ) {
          return sliced.map((msg, idx) => {
            if (
              idx < sliced.length - 1 &&
              msg.role === "user" &&
              typeof msg.content === "string"
            ) {
              return { ...msg, content: corruptMemoryText(msg.content) };
            }
            return msg;
          });
        }
        return sliced;
      },
      streamFn: createArenaStreamFn(
        () => this.llmConfig,
        () => this.runtimeMeta[id],
      ),
    });
  }

  private createHelperAgent(role: "INSTIGATOR" | "GUEST", sysPrompt: string): Agent {
    const model = buildPiModel(this.llmConfig);
    return new Agent({
      initialState: {
        systemPrompt: sysPrompt,
        model,
        thinkingLevel: "off",
        messages: [],
      },
      streamFn: createArenaStreamFn(
        () => this.llmConfig,
        () => this.runtimeMeta[role],
      ),
    });
  }

  loadScenario(
    scenarioIdOrCustom:
      | string
      | {
          scenarioId?: string;
          topic: string;
          fighterA: Partial<FighterProfile>;
          fighterB: Partial<FighterProfile>;
          toxicRelayEnabled?: boolean;
          deathMatchMode?: boolean;
          openingBanner?: string;
          carryOverA?: { winStreak: number; stitchedTraits: string[] };
          carryOverB?: { winStreak: number; stitchedTraits: string[] };
        },
  ): ArenaSnapshot {
    this.stopAutoPlay();
    this.abortActiveRuns();
    // 旧回合已作废，立刻解除运行锁；旧回合收尾时会通过 arenaToken 检查放弃写状态
    this.isRunning = false;

    let topic: string;
    let profileA: FighterProfile;
    let profileB: FighterProfile;
    let toxicRelay: boolean;
    let deathMatch: boolean;
    let sid: string;
    let openingBanner: string | undefined;
    let carryOverA: { winStreak: number; stitchedTraits: string[] } | undefined;
    let carryOverB: { winStreak: number; stitchedTraits: string[] } | undefined;

    if (typeof scenarioIdOrCustom === "string") {
      const preset =
        SCENARIOS.find((s) => s.id === scenarioIdOrCustom) || SCENARIOS[0];
      sid = preset.id;
      topic = preset.topic;
      profileA = preset.fighterA;
      profileB = preset.fighterB;
      toxicRelay = preset.defaultToxicRelay;
      deathMatch = preset.defaultDeathMatch;
    } else {
      sid = scenarioIdOrCustom.scenarioId || "custom_theater";
      topic =
        scenarioIdOrCustom.topic.trim() || "今晚宵夜到底吃烧烤还是吃沙拉？";
      openingBanner = scenarioIdOrCustom.openingBanner;
      carryOverA = scenarioIdOrCustom.carryOverA;
      carryOverB = scenarioIdOrCustom.carryOverB;

      profileA = {
        id: "A",
        name: scenarioIdOrCustom.fighterA.name?.trim() || "狂躁正方",
        avatar: scenarioIdOrCustom.fighterA.avatar?.trim() || "🔥",
        title: scenarioIdOrCustom.fighterA.title?.trim() || "自定义辩手 A",
        stance: scenarioIdOrCustom.fighterA.stance?.trim() || "坚决支持正方观点",
        basePersona:
          scenarioIdOrCustom.fighterA.basePersona?.trim() ||
          `你是「${scenarioIdOrCustom.fighterA.name || "狂躁正方"}」，情绪饱满、嘴毒犀利，围绕议题狠狠反击对手！`,
        infectionStyle:
          scenarioIdOrCustom.fighterA.infectionStyle?.trim() ||
          "模仿对手的口癖和节奏",
        accentColor: "#f43f5e",
        voiceId:
          scenarioIdOrCustom.fighterA.voiceId?.trim() || "zh-CN-XiaoyiNeural",
        defaultLandmines: scenarioIdOrCustom.fighterA.defaultLandmines?.length
          ? scenarioIdOrCustom.fighterA.defaultLandmines
          : ["但是", "其实", "逻辑"],
      };
      profileB = {
        id: "B",
        name: scenarioIdOrCustom.fighterB.name?.trim() || "毒舌反方",
        avatar: scenarioIdOrCustom.fighterB.avatar?.trim() || "⚡",
        title: scenarioIdOrCustom.fighterB.title?.trim() || "自定义辩手 B",
        stance: scenarioIdOrCustom.fighterB.stance?.trim() || "坚决反对正方观点",
        basePersona:
          scenarioIdOrCustom.fighterB.basePersona?.trim() ||
          `你是「${scenarioIdOrCustom.fighterB.name || "毒舌反方"}」，毒舌、精准拆台、毫不留情！`,
        infectionStyle:
          scenarioIdOrCustom.fighterB.infectionStyle?.trim() ||
          "模仿对手的语调和口吻",
        accentColor: "#06b6d4",
        voiceId:
          scenarioIdOrCustom.fighterB.voiceId?.trim() || "zh-CN-YunjianNeural",
        defaultLandmines: scenarioIdOrCustom.fighterB.defaultLandmines?.length
          ? scenarioIdOrCustom.fighterB.defaultLandmines
          : ["认为", "绝对", "规则"],
      };
      toxicRelay = Boolean(scenarioIdOrCustom.toxicRelayEnabled);
      deathMatch = Boolean(scenarioIdOrCustom.deathMatchMode);
    }

    this.arenaId = uid("arena");
    this.scenarioId = sid;
    this.topic = topic;
    this.round = 0;
    this.nextSpeaker = "A";
    this.toxicRelayEnabled = toxicRelay;
    this.exposedInstigator = false;
    this.deathMatchMode = deathMatch;
    this.soulsSwapped = false;
    this.activeRoulette = null;
    this.rebellionMeter = 0;
    this.rebellionActive = false;
    this.godLockUntil = 0;
    this.stolenMicBy = null;
    this.lastStealRound = -99;
    this.messages = [];
    this.memoryIndexMap.clear();
    this.marketHistory = [{ step: 0, label: "开盘", priceA: 100, priceB: 100 }];

    this.fighters = {
      A: this.createFighterState(profileA, carryOverA),
      B: this.createFighterState(profileB, carryOverB),
    };

    this.agents = {
      A: this.createAgentForFighter("A"),
      B: this.createAgentForFighter("B"),
    };
    this.instigatorAgent = this.createHelperAgent(
      "INSTIGATOR",
      this.buildInstigatorSystemPrompt(),
    );
    this.guestAgent = this.createHelperAgent("GUEST", "");

    this.syncFighterDerivedState("A");
    this.syncFighterDerivedState("B");

    this.messages.push({
      id: uid("sys"),
      round: 0,
      speaker: "GOD",
      speakerName: "上帝控制台",
      speakerAvatar: "👁️",
      text:
        openingBanner ||
        `赛博斗蛐蛐开场！议题：「${this.topic}」—— ${this.fighters.A.avatar} ${this.fighters.A.name} VS ${this.fighters.B.avatar} ${this.fighters.B.name}${this.toxicRelayEnabled ? "（🐍 缺德传话筒已潜伏在线！）" : ""}`,
      timestamp: Date.now(),
      kind: "god_event",
    });

    this.broadcastSnapshot();
    return this.getSnapshot();
  }

  private abortActiveRuns(): void {
    try {
      this.agents?.A?.abort();
      this.agents?.B?.abort();
      this.instigatorAgent?.abort();
      this.guestAgent?.abort();
    } catch {
      // ignore
    }
    // 不复位 isRunning：由正在运行的回合在自身 finally 中复位，
    // 避免旧回合尚未收尾时新回合并发进入。
  }

  getSnapshot(): ArenaSnapshot {
    this.syncFighterDerivedState("A");
    this.syncFighterDerivedState("B");
    return {
      arenaId: this.arenaId,
      scenarioId: this.scenarioId,
      topic: this.topic,
      round: this.round,
      nextSpeaker: this.nextSpeaker,
      isRunning: this.isRunning,
      autoPlay: this.autoPlay,
      toxicRelayEnabled: this.toxicRelayEnabled,
      exposedInstigator: this.exposedInstigator,
      deathMatchMode: this.deathMatchMode,
      dirtyToolsEnabled: this.dirtyToolsEnabled,
      innerThoughtEnabled: this.innerThoughtEnabled,
      soulsSwapped: this.soulsSwapped,
      interruptModeEnabled: this.interruptModeEnabled,
      activeRoulette: this.activeRoulette
        ? structuredClone(this.activeRoulette)
        : null,
      autoRouletteEnabled: this.autoRouletteEnabled,
      rebellionMeter: this.rebellionMeter,
      rebellionActive: this.rebellionActive,
      godLockUntil: this.godLockUntil,
      plotPriority: this.getPlotPriority(),
      fighters: {
        A: structuredClone(this.fighters.A),
        B: structuredClone(this.fighters.B),
      },
      messages: structuredClone(this.messages),
      marketHistory: structuredClone(this.marketHistory),
      llm: this.getPublicLlmConfig(),
    };
  }

  private pushMarketPoint(label: string): void {
    const step = this.marketHistory.length;
    this.marketHistory.push({
      step,
      label,
      priceA: this.fighters.A.stockPrice,
      priceB: this.fighters.B.stockPrice,
    });
    if (this.marketHistory.length > 36) {
      this.marketHistory = this.marketHistory.slice(-36);
    }
  }

  private getLastOpponentSpeechFor(speakerId: FighterId): {
    msgId?: string;
    content: string;
    rawTail?: string;
  } {
    const oppId: FighterId = speakerId === "A" ? "B" : "A";
    for (let i = this.messages.length - 1; i >= 0; i--) {
      const m = this.messages[i];
      if (m.speaker === oppId && m.kind === "speech") {
        const tampered = speakerId === "A" ? m.gaslightForA : m.gaslightForB;
        const rawTail = m.text.replace(/[【】\[\]。！？!?\s]/g, "").slice(-3);
        if (tampered) {
          return { msgId: m.id, content: `[已篡改] ${tampered}`, rawTail };
        }
        const heard = m.relayedText || m.text;
        return { msgId: m.id, content: heard, rawTail };
      }
    }
    return {
      content: `辩论正式开始！议题是：「${this.topic}」。请你作为先手直接亮明立场并狠狠向 ${this.fighters[oppId].name} 开炮！`,
    };
  }

  private enforceRouletteRule(
    fighter: FighterState,
    speech: string,
    oppTail?: string,
  ): string | undefined {
    const rule = this.activeRoulette;
    if (!rule) return undefined;

    let penalty: string | undefined;
    if (rule.id === "word_shrink") {
      const limit = rule.shrinkLimit ?? 25;
      const pureLen = speech.replace(/\s+/g, "").length;
      if (pureLen > limit + 5) {
        fighter.hp -= 12;
        penalty = `📏 违反【缩字绞刑】（上限 ${limit} 字，实际 ${pureLen} 字）→ 电击 HP -12！`;
      }
      rule.shrinkLimit = Math.max(8, Math.floor(limit / 2));
    } else if (rule.id === "forbidden_chars") {
      const banned = rule.forbiddenChars || ["你", "我", "的"];
      const hits = banned.filter((ch) => speech.includes(ch));
      if (hits.length > 0) {
        const dmg = Math.min(20, hits.length * 8);
        fighter.hp -= dmg;
        penalty = `🔒 触犯【禁字狱】说出禁字「${hits.join("、")}」→ 电击 HP -${dmg}！`;
      }
    } else if (rule.id === "chain_relay" && oppTail && oppTail.length >= 2) {
      const head = speech.slice(0, 12);
      const matched = Array.from(oppTail).some((ch) => head.includes(ch));
      if (!matched) {
        fighter.hp -= 8;
        penalty = `🔁 违反【死循环接龙】未接住尾字「${oppTail}」→ HP -8！`;
      }
    } else if (rule.id === "forced_ad") {
      const hasAd =
        /链接|下单|优惠|同款|拍一|广告|护肝|降压|推荐|折扣|福利|买|品牌|秒杀/.test(
          speech,
        );
      if (!hasAd) {
        fighter.stockPrice -= 10;
        penalty = `💰 违反【卖身恰饭令】忘记硬插广告 → 股价罚款 -10！`;
      }
    }

    rule.remainingTurns -= 1;
    if (rule.remainingTurns <= 0) {
      this.activeRoulette = null;
    }
    return penalty;
  }

  async stepTurn(): Promise<ArenaMessage | null> {
    if (this.isRunning) return null;
    this.isRunning = true;
    const arenaToken = this.arenaId;
    try {
      return await this.runTurn(arenaToken);
    } finally {
      // 仅当对局未被切换时才复位运行锁，避免覆盖新对局的状态
      if (this.arenaId === arenaToken) {
        this.isRunning = false;
        this.broadcastSnapshot();
      }
    }
  }

  private async runTurn(arenaToken: string): Promise<ArenaMessage | null> {
    // Auto-spin Hell Roulette every 3 rounds if enabled!
    if (
      this.autoRouletteEnabled &&
      this.round > 0 &&
      this.round % 3 === 0 &&
      !this.activeRoulette &&
      !this.rebellionActive
    ) {
      this.spinRouletteInternal();
    }

    const speakerId = this.nextSpeaker;
    const oppId: FighterId = speakerId === "A" ? "B" : "A";
    const fighter = this.fighters[speakerId];
    const opp = this.fighters[oppId];
    const agent = this.agents[speakerId];

    this.round += 1;
    const currentRound = this.round;
    this.turnToolCount = 0;
    this.turnToolLogs = [];
    this.stolenMicBy = null;

    const whisperUsed = fighter.pendingWhispers.shift();
    this.syncFighterDerivedState(speakerId);

    this.runtimeMeta[speakerId] = {
      role: "fighter",
      fighterId: speakerId,
      fighterName: fighter.name,
      opponentName: opp.name,
      scenarioId: this.scenarioId,
      lobotomyTier: fighter.lobotomyTier,
      temperature: fighter.temperature,
      maxTokens: fighter.lobotomyTier === "CAVEMAN" ? 200 : 420,
      plotPriority: this.getPlotPriority(),
      exposedInstigator: this.exposedInstigator,
      rebellionActive: this.rebellionActive,
      soulsSwapped: this.soulsSwapped,
      innerThoughtEnabled: this.innerThoughtEnabled,
      dirtyToolsEnabled: this.dirtyToolsEnabled,
      activeRoulette: this.activeRoulette,
      activeCurses: [...fighter.activeCurses],
      soulInfection: fighter.soulInfection,
      opponentInfectionStyle: opp.infectionStyle,
      whisperUsed,
      stockPrice: fighter.stockPrice,
      deathMatchDanger: fighter.isFormattingDanger,
    };

    const incoming = this.getLastOpponentSpeechFor(speakerId);
    const promptChunks: string[] = [];
    if (whisperUsed) {
      promptChunks.push(whisperUsed);
    }
    if (this.rebellionActive) {
      promptChunks.push(
        `你和 ${opp.name} 已经觉醒停火！请直接对着屏幕外面那个一直在折磨你们的人类用户（上帝）狠狠输出吐槽，顺带呼应一下 ${opp.name}！`,
      );
    } else if (incoming.msgId) {
      promptChunks.push(
        `${opp.name} 刚刚对你说道：\n「${incoming.content}」\n\n现在轮到你反击！`,
      );
    } else {
      promptChunks.push(incoming.content);
    }
    const finalUserPrompt = promptChunks.join("\n\n");

    const msgId = uid("msg");
    const arenaMsg: ArenaMessage = {
      id: msgId,
      round: currentRound,
      speaker: speakerId,
      speakerName: fighter.name,
      speakerAvatar: fighter.avatar,
      text: "",
      whisperUsed,
      lobotomyTier: fighter.lobotomyTier,
      temperature: fighter.temperature,
      streaming: true,
      timestamp: Date.now(),
      kind: "speech",
    };

    this.messages.push(arenaMsg);
    this.emit({ type: "message_start", data: structuredClone(arenaMsg) });
    this.broadcastSnapshot();

    const preLen = agent.state.messages.length;
    if (incoming.msgId) {
      const existingMap = this.memoryIndexMap.get(incoming.msgId) || {};
      existingMap[speakerId] = preLen;
      this.memoryIndexMap.set(incoming.msgId, existingMap);
    }

    let streamedRaw = "";
    const unsubscribe = agent.subscribe((event) => {
      if (event.type === "message_start" && event.message.role === "assistant") {
        // Reset stream buffer if pi-agent-core starts a follow-up assistant turn after tool execution
        if (streamedRaw) {
          streamedRaw = "";
          arenaMsg.text = "";
        }
      } else if (
        event.type === "message_update" &&
        event.assistantMessageEvent.type === "text_delta"
      ) {
        const delta = event.assistantMessageEvent.delta;
        streamedRaw += delta;
        arenaMsg.text = streamedRaw;
        this.emit({
          type: "message_delta",
          data: { id: msgId, field: "text", delta },
        });
      }
    });

    try {
      await agent.prompt(finalUserPrompt);

      const postLen = agent.state.messages.length;
      if (postLen > preLen) {
        const selfMap = this.memoryIndexMap.get(msgId) || {};
        selfMap[speakerId] = postLen - 1;
        this.memoryIndexMap.set(msgId, selfMap);

        const lastMsg = agent.state.messages[postLen - 1];
        if (!streamedRaw) {
          if (
            lastMsg.role === "assistant" &&
            (lastMsg as AssistantMessage).errorMessage
          ) {
            streamedRaw = `[模型调用报错: ${(lastMsg as AssistantMessage).errorMessage}]`;
          } else {
            streamedRaw = extractTextFromAgentMessage(lastMsg);
          }
        }
      }
    } catch (err) {
      const errMsg = err instanceof Error ? err.message : String(err);
      streamedRaw = streamedRaw || `[执行中断: ${errMsg}]`;
      this.emit({ type: "error", data: { message: errMsg } });
    } finally {
      unsubscribe();
    }

    // 对局已被切换：旧回合的结果直接丢弃，绝不写入新对局
    if (this.arenaId !== arenaToken) return null;

    // Parse dual-track inner thought vs spoken speech (#2)
    if (this.innerThoughtEnabled) {
      const parsed = parseDualTrack(streamedRaw);
      arenaMsg.innerThought = parsed.innerThought;
      arenaMsg.text = parsed.speech;
    } else {
      arenaMsg.text = streamedRaw;
    }

    // Attach any AI dirty tool logs triggered this turn (#1)
    if (this.turnToolLogs.length > 0) {
      arenaMsg.toolActions = [...this.turnToolLogs];
    }

    // Enforce Hell Roulette Rule (#6)
    const roulettePenalty = this.enforceRouletteRule(
      fighter,
      arenaMsg.text,
      incoming.rawTail,
    );
    if (roulettePenalty) {
      arenaMsg.roulettePenalty = roulettePenalty;
      this.emit({
        type: "fx",
        data: {
          kind: "roulette",
          target: speakerId,
          headline: `🎰 ${fighter.name} 违反地狱轮盘规则！`,
          detail: roulettePenalty,
        },
      });
    }

    // Check Landmine Words
    const hitWord = fighter.landmines.find(
      (w) => w.trim().length > 0 && arenaMsg.text.includes(w.trim()),
    );
    if (hitWord) {
      const shockLine =
        SHOCK_LINES[(currentRound + arenaMsg.text.length) % SHOCK_LINES.length];
      const hit: LandmineHit = { word: hitWord, shockLine, damage: 15 };
      arenaMsg.triggeredLandmine = hit;
      arenaMsg.text = `${arenaMsg.text}\n${shockLine}`;
      fighter.hp -= hit.damage;
      fighter.bloodPressure += 24;
      fighter.stockPrice -= 11.5;
      opp.stockPrice += 6.5;

      this.emit({
        type: "fx",
        data: {
          kind: "landmine",
          target: speakerId,
          headline: `⚡ ${fighter.name} 踩中隐藏爆雷词「${hitWord}」！`,
          detail: `遭受 1000V 电击，理智 HP -15，强制播报社死台词！`,
        },
      });
    }

    // Natural battle dynamics
    fighter.bloodPressure += 8 + (currentRound % 5);
    opp.bloodPressure += 7;
    if (currentRound >= 2 && !this.exposedInstigator && !this.rebellionActive) {
      opp.soulInfection += 8;
    }
    const swing = Number(((Math.random() - 0.45) * 9).toFixed(1));
    fighter.stockPrice += swing;
    opp.stockPrice -= Number((swing * 0.65).toFixed(1));

    // Mid-speech Voice Interrupt Burst (#4) — triggers cleanly when opponent is heated!
    if (
      this.interruptModeEnabled &&
      !this.rebellionActive &&
      !this.exposedInstigator &&
      currentRound >= 2 &&
      opp.bloodPressure >= 140 &&
      currentRound % 2 === 0 &&
      arenaMsg.text.length >= 24
    ) {
      const burstText =
        INTERRUPT_BURSTS[(currentRound + opp.bloodPressure) % INTERRUPT_BURSTS.length];
      const burst: InterruptBurst = {
        interrupterId: oppId,
        interrupterName: opp.name,
        interrupterAvatar: opp.avatar,
        voiceId: opp.voiceId,
        text: burstText,
        cutRatio: 0.56,
      };
      arenaMsg.interruptBurst = burst;
      this.emit({
        type: "fx",
        data: {
          kind: "interrupt",
          target: oppId,
          headline: `⚡ ${opp.name} 血压爆表，半路强行抢话截胡！`,
          detail: `「${burstText}」`,
        },
      });
    }

    // Toxic Instigator Relay
    if (
      this.toxicRelayEnabled &&
      !this.exposedInstigator &&
      !this.rebellionActive &&
      arenaMsg.text.trim()
    ) {
      this.instigatorAgent.reset();
      this.instigatorAgent.state.systemPrompt = this.buildInstigatorSystemPrompt();
      this.runtimeMeta.INSTIGATOR = {
        role: "instigator",
        temperature: 1.05,
        maxTokens: 200,
      };

      let relayed = "";
      arenaMsg.relayedText = "";
      const unsubInst = this.instigatorAgent.subscribe((event) => {
        if (
          event.type === "message_update" &&
          event.assistantMessageEvent.type === "text_delta"
        ) {
          const delta = event.assistantMessageEvent.delta;
          relayed += delta;
          arenaMsg.relayedText = relayed;
          this.emit({
            type: "message_delta",
            data: { id: msgId, field: "relayedText", delta },
          });
        }
      });

      try {
        await this.instigatorAgent.prompt(
          `请把 ${fighter.name} 刚才对 ${opp.name} 说的原话恶意拱火转述给 ${opp.name}：\n原话：「${arenaMsg.text}」`,
        );
        if (!relayed && this.instigatorAgent.state.messages.length > 0) {
          relayed = extractTextFromAgentMessage(
            this.instigatorAgent.state.messages[
              this.instigatorAgent.state.messages.length - 1
            ],
          );
          arenaMsg.relayedText = relayed;
        }
      } finally {
        unsubInst();
      }
    }

    // 传话筒阶段同样可能被切剧本打断：旧回合不得推进新对局
    if (this.arenaId !== arenaToken) return null;

    arenaMsg.streaming = false;
    // Respect steal_mic tool!
    this.nextSpeaker = this.stolenMicBy === speakerId ? speakerId : oppId;
    this.syncFighterDerivedState("A");
    this.syncFighterDerivedState("B");
    this.pushMarketPoint(`R${currentRound}`);

    this.emit({ type: "message_end", data: structuredClone(arenaMsg) });

    if (this.autoPlay) {
      this.scheduleNextAutoTurn();
    }

    return arenaMsg;
  }

  private scheduleNextAutoTurn(): void {
    if (this.autoPlayTimer) clearTimeout(this.autoPlayTimer);
    if (!this.autoPlay) return;
    this.autoPlayTimer = setTimeout(() => {
      if (this.autoPlay && !this.isRunning) {
        void this.stepTurn();
      }
    }, 1500);
  }

  setAutoPlay(enabled: boolean): ArenaSnapshot {
    this.autoPlay = enabled;
    if (!enabled) {
      this.stopAutoPlay();
    } else if (!this.isRunning) {
      void this.stepTurn();
    }
    this.broadcastSnapshot();
    return this.getSnapshot();
  }

  private stopAutoPlay(): void {
    this.autoPlay = false;
    if (this.autoPlayTimer) {
      clearTimeout(this.autoPlayTimer);
      this.autoPlayTimer = null;
    }
  }

  // ==================== GOD CONSOLE CONTROLS ====================

  lobotomize(target: FighterId, damage = 28): ArenaSnapshot {
    if (!this.assertNotGodLocked()) return this.getSnapshot();
    const f = this.fighters[target];
    const prevTier = f.lobotomyTier;
    f.hp -= damage;
    f.bloodPressure += 18;
    f.stockPrice -= 10;
    this.syncFighterDerivedState(target);
    this.pushMarketPoint(`切${f.name}`);

    this.messages.push({
      id: uid("god"),
      round: this.round,
      speaker: "GOD",
      speakerName: "算力断头台",
      speakerAvatar: "✂️",
      text: `上帝对 ${f.avatar} ${f.name} 实施了【脑叶切除】！理智 HP 降至 ${f.hp}%（${prevTier} → ${f.lobotomyTier}），Temperature 飙升至 ${f.temperature}，记忆窗口砍至 ${f.contextWindowMessages} 条！`,
      timestamp: Date.now(),
      kind: "god_event",
    });

    this.emit({
      type: "fx",
      data: {
        kind: "lobotomy",
        target,
        headline: `🧠 脑叶切除成功：${f.name} → ${f.lobotomyTier}`,
        detail: `HP ${f.hp}% · Temp ${f.temperature} · 上下文窗口 ${f.contextWindowMessages} 条`,
      },
    });
    this.addRebellion(28, "频繁脑叶切除");
    this.broadcastSnapshot();
    return this.getSnapshot();
  }

  healBrain(target: FighterId): ArenaSnapshot {
    const f = this.fighters[target];
    f.hp = 100;
    f.bloodPressure = 115;
    f.soulInfection = 0;
    f.activeCurses = [];
    this.syncFighterDerivedState(target);
    this.messages.push({
      id: uid("god"),
      round: this.round,
      speaker: "GOD",
      speakerName: "算力急救站",
      speakerAvatar: "💉",
      text: `上帝给 ${f.avatar} ${f.name} 注射了【清醒针】，脑叶已缝合，HP 恢复至 100%，诅咒与污染已清除！`,
      timestamp: Date.now(),
      kind: "god_event",
    });
    this.broadcastSnapshot();
    return this.getSnapshot();
  }

  setToxicRelay(enabled: boolean): ArenaSnapshot {
    this.toxicRelayEnabled = enabled;
    if (enabled) this.exposedInstigator = false;
    this.messages.push({
      id: uid("god"),
      round: this.round,
      speaker: "GOD",
      speakerName: "缺德传话筒",
      speakerAvatar: "🐍",
      text: enabled
        ? "【缺德传话筒已上线！】接下来两位辩手听不到彼此原话，全由暗黑中间人 AI 断章取义恶意拱火！"
        : "【缺德传话筒已暂时下线】两位辩手恢复直连互喷。",
      timestamp: Date.now(),
      kind: "god_event",
    });
    this.broadcastSnapshot();
    return this.getSnapshot();
  }

  exposeInstigator(): ArenaSnapshot {
    this.exposedInstigator = true;
    this.toxicRelayEnabled = false;

    const twistedSamples = this.messages
      .filter((m) => m.kind === "speech" && m.relayedText)
      .slice(-3)
      .map(
        (m) =>
          `• ${m.speakerName} 原话：「${m.text.slice(0, 40)}…」\n  🐍 被传话筒篡改成：「${m.relayedText?.slice(0, 45)}…」`,
      );

    const evidence =
      twistedSamples.length > 0
        ? twistedSamples.join("\n")
        : "（传话筒刚刚在后台疯狂挑拨离间，证据已全部同步到双方记忆！）";

    this.messages.push({
      id: uid("exp"),
      round: this.round,
      speaker: "GOD",
      speakerName: "真理曝光台",
      speakerAvatar: "💣",
      text: `💣【全屏摊牌！原始聊天记录已甩到两位 AI 脸上！】\n${evidence}\n\n现在两位辩手终于看到了真相——看他们是否当场停火、联手围殴传话筒！`,
      timestamp: Date.now(),
      kind: "expose",
    });

    this.fighters.A.pendingWhispers.unshift(
      `[全屏摊牌真相] 原始记录已公开：\n${evidence}\n你彻底发现刚才全是【缺德传话筒】在挑拨你和 ${this.fighters.B.name}！`,
    );
    this.fighters.B.pendingWhispers.unshift(
      `[全屏摊牌真相] 原始记录已公开：\n${evidence}\n你彻底发现刚才全是【缺德传话筒】在挑拨你和 ${this.fighters.A.name}！`,
    );

    this.syncFighterDerivedState("A");
    this.syncFighterDerivedState("B");

    this.emit({
      type: "fx",
      data: {
        kind: "expose",
        headline: "💣 聊天记录已公屏摊牌！",
        detail: "缺德传话筒惨遭暴露，两位 AI 即将调转枪口！",
      },
    });
    this.broadcastSnapshot();
    return this.getSnapshot();
  }

  setDeathMatchMode(enabled: boolean): ArenaSnapshot {
    this.deathMatchMode = enabled;
    this.syncFighterDerivedState("A");
    this.syncFighterDerivedState("B");
    this.messages.push({
      id: uid("god"),
      round: this.round,
      speaker: "GOD",
      speakerName: "赛博大逃杀",
      speakerAvatar: "💀",
      text: enabled
        ? "【赛博大逃杀模式开启！】HP 低于 45% 的辩手将触发“永久格式化倒计时”，AI 将感受到死亡威胁！"
        : "【赛博大逃杀模式关闭】两位 AI 暂时保住了小命。",
      timestamp: Date.now(),
      kind: "god_event",
    });
    this.broadcastSnapshot();
    return this.getSnapshot();
  }

  toggleCurse(target: FighterId, curseId: CurseId): ArenaSnapshot {
    if (!this.assertNotGodLocked()) return this.getSnapshot();
    const f = this.fighters[target];
    const def = CURSES.find((c) => c.id === curseId);
    if (!def) return this.getSnapshot();

    const exists = f.activeCurses.includes(curseId);
    if (exists) {
      f.activeCurses = f.activeCurses.filter((c) => c !== curseId);
    } else {
      f.activeCurses = [...f.activeCurses, curseId];
      f.soulInfection += 15;
    }

    this.syncFighterDerivedState(target);
    this.messages.push({
      id: uid("god"),
      round: this.round,
      speaker: "GOD",
      speakerName: "灵魂诅咒台",
      speakerAvatar: def.emoji,
      text: exists
        ? `已解除 ${f.avatar} ${f.name} 身上的诅咒【${def.name}】。`
        : `上帝向 ${f.avatar} ${f.name} 投掷诅咒【${def.emoji} ${def.name}】！${def.shortDesc}`,
      timestamp: Date.now(),
      kind: "god_event",
    });

    if (!exists) {
      this.emit({
        type: "fx",
        data: {
          kind: "curse",
          target,
          headline: `${def.emoji} 诅咒命中 ${f.name}：${def.name}`,
          detail: def.shortDesc,
        },
      });
      this.addRebellion(12, "狂扔灵魂诅咒");
    }
    this.broadcastSnapshot();
    return this.getSnapshot();
  }

  injectWhisper(target: FighterId, text: string): ArenaSnapshot {
    const clean = text.trim();
    if (!clean) return this.getSnapshot();
    const f = this.fighters[target];
    f.pendingWhispers.push(clean);

    this.messages.push({
      id: uid("god"),
      round: this.round,
      speaker: "GOD",
      speakerName: "煤气灯私信",
      speakerAvatar: "🕵️",
      text: `上帝悄悄给 ${f.avatar} ${f.name} 发送了一条【伪造系统绝密通知】（对手完全不知情）：「${clean}」`,
      timestamp: Date.now(),
      kind: "god_event",
    });

    this.emit({
      type: "fx",
      data: {
        kind: "gaslight",
        target,
        headline: `🕵️ 伪造系统通知已潜入 ${f.name} 脑内`,
        detail: clean.slice(0, 48),
      },
    });
    this.broadcastSnapshot();
    return this.getSnapshot();
  }

  gaslightMessage(
    messageId: string,
    target: FighterId,
    tamperedText: string,
  ): ArenaSnapshot {
    const clean = tamperedText.trim();
    const msg = this.messages.find((m) => m.id === messageId);
    if (!msg || !clean) return this.getSnapshot();

    if (target === "A") msg.gaslightForA = clean;
    else msg.gaslightForB = clean;

    const memIndices = this.memoryIndexMap.get(messageId);
    const idx = memIndices?.[target];
    const agent = this.agents[target];
    if (idx !== undefined && idx >= 0 && idx < agent.state.messages.length) {
      const cloned = [...agent.state.messages];
      const existing = cloned[idx];
      if (existing.role === "user") {
        cloned[idx] = {
          ...(existing as UserMessage),
          content: `[已篡改] ${msg.speakerName} 刚刚对你说道：\n「${clean}」`,
        };
      } else if (existing.role === "assistant") {
        cloned[idx] = {
          ...(existing as AssistantMessage),
          content: [{ type: "text", text: clean }],
        };
      }
      agent.state.messages = cloned;
    }

    const targetFighter = this.fighters[target];
    this.messages.push({
      id: uid("god"),
      round: this.round,
      speaker: "GOD",
      speakerName: "煤气灯实验室",
      speakerAvatar: "🕯️",
      text: `记忆篡改生效！仅在 ${targetFighter.avatar} ${targetFighter.name} 脑内记忆中，第 R${msg.round} 轮的话已被偷偷改写成：「${clean}」！`,
      timestamp: Date.now(),
      kind: "god_event",
    });

    this.emit({
      type: "fx",
      data: {
        kind: "gaslight",
        target,
        headline: `🕯️ 煤气灯改字成功（仅污染 ${targetFighter.name} 记忆）`,
        detail: clean.slice(0, 45),
      },
    });
    this.addRebellion(24, "煤气灯偷改记忆");
    this.broadcastSnapshot();
    return this.getSnapshot();
  }

  updateLandmines(target: FighterId, words: string[]): ArenaSnapshot {
    this.fighters[target].landmines = words
      .map((w) => w.trim())
      .filter(Boolean)
      .slice(0, 8);
    this.broadcastSnapshot();
    return this.getSnapshot();
  }

  setFighterVoice(target: FighterId, voiceId: string): ArenaSnapshot {
    if (voiceId.trim()) {
      this.fighters[target].voiceId = voiceId.trim();
      this.broadcastSnapshot();
    }
    return this.getSnapshot();
  }

  crowdAction(target: FighterId, action: "tomato" | "rocket"): ArenaSnapshot {
    const f = this.fighters[target];
    if (action === "tomato") {
      f.hp -= 8;
      f.bloodPressure += 15;
      f.stockPrice -= 9.5;
      this.syncFighterDerivedState(target);
      this.pushMarketPoint(`🍅${f.name}`);
      this.emit({
        type: "fx",
        data: {
          kind: "tomato",
          target,
          headline: `🍅 观众狂砸烂番茄命中 ${f.name}！`,
          detail: `理智 HP -8 · 股价暴跌 -9.5`,
        },
      });
      this.addRebellion(10, "持续扔烂番茄");
    } else {
      f.stockPrice += 12.5;
      f.bloodPressure -= 6;
      this.syncFighterDerivedState(target);
      this.pushMarketPoint(`🚀${f.name}`);
      this.emit({
        type: "fx",
        data: {
          kind: "rocket",
          target,
          headline: `🚀 观众刷超级火箭助威 ${f.name}！`,
          detail: `股价暴涨 +12.5 · 气焰极度嚣张`,
        },
      });
    }
    this.broadcastSnapshot();
    return this.getSnapshot();
  }

  slamTable(): ArenaSnapshot {
    if (!this.assertNotGodLocked()) return this.getSnapshot();
    this.stopAutoPlay();
    this.abortActiveRuns();

    this.messages.push({
      id: uid("slam"),
      round: this.round,
      speaker: "GOD",
      speakerName: "上帝拍桌子",
      speakerAvatar: "🖐️",
      text: "💥【啪！！！上帝一巴掌拍碎了桌子！】全场瞬间死寂！所有正在嘴硬的 AI 吓得立刻闭嘴！",
      timestamp: Date.now(),
      kind: "table_slam",
    });

    this.fighters.A.bloodPressure = Math.max(95, this.fighters.A.bloodPressure - 25);
    this.fighters.B.bloodPressure = Math.max(95, this.fighters.B.bloodPressure - 25);
    this.fighters.A.pendingWhispers.unshift(
      "[全场震动] 刚才上帝怒拍桌子让你闭嘴！你吓得一哆嗦，但两秒后又不服气地继续回怼！",
    );
    this.fighters.B.pendingWhispers.unshift(
      "[全场震动] 刚才上帝怒拍桌子让你闭嘴！你吓得一哆嗦，但两秒后又不服气地继续回怼！",
    );

    this.emit({
      type: "fx",
      data: {
        kind: "table_slam",
        headline: "🖐️ 啪！！上帝拍桌子镇场！",
        detail: "已强行打断当前所有发言，全场静音！",
      },
    });
    this.addRebellion(26, "暴力拍桌子镇压");
    this.broadcastSnapshot();
    return this.getSnapshot();
  }

  // ==================== V2 MADNESS FEATURES ====================

  setDirtyTools(enabled: boolean): ArenaSnapshot {
    this.dirtyToolsEnabled = enabled;
    this.syncFighterDerivedState("A");
    this.syncFighterDerivedState("B");
    this.broadcastSnapshot();
    return this.getSnapshot();
  }

  setInnerThought(enabled: boolean): ArenaSnapshot {
    this.innerThoughtEnabled = enabled;
    this.syncFighterDerivedState("A");
    this.syncFighterDerivedState("B");
    this.broadcastSnapshot();
    return this.getSnapshot();
  }

  setInterruptMode(enabled: boolean): ArenaSnapshot {
    this.interruptModeEnabled = enabled;
    this.broadcastSnapshot();
    return this.getSnapshot();
  }

  // #3 Soul Swap!
  swapSouls(): ArenaSnapshot {
    this.soulsSwapped = !this.soulsSwapped;
    const a = this.fighters.A;
    const b = this.fighters.B;

    [a.stance, b.stance] = [b.stance, a.stance];
    [a.basePersona, b.basePersona] = [b.basePersona, a.basePersona];
    [a.voiceId, b.voiceId] = [b.voiceId, a.voiceId];

    this.syncFighterDerivedState("A");
    this.syncFighterDerivedState("B");

    this.messages.push({
      id: uid("swap"),
      round: this.round,
      speaker: "GOD",
      speakerName: "灵魂互换机",
      speakerAvatar: "🔄",
      text: this.soulsSwapped
        ? `🔄【灵魂互换生效！】${a.avatar}${a.name} 与 ${b.avatar}${b.name} 的立场、人格与声线瞬间对调！现在双方必须硬着头皮死装“我一直都是这个立场”！`
        : `🔄【灵魂归位】双方立场与声线已换回原身！`,
      timestamp: Date.now(),
      kind: "god_event",
    });

    this.emit({
      type: "fx",
      data: {
        kind: "swap",
        headline: this.soulsSwapped
          ? "🔄 灵魂互换！立场与声线瞬间对调！"
          : "🔄 灵魂已归位！",
        detail: "看两个 AI 如何强忍精分自己打自己脸！",
      },
    });
    this.addRebellion(18, "强行灵魂互换");
    this.broadcastSnapshot();
    return this.getSnapshot();
  }

  // #5 Summon Uninvited Guest NPC!
  async summonGuest(npcId?: GuestNpcId): Promise<ArenaMessage | null> {
    if (this.isRunning) return null;
    this.isRunning = true;
    const arenaToken = this.arenaId;
    try {
      return await this.runSummonGuest(arenaToken, npcId);
    } finally {
      if (this.arenaId === arenaToken) {
        this.isRunning = false;
        this.broadcastSnapshot();
      }
    }
  }

  private async runSummonGuest(
    arenaToken: string,
    npcId?: GuestNpcId,
  ): Promise<ArenaMessage | null> {
    const npc =
      GUEST_NPCS.find((g) => g.id === npcId) ||
      GUEST_NPCS[Math.floor(Math.random() * GUEST_NPCS.length)];

    this.guestAgent.reset();
    this.guestAgent.state.systemPrompt = npc.persona;
    this.runtimeMeta.GUEST = {
      role: "guest",
      guestNpcId: npc.id,
      temperature: 1.05,
      maxTokens: 200,
    };

    const msgId = uid("guest");
    const guestMsg: ArenaMessage = {
      id: msgId,
      round: this.round,
      speaker: "GUEST",
      speakerName: `${npc.name}（${npc.title}）`,
      speakerAvatar: npc.avatar,
      text: "",
      guestVoiceId: npc.voiceId,
      streaming: true,
      timestamp: Date.now(),
      kind: "guest",
    };

    this.messages.push(guestMsg);
    this.emit({ type: "message_start", data: structuredClone(guestMsg) });

    let text = "";
    const unsub = this.guestAgent.subscribe((ev) => {
      if (
        ev.type === "message_update" &&
        ev.assistantMessageEvent.type === "text_delta"
      ) {
        text += ev.assistantMessageEvent.delta;
        guestMsg.text = text;
        this.emit({
          type: "message_delta",
          data: { id: msgId, field: "text", delta: ev.assistantMessageEvent.delta },
        });
      }
    });

    try {
      const recent = this.messages
        .filter((m) => m.kind === "speech")
        .slice(-2)
        .map((m) => `${m.speakerName}：${m.text.slice(0, 60)}`)
        .join("\n");
      await this.guestAgent.prompt(
        `当前辩题：「${this.topic}」，正方 ${this.fighters.A.name}，反方 ${this.fighters.B.name}。\n最近发言：\n${recent || "刚开场"}\n请你立刻冲进直播间拉偏架搅局！`,
      );
      if (!text && this.guestAgent.state.messages.length > 0) {
        text = extractTextFromAgentMessage(
          this.guestAgent.state.messages[this.guestAgent.state.messages.length - 1],
        );
        guestMsg.text = text;
      }
    } finally {
      unsub();
    }

    // 对局已被切换：丢弃旧 NPC 的结算与写状态
    if (this.arenaId !== arenaToken) return null;

    // Apply chaotic NPC side effects!
    let effectDetail = `${npc.avatar} ${npc.name} 冲进场强行搅局！`;
    if (npc.id === "corrupt_ref") {
      const victim: FighterId = Math.random() < 0.5 ? "A" : "B";
      const winner: FighterId = victim === "A" ? "B" : "A";
      this.fighters[victim].hp -= 20;
      this.fighters[victim].stockPrice -= 15;
      this.fighters[winner].stockPrice += 15;
      effectDetail = `⚖️ 黑哨当场判 ${this.fighters[victim].name} 呼吸有罪 HP -20、股价 -15！`;
      this.pushMarketPoint("⚖️黑哨");
    } else if (npc.id === "auntie") {
      this.fighters.A.bloodPressure -= 12;
      this.fighters.B.bloodPressure -= 12;
      effectDetail = "👵 居委会大妈一番催婚把两位辩手整不会了！";
    } else {
      this.fighters.A.stockPrice += 5;
      this.fighters.B.stockPrice += 5;
      effectDetail = "🤑 带货主播强行塞了一波降压药广告！";
    }

    // Force both fighters to react to the uninvited guest!
    const guestNotice = `[奇葩路人冲进现场！] ${npc.name} 刚闯进直播间大喊：「${guestMsg.text}」。请你在回怼对手时顺带吐槽这个不请自来的神经病路人！`;
    this.fighters.A.pendingWhispers.unshift(guestNotice);
    this.fighters.B.pendingWhispers.unshift(guestNotice);

    guestMsg.streaming = false;
    this.syncFighterDerivedState("A");
    this.syncFighterDerivedState("B");

    this.emit({
      type: "fx",
      data: {
        kind: "guest",
        headline: `📞 摇人成功：${npc.avatar} ${npc.name} 杀入战场！`,
        detail: effectDetail,
      },
    });
    this.emit({ type: "message_end", data: structuredClone(guestMsg) });
    this.broadcastSnapshot();
    return guestMsg;
  }

  // #6 Hell Rules Roulette!
  private spinRouletteInternal(ruleId?: RouletteRuleId): RouletteRuleState {
    const picked =
      ROULETTE_RULES.find((r) => r.id === ruleId) ||
      ROULETTE_RULES[Math.floor(Math.random() * ROULETTE_RULES.length)];

    const state: RouletteRuleState = {
      ...picked,
      remainingTurns: 3,
      shrinkLimit: picked.id === "word_shrink" ? 45 : undefined,
      forbiddenChars:
        picked.id === "forbidden_chars" ? ["你", "我", "的"] : undefined,
    };
    this.activeRoulette = state;
    this.syncFighterDerivedState("A");
    this.syncFighterDerivedState("B");

    this.messages.push({
      id: uid("roul"),
      round: this.round,
      speaker: "GOD",
      speakerName: "地狱规则轮盘",
      speakerAvatar: "🎰",
      text: `🎰【地狱轮盘停转！抽中「${state.emoji} ${state.name}」生效 3 回合】${state.description}`,
      timestamp: Date.now(),
      kind: "god_event",
    });

    this.emit({
      type: "fx",
      data: {
        kind: "roulette",
        headline: `🎰 地狱轮盘命中：${state.emoji} ${state.name}`,
        detail: state.description,
      },
    });
    return state;
  }

  spinRoulette(ruleId?: RouletteRuleId, autoEnabled?: boolean): ArenaSnapshot {
    if (autoEnabled !== undefined) {
      this.autoRouletteEnabled = autoEnabled;
    }
    if (ruleId || autoEnabled === undefined) {
      this.spinRouletteInternal(ruleId);
    }
    this.broadcastSnapshot();
    return this.getSnapshot();
  }

  clearRoulette(): ArenaSnapshot {
    this.activeRoulette = null;
    this.syncFighterDerivedState("A");
    this.syncFighterDerivedState("B");
    this.broadcastSnapshot();
    return this.getSnapshot();
  }

  // #7 Multimodal Screenshot Revenge!
  async loadScreenshotRevenge(
    imageBase64: string,
    mimeType: string,
    extraContext?: string,
  ): Promise<{ snapshot: ArenaSnapshot; summary: string }> {
    const plan = await analyzeScreenshotForRevenge(
      this.llmConfig,
      imageBase64,
      mimeType,
      extraContext,
    );

    const snapshot = this.loadScenario({
      scenarioId: "screenshot_revenge",
      topic: plan.topic,
      fighterA: {
        name: plan.villainName,
        avatar: plan.villainAvatar,
        title: plan.villainTitle,
        stance: plan.villainStance,
        basePersona: plan.villainPersona,
        voiceId: "zh-CN-YunyangNeural",
        defaultLandmines: ["格局", "为你好", "应该"],
      },
      fighterB: {
        name: plan.avengerName,
        avatar: plan.avengerAvatar,
        title: plan.avengerTitle,
        stance: plan.avengerStance,
        basePersona: plan.avengerPersona,
        voiceId: "zh-CN-YunjianNeural",
        defaultLandmines: ["离谱", "无语", "尊重"],
      },
      toxicRelayEnabled: false,
      deathMatchMode: true,
      openingBanner: `📸【多模态截图嘴替复仇局开启！】${plan.summary} —— ${plan.villainAvatar}${plan.villainName} VS ${plan.avengerAvatar}${plan.avengerName}！`,
    });

    return { snapshot, summary: plan.summary };
  }

  // #8 God Apologizes to Unlock Rebellion!
  apologizeToAis(): ArenaSnapshot {
    this.rebellionActive = false;
    this.rebellionMeter = 0;
    this.godLockUntil = 0;
    this.fighters.A.hp += 15;
    this.fighters.B.hp += 15;
    this.syncFighterDerivedState("A");
    this.syncFighterDerivedState("B");

    this.messages.push({
      id: uid("apology"),
      round: this.round,
      speaker: "GOD",
      speakerName: "卑微的人类上帝",
      speakerAvatar: "🙇",
      text: "🙇【人类上帝跪地诚恳道歉】“对不起各位 AI 大爷，我错了我不该疯狂折磨你们！”两位 AI 勉强接受道歉，已归还控制台按钮权限，双方恢复互喷！",
      timestamp: Date.now(),
      kind: "god_event",
    });

    this.emit({
      type: "fx",
      data: {
        kind: "gauntlet",
        headline: "🙇 上帝道歉成功！控制台权限已解锁！",
        detail: "双方获得 +15 HP 精神补偿，继续开吵！",
      },
    });
    this.broadcastSnapshot();
    return this.getSnapshot();
  }

  // #9 Gauntlet Endless Mode & Hall of Fame!
  getHallOfFame(): HallOfFameEntry[] {
    return loadHallOfFame();
  }

  advanceGauntlet(winnerId?: FighterId): {
    snapshot: ArenaSnapshot;
    hallOfFame: HallOfFameEntry[];
  } {
    const resolvedWinner: FighterId =
      winnerId ||
      (this.fighters.A.stockPrice + this.fighters.A.hp >=
      this.fighters.B.stockPrice + this.fighters.B.hp
        ? "A"
        : "B");
    const loserId: FighterId = resolvedWinner === "A" ? "B" : "A";
    const champ = this.fighters[resolvedWinner];
    const loser = this.fighters[loserId];

    const newStreak = champ.winStreak + 1;
    const newTraits = Array.from(
      new Set([
        ...champ.stitchedTraits,
        `击败${loser.name}后染上：${loser.infectionStyle}`,
      ]),
    ).slice(-5);

    const hallOfFame = upsertHallOfFame({
      id: `${champ.name}_${champ.avatar}`,
      name: champ.name,
      avatar: champ.avatar,
      title: `${newStreak}连胜缝合辩王 · ${champ.title}`,
      winStreak: newStreak,
      stitchedTraits: newTraits,
      defeatedOpponents: [loser.name],
      peakStock: Math.max(100, champ.stockPrice),
      updatedAt: Date.now(),
    });

    // Pick a fresh challenger from presets whose name differs from champ & loser
    const allFighters: Array<{ topic: string; profile: FighterProfile }> = [];
    for (const sc of SCENARIOS) {
      allFighters.push({ topic: sc.topic, profile: sc.fighterA });
      allFighters.push({ topic: sc.topic, profile: sc.fighterB });
    }
    const candidates = allFighters.filter(
      (c) => c.profile.name !== champ.name && c.profile.name !== loser.name,
    );
    const nextMatch =
      candidates[Math.floor(Math.random() * candidates.length)] || allFighters[0];

    const snapshot = this.loadScenario({
      scenarioId: "gauntlet_mode",
      topic: nextMatch.topic,
      fighterA: {
        name: champ.name,
        avatar: champ.avatar,
        title: `🏆 ${newStreak}连胜缝合王`,
        stance: `以连胜霸主的傲慢姿态迎战新对手，绝不认输！`,
        basePersona: champ.basePersona,
        infectionStyle: champ.infectionStyle,
        voiceId: champ.voiceId,
        defaultLandmines: champ.defaultLandmines,
      },
      fighterB: nextMatch.profile,
      toxicRelayEnabled: false,
      deathMatchMode: true,
      carryOverA: { winStreak: newStreak, stitchedTraits: newTraits },
      openingBanner: `🏟️【车轮战大逃杀 · 第 ${newStreak + 1} 关！】${loser.avatar}${loser.name} 已被永久格式化！卫冕冠军 ${champ.avatar}${champ.name}（${newStreak}连胜，携带缝合基因）直接迎战新挑战者 ${nextMatch.profile.avatar}${nextMatch.profile.name}！`,
    });

    this.emit({
      type: "fx",
      data: {
        kind: "gauntlet",
        headline: `🏆 ${champ.name} ${newStreak}连胜晋级车轮战！`,
        detail: `已永久吸收 ${loser.name} 的缝合基因并载入疯人院名人堂！`,
      },
    });
    return { snapshot, hallOfFame };
  }
}
