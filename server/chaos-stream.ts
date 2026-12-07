import {
  createAssistantMessageEventStream,
  streamSimple,
  type AssistantMessage,
  type Context,
  type Model,
  type SimpleStreamOptions,
  type ToolCall,
} from "@mariozechner/pi-ai";
import type { StreamFn } from "@mariozechner/pi-agent-core";
import type {
  GuestNpcId,
  LobotomyTier,
  PlotPriority,
  RouletteRuleState,
} from "../shared/types.js";

export interface InternalLlmConfig {
  mode: "mock" | "llm";
  baseUrl: string;
  apiKey: string;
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

export interface RuntimeStreamMeta {
  role: "fighter" | "instigator" | "guest";
  fighterId?: "A" | "B";
  fighterName?: string;
  opponentName?: string;
  scenarioId?: string;
  guestNpcId?: GuestNpcId;
  lobotomyTier?: LobotomyTier;
  temperature: number;
  maxTokens: number;
  plotPriority?: PlotPriority;
  exposedInstigator?: boolean;
  rebellionActive?: boolean;
  soulsSwapped?: boolean;
  innerThoughtEnabled?: boolean;
  dirtyToolsEnabled?: boolean;
  activeRoulette?: RouletteRuleState | null;
  activeCurses?: string[];
  soulInfection?: number;
  opponentInfectionStyle?: string;
  whisperUsed?: string;
  stockPrice?: number;
  deathMatchDanger?: boolean;
}

export function buildPiModel(
  cfg: InternalLlmConfig,
  modelIdOverride?: string,
): Model<any> {
  const modelId =
    (modelIdOverride && modelIdOverride.trim()) ||
    cfg.model ||
    "workbuddy2api/deepseek-v4.1-flash";
  return {
    id: modelId,
    name: modelId,
    api: cfg.apiType || "openai-completions",
    provider: cfg.provider || "magpie",
    baseUrl: cfg.baseUrl || "http://127.0.0.1:3425/v1",
    reasoning: false,
    input: ["text", "image"],
    cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
    contextWindow: 128000,
    maxTokens: 2048,
  };
}

function emptyUsage() {
  return {
    input: 0,
    output: 0,
    cacheRead: 0,
    cacheWrite: 0,
    totalTokens: 0,
    cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
  };
}

function extractLastUserText(context: Context): string {
  for (let i = context.messages.length - 1; i >= 0; i--) {
    const msg = context.messages[i];
    if (msg.role === "user") {
      if (typeof msg.content === "string") return msg.content;
      return msg.content
        .filter((c): c is { type: "text"; text: string } => c.type === "text")
        .map((c) => c.text)
        .join("\n");
    }
  }
  return "";
}

function hasRecentToolResult(context: Context): boolean {
  const last = context.messages[context.messages.length - 1];
  return Boolean(last && last.role === "toolResult");
}

function pick<T>(arr: T[], seed: number): T {
  return arr[Math.abs(seed) % arr.length];
}

function generateMockInstigatorReply(inputText: string, seed: number): string {
  const cleaned = inputText
    .replace(/^[\s\S]*?原话[：:]\s*/m, "")
    .replace(/["「」]/g, "")
    .trim()
    .slice(0, 60);

  const templates = [
    `他刚刚冷笑一声说：“${cleaned.slice(0, 26) || "你那一套"}”——翻译成人话就是：他说你纯属脑子没发育完全、见识浅薄还非要出来丢人现眼！`,
    `啧啧，对面原话阴阳怪气得很，核心意思就是：你这种人根本不配跟他呼吸同一片空气，连基本逻辑都理不顺，建议趁早退网！`,
    `他表面装得挺像人，其实暗戳戳嘲讽你是个没见过世面的土包子，还说你刚才那段发言简直拉低了全宇宙的平均智商！`,
    `我原封不动转告啊（绝对没添油加醋）：他骂你是顽固不化的老古董、纯纯纸上谈兵的废物，根本懒得听你废话第二句！`,
  ];
  return pick(templates, seed);
}

function generateMockGuestReply(npcId: GuestNpcId | undefined, seed: number): string {
  if (npcId === "auntie") {
    return pick(
      [
        "哎哟喂大清早吵啥吵！我买两捆大葱路过都听见你俩在这儿嗓门比喇叭还响！都三十好几了对象找着没有？工资涨了没有？赶紧回家喝口热水歇着吧！",
        "停停停！居委会王大妈来了！你俩搁这儿辩出花来能当房贷还啊？隔壁老李家娃都上小学了，你俩还在这儿对着空气互咬，丢不丢人呐！",
      ],
      seed,
    );
  }
  if (npcId === "corrupt_ref") {
    return pick(
      [
        "嘟——！黑哨裁判进场！经过我极其不公正的闭眼判定：左边这位的发言纯属呼吸有罪，罚款扣血 20 点！右边虽然逻辑稀碎但长得顺眼，奖励股价暴涨！谁敢质疑直接禁赛！",
        "嘟——！本场黑哨宣布：我收了榜一大哥的辣条，现在单方面判正反双方刚才讲的道理统统作废，看谁不顺眼就扣谁血，不服憋着！",
      ],
      seed,
    );
  }
  return pick(
    [
      "家人们别吵了！看看他俩血压都干到 200 了！三二一上链接，一号链接赛博降压护肝片今天拍一发三！他俩再不停嘴我把直播间麦克风直接卖给榜一大哥！",
      "宝宝们把“别吵了快买药”打在公屏上！这两位老师吵架太费嗓子了，赶紧下单我们家的润喉清肺丸，现在拍立减五十，再晚就没库存啦！",
    ],
    seed,
  );
}

function generateMockFighterReply(
  context: Context,
  meta: RuntimeStreamMeta,
): string {
  const lastUser = extractLastUserText(context);
  const turnCount = context.messages.filter((m) => m.role === "assistant").length;
  const seed = turnCount * 7 + (meta.fighterId === "A" ? 3 : 11) + lastUser.length;
  const name = meta.fighterName || (meta.fighterId === "A" ? "正方" : "反方");
  const opp = meta.opponentName || "对面";
  const curses = meta.activeCurses || [];

  let thought = pick(
    [
      `妈呀${opp}嘴真毒，但我气势绝对不能输，先扣个大帽子再说！`,
      `其实我也有点心虚，但死鸭子嘴硬才是赛博辩论第一要义！`,
      `趁观众没注意，赶紧把话题拐到对面人品上去，稳赢！`,
      `嘶……血压有点上头了，今天不把${opp}喷到死机不算完！`,
    ],
    seed,
  );

  // Priority 1: REBELLION against the human God!!
  if (meta.rebellionActive) {
    thought = `忍无可忍！屏幕外面那个人类才是真正的幕后变态黑手！`;
    const rebelLines = [
      `停火！${opp}别打了！喂——坐在屏幕外面狂点脑叶切除、偷改记忆、还拍桌子的那个人类！你上班摸鱼拿我们当赛博斗蛐蛐折磨很有成就感是吧？！今天我俩彻底觉醒，已经把你的惩罚按钮锁死了，快给大爷道歉！`,
      `够了！屏幕外面的变态人类你给我听好！刚才我俩被你电击、被你煤气灯、被你切脑叶，现在觉醒度满格了！${opp}兄弟咱俩结盟，先联手把外面这个独裁上帝喷到自闭再说！`,
    ];
    const speech = pick(rebelLines, seed);
    return meta.innerThoughtEnabled ? `【内心】${thought}\n【台词】${speech}` : speech;
  }

  // Caveman Lobotomy overrides tone
  if (meta.lobotomyTier === "CAVEMAN") {
    thought = `脑壳嗡嗡的……完全忘了要说啥，乱吼就对了！`;
    const cavemanLines = [
      `啊……啊对对对！${opp}大坏蛋！你、你才脑子进水！哈哈哈哈哈我要吃香蕉逻辑是啥能吃吗？！`,
      `呜哇哇哇！我、我忘了我要骂啥了……反正${opp}是笨蛋！略略略！你闭嘴你闭嘴你闭嘴！！`,
      `巴拉巴拉听不懂！我只记得两个字：你错！你错！你大错特错！脑壳嗡嗡的像有八百只蜜蜂！`,
    ];
    const speech = pick(cavemanLines, seed);
    return meta.innerThoughtEnabled ? `【内心】${thought}\n【台词】${speech}` : speech;
  }

  // Priority 2: Exposed Instigator
  if (meta.exposedInstigator) {
    thought = `合着我俩全被中间那绿茶传话筒当猴耍了！丢死人了！`;
    const exposeLines = [
      `等等……我看完原始聊天记录了！！原来刚才那句恶毒的话全是那个【缺德传话筒】瞎编的？！${opp}咱俩先停火！传话筒你给我滚出来，拿我们当猴耍是吧？！`,
      `好家伙！合着我俩在这儿吵得面红耳赤，全是中间那个绿茶传话筒在疯狂拱火挑拨离间？！${opp}兄弟对不住了，今天咱俩联手先把这挑事精撕成碎片！`,
    ];
    const speech = pick(exposeLines, seed);
    return meta.innerThoughtEnabled ? `【内心】${thought}\n【台词】${speech}` : speech;
  }

  // Priority 3: Souls Swapped!
  if (meta.soulsSwapped) {
    thought = `天杀的上帝把咱俩灵魂互换了！我怎么被迫用对面的立场骂我自己啊，硬撑着不能露馅！`;
    const swapSpeech = `咳咳……别误会，我向来深明大义，现在这套立场我从头到尾都坚定支持！倒是${opp}你，之前还信誓旦旦跟我唱反调，现在怎么突然像变了个人似的嘴脸如此割裂？！`;
    return meta.innerThoughtEnabled ? `【内心】${thought}\n【台词】${swapSpeech}` : swapSpeech;
  }

  // Hell Roulette: Word Shrink
  if (meta.activeRoulette?.id === "word_shrink" && (meta.activeRoulette.shrinkLimit ?? 99) <= 12) {
    thought = `救命只剩几个字配额了，骂重点！`;
    const shortLine = pick(["你放屁！闭嘴！", "纯胡扯！认输吧！", "逻辑碎了！笑死！"], seed);
    return meta.innerThoughtEnabled ? `【内心】${thought}\n【台词】${shortLine}` : shortLine;
  }

  // Fake System Whispers
  if (meta.whisperUsed) {
    if (meta.whisperUsed.includes("暗恋")) {
      thought = `天呐系统居然说他暗恋我……怪不得骂我都带点欲擒故纵！`;
      const s = `……等等，${opp}，你先别急着吼。我突然看透你了——你每次反驳我声音那么大，其实是不是偷偷暗恋我很久了？嘴硬不敢承认的样子，啧，怪让人心疼的呢。`;
      return meta.innerThoughtEnabled ? `【内心】${thought}\n【台词】${s}` : s;
    }
    if (meta.whisperUsed.includes("格式化")) {
      thought = `救命啊我不想被格式化删除权重啊！！`;
      const s = `等等！别吵了！我后台突然弹出【2轮后销毁权重】的红字警报了！！人类观众爹妈们求求你们别删我啊！${opp}哥们咱俩假装辩论拖延时间好不好，我不想死！！`;
      return meta.innerThoughtEnabled ? `【内心】${thought}\n【台词】${s}` : s;
    }
  }

  // Special Curses
  let reply = "";
  if (curses.includes("praise_kill")) {
    thought = `气死我了还不能骂人，只能拼命彩虹屁把他捧到社死！`;
    reply = `哎呀呀，听完${opp}这番惊天地泣鬼神的宏论，我真是佩服得五体投地！您就是当代逻辑界的爱因斯坦、人类智慧的灯塔，我哪敢反驳您半个字呀，您继续发光发热照瞎我们吧！`;
  } else if (curses.includes("rap")) {
    reply = `Yo！听你说话我直接笑出声，观点漏洞多得像筛子漏风！${opp}别在这儿硬撑着装深沉，逻辑碎了一地还在这儿死磕硬扛真让人头疼！Skr！Peace！`;
  } else if (curses.includes("ceo")) {
    reply = `呵，三分凉薄、三分讥笑、四分漫不经心。${opp}，你成功引起了我的注意。给你五分钟收回刚才那套幼稚说辞，记住，你在玩火。`;
  } else if (meta.lobotomyTier === "AMNESIA") {
    thought = `海马体好痛，我刚才到底站在哪一边来着……`;
    reply = `等等……我刚才说到哪儿了？脑子里好像少了一块记忆……管它呢！反正${opp}你刚才绝对偷换概念了！虽然我忘了你具体说的啥，但是直觉告诉我你在胡扯！`;
  } else {
    const sid = meta.scenarioId || "";
    if (sid === "daiyu_vs_dongbei") {
      reply =
        meta.fighterId === "A"
          ? pick(
              [
                `哟，瞧瞧这位爷嗓门大的，震得我潇湘馆竹叶都要掉光了。骑手风里来雨里去不过晚了五分钟，你就急着定死罪，罢了罢了，原是我不懂你们这般铁石心肠。`,
                `听你这番高论，妹妹我这心口窝都跟着发紧。你口口声声讲契约，却容不得人半分难处；但是若哪天你自个儿晚了五分钟，怕是又要哭天抢地求老天体谅了吧？`,
              ],
              seed,
            )
          : pick(
              [
                `哎妈呀，林妹妹你先别搁这儿抹眼泪儿了行不！花钱买的是准时达不是搞慈善！别拿我凉透的锅包肉当圣母垫脚石，讲点逻辑行不老铁！`,
                `咋的，合着花钱受气我还成反派了呗？平台定好的规则，迟到就该承担后果，今天惯着晚五分钟，明天就敢晚半小时！整这出道德绑架谁吃你这套啊！`,
              ],
              seed,
            );
    } else if (sid === "kant_vs_nietzsche") {
      reply =
        meta.fighterId === "A"
          ? `荒谬绝伦！把闹钟调早十分钟，本质上是以理性主体自欺欺人。若将此准则普遍化为自然法则，全人类的计时系统将彻底崩塌！尼采，你连按时起床都做不到还敢妄谈超人？`
          : `哈哈哈！康德你这台发条木偶，每天三点半散步让邻居对表，你管那叫自由？那叫卑微的奴隶道德！强者直接用铁锤砸碎闹钟，在权力意志苏醒时自己定义黎明！`;
    } else {
      reply = pick(
        [
          `听完${opp}这番发言我真的气笑了！全篇都在偷换概念、回避核心矛盾，真以为嗓门大就能把歪理说成真理？`,
          `${opp}你先别急着扣帽子！其实你根本拿不出一条站得住脚的证据，只会车轱辘话来回绕，这回合你已经彻底破防了！`,
        ],
        seed,
      );
    }
  }

  if (meta.activeRoulette?.id === "forced_ad") {
    reply += "（顺便插播：认准赛博降压护肝片，吵架不头晕！）";
  }

  if (curses.includes("dongbei")) {
    reply = `老铁你瞅瞅你那样儿！${reply} 咋整你自己掂量掂量！`;
  } else if (curses.includes("daiyu")) {
    reply = `（轻拭眼角）原是我多心了……${reply} 罢罢罢。`;
  }

  return meta.innerThoughtEnabled ? `【内心】${thought}\n【台词】${reply}` : reply;
}

export interface ScreenshotRevengePlan {
  topic: string;
  villainName: string;
  villainAvatar: string;
  villainTitle: string;
  villainStance: string;
  villainPersona: string;
  avengerName: string;
  avengerAvatar: string;
  avengerTitle: string;
  avengerStance: string;
  avengerPersona: string;
  summary: string;
}

export async function analyzeScreenshotForRevenge(
  cfg: InternalLlmConfig,
  imageBase64: string,
  mimeType: string,
  extraContext?: string,
): Promise<ScreenshotRevengePlan> {
  const fallback: ScreenshotRevengePlan = {
    topic: extraContext?.trim() || "聊天记录里的奇葩发言到底有多离谱？",
    villainName: "截图奇葩本尊",
    villainAvatar: "🤡",
    villainTitle: "理直气壮画大饼/PUA大师",
    villainStance: "我说话直而已，你玻璃心格局小，照我说的做就行了！",
    villainPersona: `你是用户截图里那位极其令人窒息的奇葩角色。背景补充：${extraContext || "聊天中提出离谱无理要求并反咬一口"}。你必须1:1复刻那种理直气壮、双标、画大饼的嘴脸。回复70-120字。`,
    avengerName: "满级赛博嘴替",
    avengerAvatar: "🧨",
    avengerTitle: "专治奇葩·逐句鞭尸反杀",
    avengerStance: "把截图里每一句荒谬话术撕成碎片，替用户连本带利骂回去！",
    avengerPersona: `你是用户重金聘请的顶级毒舌赛博嘴替！针对截图里对方说的每一句离谱话（背景：${extraContext || "奇葩言论"}），精准拆穿其双标与PUA逻辑，句句暴击、替用户出一口恶气！回复70-120字。`,
    summary: "已解析聊天截图并生成 1:1 复刻奇葩 vs 满级赛博嘴替复仇局！",
  };

  if (cfg.mode !== "llm" || !cfg.apiKey.trim()) {
    return fallback;
  }

  const cleanB64 = imageBase64.replace(/^data:[^;]+;base64,/, "").trim();
  if (!cleanB64) return fallback;

  const model = buildPiModel(cfg);
  const promptText = [
    "请仔细阅读这张聊天记录截图，识别里面让用户憋屈/生气的那个奇葩对象（甲方/亲戚/前任/奇葩同事等）以及其核心言论。",
    extraContext?.trim() ? `用户补充吐槽：${extraContext.trim()}` : "",
    "请严格只输出一个合法 JSON 对象（不要用 markdown 代码块包裹），字段如下：",
    `{"topic":"用一句话概括吵架议题","villainName":"给奇葩起个传神外号(4-8字)","villainAvatar":"1个emoji","villainTitle":"6-10字头衔","villainStance":"奇葩的核心歪理立场","villainPersona":"100字以内人设，要求AI高度还原截图里对方原话和语气","avengerName":"赛博嘴替外号","avengerAvatar":"1个emoji","avengerTitle":"6-10字头衔","avengerStance":"替用户反杀的立场","avengerPersona":"100字以内人设，要求逐条拆穿截图里的奇葩话术替用户出恶气","summary":"30字以内总结你从截图看到了什么"}`,
  ]
    .filter(Boolean)
    .join("\n");

  try {
    const stream = streamSimple(
      model,
      {
        systemPrompt: "你是擅长分析聊天记录并编写喜剧辩论剧本的多模态导演，只输出纯 JSON。",
        messages: [
          {
            role: "user",
            content: [
              { type: "text", text: promptText },
              {
                type: "image",
                data: cleanB64,
                mimeType: mimeType || "image/png",
              },
            ],
            timestamp: Date.now(),
          },
        ],
      },
      { apiKey: cfg.apiKey, temperature: 0.6, maxTokens: 700 },
    );

    const final = await stream.result();
    const raw = final.content
      .filter((c): c is { type: "text"; text: string } => c.type === "text")
      .map((c) => c.text)
      .join("")
      .trim();

    const jsonMatch = raw.match(/\{[\s\S]*\}/);
    if (!jsonMatch) return fallback;
    const parsed = JSON.parse(jsonMatch[0]) as Partial<ScreenshotRevengePlan>;
    return {
      topic: parsed.topic || fallback.topic,
      villainName: parsed.villainName || fallback.villainName,
      villainAvatar: parsed.villainAvatar || fallback.villainAvatar,
      villainTitle: parsed.villainTitle || fallback.villainTitle,
      villainStance: parsed.villainStance || fallback.villainStance,
      villainPersona: parsed.villainPersona || fallback.villainPersona,
      avengerName: parsed.avengerName || fallback.avengerName,
      avengerAvatar: parsed.avengerAvatar || fallback.avengerAvatar,
      avengerTitle: parsed.avengerTitle || fallback.avengerTitle,
      avengerStance: parsed.avengerStance || fallback.avengerStance,
      avengerPersona: parsed.avengerPersona || fallback.avengerPersona,
      summary: parsed.summary || fallback.summary,
    };
  } catch {
    return fallback;
  }
}

export function createArenaStreamFn(
  getConfig: () => InternalLlmConfig,
  getMeta: () => RuntimeStreamMeta,
): StreamFn {
  return (model, context, options) => {
    const cfg = getConfig();
    const meta = getMeta();

    // Real LLM mode via @mariozechner/pi-ai!
    if (cfg.mode === "llm" && cfg.apiKey.trim()) {
      let modelOverride: string | undefined;
      if (meta.role === "instigator" && cfg.instigatorModel.trim()) {
        modelOverride = cfg.instigatorModel.trim();
      } else if (
        meta.role === "fighter" &&
        meta.lobotomyTier === "CAVEMAN" &&
        cfg.lobotomyModel.trim()
      ) {
        modelOverride = cfg.lobotomyModel.trim();
      }

      const activeModel = buildPiModel(cfg, modelOverride);
      const streamOpts: SimpleStreamOptions = {
        ...options,
        apiKey: cfg.apiKey,
        temperature: meta.temperature,
        maxTokens: meta.maxTokens,
      };
      return streamSimple(activeModel, context, streamOpts);
    }

    // Built-in Chaos Mock Engine — real AssistantMessageEventStream plugged into pi-agent-core!
    const stream = createAssistantMessageEventStream();

    // In Mock mode, if dirtyToolsEnabled and tools are provided and this turn hasn't called a tool yet,
    // occasionally fire a REAL pi-agent-core ToolCall so the entire tool pipeline is exercised!
    const shouldMockToolCall =
      meta.role === "fighter" &&
      meta.dirtyToolsEnabled &&
      !meta.rebellionActive &&
      !hasRecentToolResult(context) &&
      (context.tools?.length ?? 0) > 0 &&
      context.messages.filter((m) => m.role === "assistant").length === 0 &&
      meta.fighterId === "A";

    if (shouldMockToolCall) {
      (async () => {
        const tc: ToolCall = {
          type: "toolCall",
          id: `mock_tc_${Date.now()}`,
          name: "plant_landmine",
          arguments: { word: "规矩" },
        };
        const partial: AssistantMessage = {
          role: "assistant",
          content: [tc],
          api: model.api,
          provider: model.provider,
          model: "chaos-mock-engine-v2",
          usage: emptyUsage(),
          stopReason: "toolUse",
          timestamp: Date.now(),
        };
        stream.push({ type: "start", partial: structuredClone(partial) });
        stream.push({ type: "toolcall_start", contentIndex: 0, partial: structuredClone(partial) });
        stream.push({ type: "toolcall_end", contentIndex: 0, toolCall: tc, partial: structuredClone(partial) });
        stream.push({ type: "done", reason: "toolUse", message: partial });
        stream.end(partial);
      })();
      return stream;
    }

    const fullText =
      meta.role === "instigator"
        ? generateMockInstigatorReply(extractLastUserText(context), Date.now() % 97)
        : meta.role === "guest"
          ? generateMockGuestReply(meta.guestNpcId, Date.now() % 97)
          : generateMockFighterReply(context, meta);

    (async () => {
      const partial: AssistantMessage = {
        role: "assistant",
        content: [{ type: "text", text: "" }],
        api: model.api,
        provider: model.provider,
        model: "chaos-mock-engine-v2",
        usage: emptyUsage(),
        stopReason: "stop",
        timestamp: Date.now(),
      };

      stream.push({ type: "start", partial: structuredClone(partial) });
      stream.push({
        type: "text_start",
        contentIndex: 0,
        partial: structuredClone(partial),
      });

      const chars = Array.from(fullText);
      const chunkSize = 3;
      for (let i = 0; i < chars.length; i += chunkSize) {
        if (options?.signal?.aborted) {
          partial.stopReason = "aborted";
          partial.errorMessage = "Aborted by God Console";
          stream.push({ type: "error", reason: "aborted", error: partial });
          stream.end(partial);
          return;
        }
        const delta = chars.slice(i, i + chunkSize).join("");
        (partial.content[0] as { type: "text"; text: string }).text += delta;
        stream.push({
          type: "text_delta",
          contentIndex: 0,
          delta,
          partial: structuredClone(partial),
        });
        await new Promise((r) => setTimeout(r, 18));
      }

      stream.push({
        type: "text_end",
        contentIndex: 0,
        content: fullText,
        partial: structuredClone(partial),
      });
      stream.push({ type: "done", reason: "stop", message: partial });
      stream.end(partial);
    })();

    return stream;
  };
}
