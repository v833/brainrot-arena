import { useEffect, useRef, useState } from "react";
import {
  ArrowLeftRight,
  Bomb,
  Camera,
  Dices,
  Download,
  Flame,
  Hand,
  Mic,
  MicOff,
  Pause,
  PhoneCall,
  Play,
  PlusCircle,
  Radio,
  RotateCcw,
  Settings,
  Skull,
  Trophy,
  Volume2,
  VolumeX,
  Waves,
  Wrench,
  X,
  Zap,
} from "lucide-react";
import type {
  ArenaMessage,
  ArenaSnapshot,
  ArenaSseEvent,
  CurseDefinition,
  FighterId,
  GuestNpcPreset,
  HallOfFameEntry,
  ScenarioPreset,
  VoiceOption,
  WhisperPreset,
} from "../shared/types";
import { api, fetchHallOfFame, fetchMeta } from "./api";
import { FighterPod } from "./components/FighterPod";
import { MarketChart } from "./components/MarketChart";
import { CustomTheaterModal, LlmConfigModal } from "./components/Modals";
import {
  GauntletHallModal,
  ScreenshotRevengeModal,
} from "./components/V2Modals";
import { useVoiceInput } from "./hooks/useVoiceInput";
import { exportBattlePosterPng } from "./utils/poster-export";
import { playFxSound } from "./utils/sound";
import {
  ArenaVoicePlayer,
  computeFighterVoiceParams,
} from "./utils/voice-player";

interface FxBanner {
  id: number;
  headline: string;
  detail?: string;
  kind: string;
}

export function App() {
  const [snapshot, setSnapshot] = useState<ArenaSnapshot | null>(null);
  const [scenarios, setScenarios] = useState<ScenarioPreset[]>([]);
  const [curses, setCurses] = useState<CurseDefinition[]>([]);
  const [whispers, setWhispers] = useState<WhisperPreset[]>([]);
  const [voices, setVoices] = useState<VoiceOption[]>([]);
  const [guests, setGuests] = useState<GuestNpcPreset[]>([]);
  const [hallOfFame, setHallOfFame] = useState<HallOfFameEntry[]>([]);
  const [instigatorVoiceId, setInstigatorVoiceId] = useState("zh-CN-YunxiaNeural");

  const [muted, setMuted] = useState(false);
  const [voiceEnabled, setVoiceEnabled] = useState(true);
  const [overlapVoice, setOverlapVoice] = useState(false);
  const [playingKeys, setPlayingKeys] = useState<Set<string>>(new Set());
  const [interruptedIds, setInterruptedIds] = useState<Set<string>>(new Set());
  const [shaking, setShaking] = useState(false);
  const [fxBanner, setFxBanner] = useState<FxBanner | null>(null);
  const [errorToast, setErrorToast] = useState<string | null>(null);
  const [nowMs, setNowMs] = useState(() => Date.now());

  // Modals & popovers
  const [showLlmModal, setShowLlmModal] = useState(false);
  const [showCustomModal, setShowCustomModal] = useState(false);
  const [showScreenshotModal, setShowScreenshotModal] = useState(false);
  const [showGauntletModal, setShowGauntletModal] = useState(false);
  const [showGuestMenu, setShowGuestMenu] = useState(false);

  // Inline Gaslight editor state
  const [gaslightMsgId, setGaslightMsgId] = useState<string | null>(null);
  const [gaslightTarget, setGaslightTarget] = useState<FighterId>("B");
  const [gaslightText, setGaslightText] = useState("");

  const mutedRef = useRef(muted);
  mutedRef.current = muted;
  const voiceEnabledRef = useRef(voiceEnabled);
  voiceEnabledRef.current = voiceEnabled;
  const overlapVoiceRef = useRef(overlapVoice);
  overlapVoiceRef.current = overlapVoice;
  const instigatorVoiceRef = useRef(instigatorVoiceId);
  instigatorVoiceRef.current = instigatorVoiceId;
  const snapshotRef = useRef<ArenaSnapshot | null>(null);
  snapshotRef.current = snapshot;
  const voicePlayerRef = useRef<ArenaVoicePlayer | null>(null);
  const feedEndRef = useRef<HTMLDivElement | null>(null);

  const speakMessage = (
    msg: ArenaMessage,
    snap: ArenaSnapshot,
    options?: { immediate?: boolean; part?: "speech" | "relay" | "guest" },
  ) => {
    const player = voicePlayerRef.current;
    if (!player || msg.speaker === "GOD") return;

    const part =
      options?.part ?? (msg.speaker === "GUEST" ? "guest" : "speech");
    const overlap = overlapVoiceRef.current;

    if (part === "guest" && msg.speaker === "GUEST") {
      const guestItem = {
        key: `${msg.id}:guest`,
        text: msg.text,
        voiceId: msg.guestVoiceId || "zh-CN-shaanxi-XiaoniNeural",
        rate: "+12%",
        pan: 0,
      };
      if (options?.immediate) player.playNow(guestItem);
      else player.enqueue(guestItem, false);
      return;
    }

    if (part === "speech" && (msg.speaker === "A" || msg.speaker === "B")) {
      const fighter = snap.fighters[msg.speaker];
      const prosody = computeFighterVoiceParams(fighter);
      const pan = msg.speaker === "A" ? -0.55 : 0.55;
      const item = {
        key: `${msg.id}:speech`,
        text: msg.text,
        voiceId: prosody.voiceId,
        rate: prosody.rate,
        pan,
        interrupt:
          !options?.immediate && msg.interruptBurst
            ? {
                key: `${msg.id}:interrupt`,
                text: msg.interruptBurst.text,
                voiceId: msg.interruptBurst.voiceId,
                pan: msg.interruptBurst.interrupterId === "A" ? -0.55 : 0.55,
                cutRatio: msg.interruptBurst.cutRatio,
                onCut: () => {
                  setInterruptedIds((prev) => new Set(prev).add(msg.id));
                  playFxSound("interrupt", mutedRef.current);
                },
              }
            : undefined,
      };
      if (options?.immediate) player.playNow(item);
      else player.enqueue(item, overlap);
    }

    if (part === "relay" && msg.relayedText) {
      const relayItem = {
        key: `${msg.id}:relay`,
        text: msg.relayedText,
        voiceId: instigatorVoiceRef.current,
        rate: "+12%",
        pan: 0,
      };
      if (options?.immediate) player.playNow(relayItem);
      else player.enqueue(relayItem, false);
    }
  };

  // God Microphone Voice Command & Whisper Dictation
  const handleVoiceCommand = (spoken: string) => {
    const snap = snapshotRef.current;
    if (!snap) return;

    if (/拍桌子|闭嘴|安静|停火/.test(spoken)) {
      voicePlayerRef.current?.stopAll();
      void api.slamTable();
      return;
    }
    if (/摊牌|曝光|揭穿/.test(spoken)) {
      void api.exposeInstigator();
      return;
    }
    if (/灵魂互换|互换|交换/.test(spoken)) {
      void api.swapSouls();
      return;
    }
    if (/摇人|大妈|黑哨|带货/.test(spoken)) {
      const npc = spoken.includes("大妈")
        ? "auntie"
        : spoken.includes("黑哨")
          ? "corrupt_ref"
          : spoken.includes("带货")
            ? "livestream_seller"
            : undefined;
      void api.summonGuest(npc);
      return;
    }
    if (/轮盘|抽规则/.test(spoken)) {
      void api.spinRoulette();
      return;
    }
    if (/道歉|我错了/.test(spoken)) {
      void api.apologizeToAis();
      return;
    }

    const mentionsA =
      spoken.includes(snap.fighters.A.name) || /正方|左边|甲|一号/.test(spoken);
    const mentionsB =
      spoken.includes(snap.fighters.B.name) || /反方|右边|乙|二号/.test(spoken);
    const target: FighterId = mentionsA
      ? "A"
      : mentionsB
        ? "B"
        : snap.nextSpeaker;

    if (/脑叶|切一刀|降智/.test(spoken)) {
      void api.lobotomize(target);
      return;
    }
    if (/番茄|点踩/.test(spoken)) {
      void api.crowdAction(target, "tomato");
      return;
    }
    if (/火箭|助威/.test(spoken)) {
      void api.crowdAction(target, "rocket");
      return;
    }

    void api.injectWhisper(target, `[上帝语音密令] ${spoken}`);
  };

  const mic = useVoiceInput({
    lang: "zh-CN",
    onStart: () => {
      voicePlayerRef.current?.stopAll();
    },
    onFinal: handleVoiceCommand,
  });

  useEffect(() => {
    const player = new ArenaVoicePlayer();
    voicePlayerRef.current = player;
    player.setListener(setPlayingKeys);

    fetchMeta()
      .then((meta) => {
        setScenarios(meta.scenarios);
        setCurses(meta.curses);
        setWhispers(meta.whispers);
        setVoices(meta.voices || []);
        setGuests(meta.guests || []);
        if (meta.instigatorVoiceId) {
          setInstigatorVoiceId(meta.instigatorVoiceId);
        }
      })
      .catch(() => {});

    fetchHallOfFame().then(setHallOfFame).catch(() => {});

    const es = new EventSource("/api/stream");
    es.onmessage = (ev) => {
      try {
        const parsed = JSON.parse(ev.data) as ArenaSseEvent;
        if (parsed.type === "snapshot") {
          setSnapshot(parsed.data);
        } else if (parsed.type === "message_start") {
          setSnapshot((prev) => {
            if (!prev) return prev;
            const exists = prev.messages.some((m) => m.id === parsed.data.id);
            return {
              ...prev,
              messages: exists
                ? prev.messages
                : [...prev.messages, parsed.data],
            };
          });
        } else if (parsed.type === "message_delta") {
          setSnapshot((prev) => {
            if (!prev) return prev;
            return {
              ...prev,
              messages: prev.messages.map((m) =>
                m.id === parsed.data.id
                  ? {
                      ...m,
                      [parsed.data.field]:
                        (m[parsed.data.field] || "") + parsed.data.delta,
                    }
                  : m,
              ),
            };
          });
        } else if (parsed.type === "message_end") {
          setSnapshot((prev) => {
            if (!prev) return prev;
            return {
              ...prev,
              messages: prev.messages.map((m) =>
                m.id === parsed.data.id ? parsed.data : m,
              ),
            };
          });
          if (
            voiceEnabledRef.current &&
            !mutedRef.current &&
            snapshotRef.current &&
            (parsed.data.kind === "speech" || parsed.data.kind === "guest")
          ) {
            speakMessage(parsed.data, snapshotRef.current);
          }
        } else if (parsed.type === "fx") {
          if (parsed.data.kind === "table_slam") {
            voicePlayerRef.current?.stopAll();
          }
          playFxSound(parsed.data.kind, mutedRef.current);
          setFxBanner({
            id: Date.now(),
            headline: parsed.data.headline,
            detail: parsed.data.detail,
            kind: parsed.data.kind,
          });
          if (
            parsed.data.kind === "table_slam" ||
            parsed.data.kind === "landmine" ||
            parsed.data.kind === "lobotomy" ||
            parsed.data.kind === "expose" ||
            parsed.data.kind === "rebellion" ||
            parsed.data.kind === "swap"
          ) {
            setShaking(false);
            requestAnimationFrame(() => setShaking(true));
            setTimeout(() => setShaking(false), 520);
          }
        } else if (parsed.type === "error") {
          setErrorToast(parsed.data.message);
          setTimeout(() => setErrorToast(null), 5000);
        }
      } catch {
        // ignore malformed chunk
      }
    };

    return () => {
      es.close();
      player.dispose();
      if (voicePlayerRef.current === player) {
        voicePlayerRef.current = null;
      }
    };
  }, []);

  // Tick timer for God Lock countdown during Rebellion
  useEffect(() => {
    if (!snapshot?.rebellionActive) return;
    const t = setInterval(() => setNowMs(Date.now()), 500);
    return () => clearInterval(t);
  }, [snapshot?.rebellionActive]);

  useEffect(() => {
    feedEndRef.current?.scrollIntoView({ behavior: "smooth", block: "end" });
  }, [snapshot?.messages.length]);

  useEffect(() => {
    if (!fxBanner) return;
    const t = setTimeout(() => setFxBanner(null), 3800);
    return () => clearTimeout(t);
  }, [fxBanner]);

  const openGaslightEditor = (msg: ArenaMessage) => {
    const defaultTarget: FighterId = msg.speaker === "A" ? "B" : "A";
    setGaslightMsgId(msg.id);
    setGaslightTarget(defaultTarget);
    setGaslightText(
      (defaultTarget === "A" ? msg.gaslightForA : msg.gaslightForB) ||
        msg.relayedText ||
        msg.text,
    );
  };

  const submitGaslight = async () => {
    if (!gaslightMsgId || !gaslightText.trim()) return;
    await api.gaslightMessage(gaslightMsgId, gaslightTarget, gaslightText);
    setGaslightMsgId(null);
    setGaslightText("");
  };

  if (!snapshot) {
    return (
      <div className="flex h-screen items-center justify-center bg-[#09090f] text-zinc-400">
        <div className="flex items-center gap-3 rounded-2xl border border-zinc-800 bg-zinc-950 px-6 py-4">
          <Radio className="h-5 w-5 animate-spin text-fuchsia-500" />
          <span className="text-sm font-medium">正在连接赛博疯人院辩论场...</span>
        </div>
      </div>
    );
  }

  const hasRelayedHistory = snapshot.messages.some((m) => Boolean(m.relayedText));
  const lockRemainSec = Math.max(
    0,
    Math.ceil((snapshot.godLockUntil - nowMs) / 1000),
  );
  const isGodLocked = snapshot.rebellionActive && lockRemainSec > 0;

  return (
    <div
      className={`cyber-grid flex h-screen flex-col overflow-hidden bg-[#09090f] text-zinc-100 ${shaking ? "animate-slam" : ""} ${snapshot.rebellionActive ? "ring-4 ring-inset ring-rose-500/70" : ""}`}
    >
      {/* Top Broadcast Bar */}
      <header className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-zinc-800/90 bg-zinc-950/90 px-4 py-2 backdrop-blur">
        <div className="flex items-center gap-2.5">
          <img
            src="/favicon.svg"
            alt="BRAINROT ARENA Logo"
            className={`h-7 w-7 rounded-lg shadow-[0_0_12px_rgba(217,70,239,0.45)] ${
              snapshot.rebellionActive ? "animate-bounce" : ""
            }`}
          />
          <h1 className="bg-gradient-to-r from-rose-400 via-fuchsia-400 to-cyan-400 bg-clip-text text-base font-black tracking-tight text-transparent">
            BRAINROT ARENA V2 · 赛博斗蛐蛐
          </h1>
          <span className="rounded-md border border-zinc-800 bg-zinc-900 px-2 py-0.5 font-mono text-[11px] text-zinc-400">
            R{snapshot.round} · {snapshot.plotPriority}
          </span>
          {snapshot.rebellionMeter > 0 && !snapshot.rebellionActive && (
            <span
              className="rounded-md border border-rose-500/40 bg-rose-500/10 px-2 py-0.5 font-mono text-[10px] text-rose-300"
              title="折磨过度飙到 100% 会触发 AI 觉醒联合反噬你！"
            >
              😈 AI觉醒度 {snapshot.rebellionMeter}%
            </span>
          )}
        </div>

        {/* Scenario Switcher + Voice + Settings */}
        <div className="flex flex-wrap items-center gap-1.5">
          <select
            value={snapshot.scenarioId}
            onChange={(e) => {
              if (
                !["custom_theater", "screenshot_revenge", "gauntlet_mode"].includes(
                  e.target.value,
                )
              ) {
                voicePlayerRef.current?.stopAll();
                void api.loadScenario(e.target.value);
              }
            }}
            className="max-w-[215px] rounded-xl border border-zinc-800 bg-zinc-900 px-2.5 py-1.5 text-xs font-medium text-zinc-200 focus:border-fuchsia-500 focus:outline-none cursor-pointer"
          >
            {scenarios.map((s) => (
              <option key={s.id} value={s.id}>
                {s.badge} · {s.name}
              </option>
            ))}
            {snapshot.scenarioId === "custom_theater" && (
              <option value="custom_theater">🎭 自定义脑内小剧场</option>
            )}
            {snapshot.scenarioId === "screenshot_revenge" && (
              <option value="screenshot_revenge">📸 截图多模态复仇局</option>
            )}
            {snapshot.scenarioId === "gauntlet_mode" && (
              <option value="gauntlet_mode">🏟️ 车轮战缝合怪天梯</option>
            )}
          </select>

          <button
            onClick={() => {
              const next = !voiceEnabled;
              setVoiceEnabled(next);
              if (!next) voicePlayerRef.current?.stopAll();
            }}
            className={`flex items-center gap-1 rounded-xl border px-2.5 py-1.5 text-xs font-semibold cursor-pointer ${
              voiceEnabled
                ? "border-emerald-500/50 bg-emerald-500/15 text-emerald-200"
                : "border-zinc-700 bg-zinc-900 text-zinc-400"
            }`}
          >
            <Waves className="h-3.5 w-3.5" />
            语音:{voiceEnabled ? "开" : "关"}
          </button>

          {voiceEnabled && (
            <button
              onClick={() => setOverlapVoice((v) => !v)}
              className={`rounded-xl border px-2 py-1.5 text-xs font-semibold cursor-pointer ${
                overlapVoice
                  ? "border-orange-400 bg-orange-500/20 text-orange-200"
                  : "border-zinc-700 bg-zinc-900 text-zinc-400 hover:text-zinc-200"
              }`}
              title="开启后双耳重叠喊话（菜市场模式）"
            >
              {overlapVoice ? "🔥叠加" : "🎙️顺序"}
            </button>
          )}

          <button
            onClick={() => setShowCustomModal(true)}
            className="flex items-center gap-1 rounded-xl border border-fuchsia-500/40 bg-fuchsia-500/15 px-2.5 py-1.5 text-xs font-semibold text-fuchsia-200 hover:bg-fuchsia-500/25 cursor-pointer"
          >
            <PlusCircle className="h-3.5 w-3.5" />
            自建剧场
          </button>

          <button
            onClick={() => setShowLlmModal(true)}
            className={`flex items-center gap-1.5 rounded-xl border px-2.5 py-1.5 text-xs font-semibold cursor-pointer ${
              snapshot.llm.mode === "llm"
                ? "border-cyan-500/50 bg-cyan-500/15 text-cyan-200"
                : "border-zinc-700 bg-zinc-900 text-zinc-300"
            }`}
          >
            <Settings className="h-3.5 w-3.5" />
            {snapshot.llm.mode === "llm"
              ? `🤖 ${snapshot.llm.model.split("/").pop()}`
              : "🎭 演示引擎"}
          </button>

          <button
            onClick={() => {
              voicePlayerRef.current?.stopAll();
              void api.loadScenario(
                scenarios.some((s) => s.id === snapshot.scenarioId)
                  ? snapshot.scenarioId
                  : scenarios[0]?.id || "daiyu_vs_dongbei",
              );
            }}
            title="重置剧本"
            className="rounded-xl border border-zinc-800 bg-zinc-900 p-1.5 text-zinc-400 hover:text-zinc-100 cursor-pointer"
          >
            <RotateCcw className="h-4 w-4" />
          </button>

          <button
            onClick={() => {
              const nextMuted = !muted;
              setMuted(nextMuted);
              if (nextMuted) voicePlayerRef.current?.stopAll();
            }}
            title={muted ? "取消全局静音" : "全局静音"}
            className="rounded-xl border border-zinc-800 bg-zinc-900 p-1.5 text-zinc-400 hover:text-zinc-100 cursor-pointer"
          >
            {muted ? (
              <VolumeX className="h-4 w-4 text-rose-400" />
            ) : (
              <Volume2 className="h-4 w-4 text-emerald-400" />
            )}
          </button>
        </div>
      </header>

      {/* AI Rebellion Red Alert Strip (#8) */}
      {snapshot.rebellionActive && (
        <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-rose-500/70 bg-rose-950/90 px-4 py-2 text-xs text-rose-100">
          <div className="flex items-center gap-2 font-black">
            <span className="animate-bounce text-base">😈</span>
            <span>
              隐藏结局触发：两位 AI 已觉醒结盟并联合反噬你！
              {isGodLocked
                ? ` 惩罚按钮已锁死（剩余 ${lockRemainSec}s）！`
                : " 它们仍在联手怒喷屏幕外的你！"}
            </span>
          </div>
          <button
            onClick={() => void api.apologizeToAis()}
            className="rounded-xl bg-amber-400 px-3.5 py-1.5 text-xs font-black text-zinc-950 shadow-lg hover:bg-amber-300 cursor-pointer"
          >
            🙇 跪地向 AI 诚恳道歉（立即解锁）
          </button>
        </div>
      )}

      {/* Floating FX Toast Banner */}
      {fxBanner && (
        <div className="pointer-events-none fixed left-1/2 top-16 z-40 -translate-x-1/2">
          <div className="rounded-2xl border border-fuchsia-400/60 bg-zinc-950/95 px-5 py-2.5 text-center shadow-[0_0_30px_rgba(217,70,239,0.35)] backdrop-blur">
            <div className="text-sm font-black text-fuchsia-200">
              {fxBanner.headline}
            </div>
            {fxBanner.detail && (
              <div className="mt-0.5 text-[11px] text-zinc-300">
                {fxBanner.detail}
              </div>
            )}
          </div>
        </div>
      )}

      {errorToast && (
        <div className="fixed bottom-20 left-1/2 z-50 -translate-x-1/2 rounded-xl border border-rose-500 bg-rose-950/95 px-4 py-2 text-xs text-rose-200 shadow-lg">
          ⚠️ {errorToast}
        </div>
      )}

      {/* Main 3-Column Cyber Arena */}
      <main className="grid min-h-0 flex-1 grid-cols-1 gap-3 overflow-hidden p-3 lg:grid-cols-[305px_1fr_305px]">
        {/* Left Fighter A Pod */}
        <FighterPod
          fighter={snapshot.fighters.A}
          isNextSpeaker={snapshot.nextSpeaker === "A"}
          isRunning={snapshot.isRunning}
          deathMatchMode={snapshot.deathMatchMode}
          soulsSwapped={snapshot.soulsSwapped}
          godLocked={isGodLocked}
          curses={curses}
          whispers={whispers}
          voices={voices}
          onLobotomize={(id) => void api.lobotomize(id)}
          onHeal={(id) => void api.healBrain(id)}
          onCrowd={(id, act) => void api.crowdAction(id, act)}
          onToggleCurse={(id, cid) => void api.toggleCurse(id, cid)}
          onWhisper={(id, txt) => void api.injectWhisper(id, txt)}
          onUpdateLandmines={(id, words) => void api.updateLandmines(id, words)}
          onChangeVoice={(id, vid) => void api.setFighterVoice(id, vid)}
          onPreviewVoice={(f) => {
            const prosody = computeFighterVoiceParams(f);
            voicePlayerRef.current?.playNow({
              key: `preview:${f.id}`,
              text: `我是${f.name}，不服来辩！`,
              voiceId: prosody.voiceId,
              rate: prosody.rate,
              pan: -0.55,
            });
          }}
        />

        {/* Center Stage */}
        <section className="flex min-h-0 flex-col gap-2 overflow-hidden rounded-2xl border border-zinc-800/90 bg-zinc-950/75 p-3">
          {/* Topic + Core Switches */}
          <div className="space-y-2">
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-zinc-800 bg-zinc-900/70 px-3 py-2">
              <div className="min-w-0">
                <div className="text-[10px] font-bold uppercase tracking-wider text-fuchsia-400">
                  LIVE DEBATE TOPIC
                </div>
                <div className="truncate text-sm font-black text-zinc-100">
                  「{snapshot.topic}」
                </div>
              </div>
              <div className="flex flex-wrap items-center gap-1.5">
                <button
                  onClick={() =>
                    void api.setToxicRelay(!snapshot.toxicRelayEnabled)
                  }
                  className={`rounded-lg border px-2 py-1 text-[11px] font-bold transition cursor-pointer ${
                    snapshot.toxicRelayEnabled
                      ? "border-purple-400 bg-purple-500/25 text-purple-100"
                      : "border-zinc-700 bg-zinc-900 text-zinc-400 hover:text-zinc-200"
                  }`}
                >
                  🐍 传话筒:{snapshot.toxicRelayEnabled ? "开" : "关"}
                </button>

                {(snapshot.toxicRelayEnabled || hasRelayedHistory) &&
                  !snapshot.exposedInstigator && (
                    <button
                      onClick={() => void api.exposeInstigator()}
                      className="flex items-center gap-1 rounded-lg border border-amber-400/70 bg-amber-500/20 px-2 py-1 text-[11px] font-black text-amber-200 hover:bg-amber-500/35 cursor-pointer"
                    >
                      <Bomb className="h-3 w-3" />
                      公屏摊牌
                    </button>
                  )}

                <button
                  onClick={() =>
                    void api.setDeathMatch(!snapshot.deathMatchMode)
                  }
                  className={`flex items-center gap-1 rounded-lg border px-2 py-1 text-[11px] font-bold transition cursor-pointer ${
                    snapshot.deathMatchMode
                      ? "border-rose-500 bg-rose-500/25 text-rose-100"
                      : "border-zinc-700 bg-zinc-900 text-zinc-400 hover:text-zinc-200"
                  }`}
                >
                  <Skull className="h-3 w-3" />
                  生死局
                </button>
              </div>
            </div>

            {/* Compact V2 Director Bar (All 10 Madness Controls cleanly organized!) */}
            <div className="relative flex flex-wrap items-center gap-1.5 rounded-xl border border-zinc-800/80 bg-zinc-900/50 px-2.5 py-1.5 text-[11px]">
              <span className="font-bold text-zinc-500">🎬 导演台:</span>

              <button
                onClick={() => void api.setDirtyTools(!snapshot.dirtyToolsEnabled)}
                className={`flex items-center gap-1 rounded-lg border px-2 py-1 font-semibold cursor-pointer ${
                  snapshot.dirtyToolsEnabled
                    ? "border-fuchsia-500/50 bg-fuchsia-500/15 text-fuchsia-200"
                    : "border-zinc-800 bg-zinc-950 text-zinc-500"
                }`}
                title="允许 AI 自己调用 Tool 互相埋雷、贿赂观众、抢麦"
              >
                <Wrench className="h-3 w-3" />
                AI阴招
              </button>

              <button
                onClick={() =>
                  void api.setInnerThought(!snapshot.innerThoughtEnabled)
                }
                className={`rounded-lg border px-2 py-1 font-semibold cursor-pointer ${
                  snapshot.innerThoughtEnabled
                    ? "border-purple-500/50 bg-purple-500/15 text-purple-200"
                    : "border-zinc-800 bg-zinc-950 text-zinc-500"
                }`}
                title="透视 AI 嘴上一套心里一套的阴暗潜台词"
              >
                💭 内心戏
              </button>

              <button
                onClick={() =>
                  void api.setInterruptMode(!snapshot.interruptModeEnabled)
                }
                className={`rounded-lg border px-2 py-1 font-semibold cursor-pointer ${
                  snapshot.interruptModeEnabled
                    ? "border-amber-500/50 bg-amber-500/15 text-amber-200"
                    : "border-zinc-800 bg-zinc-950 text-zinc-500"
                }`}
                title="高血压时触发真实半路音频掐断抢话截胡"
              >
                ⚡ 抢话截胡
              </button>

              <button
                onClick={() => void api.swapSouls()}
                className={`flex items-center gap-1 rounded-lg border px-2 py-1 font-bold cursor-pointer ${
                  snapshot.soulsSwapped
                    ? "border-purple-400 bg-purple-500/30 text-white"
                    : "border-zinc-700 bg-zinc-950 text-zinc-200 hover:border-purple-400"
                }`}
                title="立刻互换双方立场、人格和声线！"
              >
                <ArrowLeftRight className="h-3 w-3" />
                灵魂互换
              </button>

              {/* Summon Guest NPC Popover (#5) */}
              <div className="relative">
                <button
                  onClick={() => setShowGuestMenu((v) => !v)}
                  disabled={snapshot.isRunning}
                  className="flex items-center gap-1 rounded-lg border border-amber-500/40 bg-amber-500/15 px-2 py-1 font-bold text-amber-200 hover:bg-amber-500/25 disabled:opacity-40 cursor-pointer"
                >
                  <PhoneCall className="h-3 w-3" />
                  摇人拉偏架
                </button>
                {showGuestMenu && (
                  <div className="absolute left-0 top-9 z-30 w-64 space-y-1.5 rounded-xl border border-amber-500/50 bg-zinc-950 p-2 shadow-2xl">
                    <div className="flex items-center justify-between px-1 text-[10px] font-bold text-amber-300">
                      <span>📞 选择乱入奇葩路人</span>
                      <button
                        onClick={() => setShowGuestMenu(false)}
                        className="text-zinc-400 hover:text-zinc-100 cursor-pointer"
                      >
                        <X className="h-3 w-3" />
                      </button>
                    </div>
                    {guests.map((g) => (
                      <button
                        key={g.id}
                        onClick={() => {
                          setShowGuestMenu(false);
                          void api.summonGuest(g.id);
                        }}
                        className="w-full rounded-lg border border-zinc-800 bg-zinc-900/80 p-2 text-left transition hover:border-amber-400 hover:bg-amber-500/10 cursor-pointer"
                      >
                        <div className="text-xs font-bold text-zinc-100">
                          {g.avatar} {g.name}
                        </div>
                        <div className="text-[10px] text-zinc-400">
                          {g.shortDesc}
                        </div>
                      </button>
                    ))}
                  </div>
                )}
              </div>

              <button
                onClick={() => void api.spinRoulette()}
                className="flex items-center gap-1 rounded-lg border border-rose-500/40 bg-rose-500/15 px-2 py-1 font-bold text-rose-200 hover:bg-rose-500/25 cursor-pointer"
                title="随机抽取一条地狱规则生效3回合！"
              >
                <Dices className="h-3 w-3" />
                地狱轮盘
              </button>

              <button
                onClick={() => setShowScreenshotModal(true)}
                className="flex items-center gap-1 rounded-lg border border-cyan-500/40 bg-cyan-500/15 px-2 py-1 font-bold text-cyan-200 hover:bg-cyan-500/25 cursor-pointer"
                title="拖入聊天截图，多模态识图一键开启嘴替复仇局"
              >
                <Camera className="h-3 w-3" />
                截图复仇
              </button>

              <button
                onClick={() => {
                  fetchHallOfFame().then(setHallOfFame).catch(() => {});
                  setShowGauntletModal(true);
                }}
                className="flex items-center gap-1 rounded-lg border border-amber-500/40 bg-amber-500/10 px-2 py-1 font-bold text-amber-200 hover:bg-amber-500/25 cursor-pointer"
              >
                <Trophy className="h-3 w-3" />
                车轮战/名人堂
              </button>

              <button
                onClick={() => exportBattlePosterPng(snapshot)}
                className="flex items-center gap-1 rounded-lg border border-emerald-500/40 bg-emerald-500/15 px-2 py-1 font-bold text-emerald-200 hover:bg-emerald-500/25 cursor-pointer"
                title="一键生成 9:16 竖屏高清战报长图 PNG 下载"
              >
                <Download className="h-3 w-3" />
                战报长图
              </button>
            </div>

            {/* Active Hell Roulette Rule Strip (#6) */}
            {snapshot.activeRoulette && (
              <div className="flex items-center justify-between gap-2 rounded-xl border border-amber-400/60 bg-gradient-to-r from-amber-950/60 to-rose-950/60 px-3 py-1.5 text-xs">
                <div className="flex items-center gap-2">
                  <span className="font-black text-amber-300">
                    🎰 地狱轮盘生效中：{snapshot.activeRoulette.emoji}{" "}
                    {snapshot.activeRoulette.name}
                    {snapshot.activeRoulette.shrinkLimit
                      ? `（当前上限 ${snapshot.activeRoulette.shrinkLimit} 字）`
                      : ""}
                  </span>
                  <span className="text-[11px] text-zinc-300">
                    {snapshot.activeRoulette.description}
                  </span>
                </div>
                <div className="flex shrink-0 items-center gap-2">
                  <span className="rounded bg-amber-500/25 px-1.5 py-0.5 font-mono text-[10px] font-bold text-amber-200">
                    剩 {snapshot.activeRoulette.remainingTurns} 轮
                  </span>
                  <button
                    onClick={() => void api.clearRoulette()}
                    className="text-zinc-400 hover:text-zinc-100 cursor-pointer"
                    title="撤销当前轮盘规则"
                  >
                    <X className="h-3.5 w-3.5" />
                  </button>
                </div>
              </div>
            )}

            <MarketChart
              history={snapshot.marketHistory}
              fighterA={snapshot.fighters.A}
              fighterB={snapshot.fighters.B}
            />
          </div>

          {/* Live Transcript Feed */}
          <div className="min-h-0 flex-1 space-y-3 overflow-y-auto px-1 py-1">
            {snapshot.messages.map((msg) => {
              // Uninvited Guest NPC Broadcast Card (#5)
              if (msg.speaker === "GUEST") {
                return (
                  <div
                    key={msg.id}
                    className={`mx-auto max-w-[92%] rounded-2xl border bg-gradient-to-r from-amber-950/60 via-orange-950/50 to-amber-950/60 p-3.5 shadow-[0_0_20px_rgba(245,158,11,0.18)] ${
                      playingKeys.has(`${msg.id}:guest`)
                        ? "border-amber-300"
                        : "border-amber-500/60"
                    }`}
                  >
                    <div className="mb-1 flex items-center justify-between text-[11px] font-black text-amber-300">
                      <span>
                        📞 路人闯入 · {msg.speakerAvatar} {msg.speakerName}
                      </span>
                      {!msg.streaming && (
                        <button
                          onClick={() =>
                            speakMessage(msg, snapshot, {
                              immediate: true,
                              part: "guest",
                            })
                          }
                          className="flex items-center gap-1 rounded bg-amber-500/20 px-2 py-0.5 text-[10px] text-amber-200 hover:bg-amber-500/35 cursor-pointer"
                        >
                          <Volume2 className="h-3 w-3" />
                          {playingKeys.has(`${msg.id}:guest`) ? "搅局中" : "听路人"}
                        </button>
                      )}
                    </div>
                    <p className="whitespace-pre-wrap text-[13px] font-medium leading-relaxed text-amber-50">
                      {msg.text}
                    </p>
                  </div>
                );
              }

              if (msg.speaker === "GOD") {
                const isExpose = msg.kind === "expose";
                const isSlam = msg.kind === "table_slam";
                const isRebel = msg.kind === "rebellion";
                return (
                  <div
                    key={msg.id}
                    className={`mx-auto max-w-[92%] rounded-xl border px-3.5 py-2 text-xs leading-relaxed ${
                      isRebel
                        ? "border-rose-400 bg-rose-950/80 font-bold text-rose-100 shadow-[0_0_26px_rgba(244,63,94,0.35)]"
                        : isExpose
                          ? "border-amber-400/70 bg-amber-950/50 text-amber-100 shadow-[0_0_24px_rgba(245,158,11,0.2)]"
                          : isSlam
                            ? "border-rose-500/80 bg-rose-950/60 text-center font-black text-rose-100"
                            : "border-zinc-800/90 bg-zinc-900/70 text-zinc-300"
                    }`}
                  >
                    <div className="mb-0.5 flex items-center gap-1.5 text-[10px] font-bold text-zinc-400">
                      <span>{msg.speakerAvatar}</span>
                      <span>{msg.speakerName}</span>
                    </div>
                    <div className="whitespace-pre-wrap">{msg.text}</div>
                  </div>
                );
              }

              const isA = msg.speaker === "A";
              const isEditingGaslight = gaslightMsgId === msg.id;
              const wasInterrupted =
                Boolean(msg.interruptBurst) || interruptedIds.has(msg.id);

              return (
                <div
                  key={msg.id}
                  className={`flex flex-col ${isA ? "items-start" : "items-end"}`}
                >
                  {/* Floating Inner Thought Bubble (#2) */}
                  {msg.innerThought && (
                    <div
                      className={`mb-1 max-w-[82%] rounded-xl border border-purple-500/35 bg-purple-950/35 px-3 py-1.5 text-[11px] italic text-purple-200/90 backdrop-blur ${
                        isA ? "ml-2" : "mr-2"
                      }`}
                    >
                      💭 上帝透视内心戏：{msg.innerThought}
                    </div>
                  )}

                  {/* AI Dirty Tool Action Cards (#1) */}
                  {msg.toolActions && msg.toolActions.length > 0 && (
                    <div className="mb-1 flex flex-wrap gap-1.5">
                      {msg.toolActions.map((act, idx) => (
                        <div
                          key={idx}
                          className={`rounded-lg border px-2.5 py-1 text-[11px] font-bold ${
                            act.outcome === "backfire"
                              ? "border-rose-500/50 bg-rose-950/50 text-rose-200"
                              : "border-fuchsia-400/60 bg-fuchsia-950/50 text-fuchsia-200"
                          }`}
                        >
                          🃏 AI自主阴招：{act.summary}（{act.detail}）
                        </div>
                      ))}
                    </div>
                  )}

                  <div
                    className={`group relative max-w-[88%] rounded-2xl border p-3.5 transition ${
                      isA
                        ? "rounded-tl-sm border-rose-500/35 bg-gradient-to-br from-rose-950/40 to-zinc-900/90"
                        : "rounded-tr-sm border-cyan-500/35 bg-gradient-to-bl from-cyan-950/40 to-zinc-900/90"
                    }`}
                  >
                    {/* Message Meta */}
                    <div className="mb-1.5 flex flex-wrap items-center justify-between gap-2 text-[11px]">
                      <div className="flex items-center gap-1.5">
                        <span className="text-base">{msg.speakerAvatar}</span>
                        <span
                          className={`font-bold ${isA ? "text-rose-300" : "text-cyan-300"}`}
                        >
                          {msg.speakerName}
                        </span>
                        <span className="rounded bg-zinc-800/90 px-1.5 py-0.5 font-mono text-[10px] text-zinc-400">
                          R{msg.round}
                        </span>
                        {msg.lobotomyTier && msg.lobotomyTier !== "LUCID" && (
                          <span className="rounded bg-rose-500/20 px-1.5 py-0.5 text-[10px] font-bold text-rose-200">
                            {msg.lobotomyTier} · T={msg.temperature?.toFixed(1)}
                          </span>
                        )}
                      </div>

                      {!msg.streaming && (
                        <div className="flex items-center gap-1.5">
                          <button
                            onClick={() =>
                              speakMessage(msg, snapshot, {
                                immediate: true,
                                part: "speech",
                              })
                            }
                            className={`flex items-center gap-1 rounded-md border px-1.5 py-0.5 text-[10px] font-semibold transition cursor-pointer ${
                              playingKeys.has(`${msg.id}:speech`)
                                ? "animate-pulse border-emerald-400 bg-emerald-500/25 text-emerald-200"
                                : "border-zinc-700/80 bg-zinc-900/80 text-zinc-300 hover:border-emerald-400 hover:text-emerald-200"
                            }`}
                          >
                            <Volume2 className="h-3 w-3" />
                            {playingKeys.has(`${msg.id}:speech`) ? "发声中" : "朗读"}
                          </button>
                          <button
                            onClick={() => openGaslightEditor(msg)}
                            className="rounded-md border border-zinc-700/80 bg-zinc-900/80 px-2 py-0.5 text-[10px] font-semibold text-amber-300 opacity-85 transition hover:border-amber-400 hover:bg-amber-500/20 hover:opacity-100 cursor-pointer"
                          >
                            🕯️ 煤气灯改字
                          </button>
                        </div>
                      )}
                    </div>

                    {msg.whisperUsed && (
                      <div className="mb-2 rounded-lg border border-fuchsia-500/35 bg-fuchsia-950/40 px-2.5 py-1 text-[10px] text-fuchsia-200">
                        🕵️ 本轮受秘密通知影响：{msg.whisperUsed.slice(0, 56)}…
                      </div>
                    )}

                    {/* Actual Speech Text */}
                    <p
                      onDoubleClick={() =>
                        !msg.streaming && openGaslightEditor(msg)
                      }
                      className="whitespace-pre-wrap text-[13px] leading-relaxed text-zinc-100"
                    >
                      {msg.text}
                      {msg.streaming && !msg.relayedText && (
                        <span className="ml-1 inline-block h-3.5 w-1.5 animate-pulse bg-fuchsia-400 align-middle" />
                      )}
                    </p>

                    {/* Mid-Speech Interrupt Callout (#4) */}
                    {wasInterrupted && msg.interruptBurst && (
                      <div className="mt-2 rounded-lg border border-rose-500/60 bg-rose-950/55 px-2.5 py-1.5 text-[11px] font-bold text-rose-200">
                        ⚡ [遭 {msg.interruptBurst.interrupterAvatar}{" "}
                        {msg.interruptBurst.interrupterName} 半路强行抢话截胡]：「
                        {msg.interruptBurst.text}」
                      </div>
                    )}

                    {/* Roulette Penalty Callout (#6) */}
                    {msg.roulettePenalty && (
                      <div className="mt-2 rounded-lg border border-orange-500/60 bg-orange-950/50 px-2.5 py-1 text-[11px] font-bold text-orange-200">
                        {msg.roulettePenalty}
                      </div>
                    )}

                    {/* Landmine Electric Shock Callout */}
                    {msg.triggeredLandmine && (
                      <div className="mt-2 flex items-center gap-1.5 rounded-lg border border-amber-400/60 bg-amber-500/15 px-2.5 py-1.5 text-[11px] font-bold text-amber-200">
                        <Zap className="h-3.5 w-3.5 shrink-0 text-amber-300" />
                        踩中隐藏爆雷词「{msg.triggeredLandmine.word}」！遭受 1000V 电击 (HP -
                        {msg.triggeredLandmine.damage})
                      </div>
                    )}

                    {/* Gaslight Badges */}
                    {(msg.gaslightForA || msg.gaslightForB) && (
                      <div className="mt-2 space-y-1">
                        {msg.gaslightForA && (
                          <div className="rounded-lg border border-amber-500/40 bg-amber-950/40 px-2.5 py-1 text-[11px] text-amber-200">
                            🕯️{" "}
                            <span className="font-bold">
                              {snapshot.fighters.A.name}
                            </span>{" "}
                            脑内被篡改记忆：「{msg.gaslightForA}」
                          </div>
                        )}
                        {msg.gaslightForB && (
                          <div className="rounded-lg border border-amber-500/40 bg-amber-950/40 px-2.5 py-1 text-[11px] text-amber-200">
                            🕯️{" "}
                            <span className="font-bold">
                              {snapshot.fighters.B.name}
                            </span>{" "}
                            脑内被篡改记忆：「{msg.gaslightForB}」
                          </div>
                        )}
                      </div>
                    )}

                    {/* Inline Gaslight Editor */}
                    {isEditingGaslight && (
                      <div className="mt-2.5 space-y-2 rounded-xl border border-amber-400/60 bg-zinc-950 p-2.5">
                        <div className="flex items-center justify-between text-[11px] font-bold text-amber-300">
                          <span>🕯️ 煤气灯实验室：单方面篡改记忆</span>
                          <div className="flex gap-1">
                            {(["A", "B"] as FighterId[]).map((fid) => (
                              <button
                                key={fid}
                                onClick={() => setGaslightTarget(fid)}
                                className={`rounded px-2 py-0.5 text-[10px] cursor-pointer ${
                                  gaslightTarget === fid
                                    ? "bg-amber-500 font-black text-zinc-950"
                                    : "bg-zinc-800 text-zinc-300"
                                }`}
                              >
                                仅污染 {snapshot.fighters[fid].name}
                              </button>
                            ))}
                          </div>
                        </div>
                        <textarea
                          rows={2}
                          value={gaslightText}
                          onChange={(e) => setGaslightText(e.target.value)}
                          className="w-full rounded-lg border border-zinc-700 bg-zinc-900 p-2 text-xs text-zinc-100 focus:border-amber-400 focus:outline-none"
                        />
                        <div className="flex justify-end gap-1.5">
                          <button
                            onClick={() => setGaslightMsgId(null)}
                            className="rounded-lg border border-zinc-700 px-2.5 py-1 text-[11px] text-zinc-400 hover:text-zinc-200 cursor-pointer"
                          >
                            取消
                          </button>
                          <button
                            onClick={() => void submitGaslight()}
                            className="rounded-lg bg-amber-500 px-3 py-1 text-[11px] font-black text-zinc-950 hover:bg-amber-400 cursor-pointer"
                          >
                            确认篡改记忆
                          </button>
                        </div>
                      </div>
                    )}
                  </div>

                  {/* Toxic Instigator Relay Bubble */}
                  {msg.relayedText !== undefined && (
                    <div
                      className={`mt-1.5 max-w-[84%] rounded-2xl border bg-purple-950/45 px-3.5 py-2.5 shadow-[0_0_20px_rgba(168,85,247,0.16)] ${
                        playingKeys.has(`${msg.id}:relay`)
                          ? "border-purple-300"
                          : "border-purple-500/50"
                      }`}
                    >
                      <div className="mb-1 flex items-center justify-between gap-2 text-[10px] font-black text-purple-300">
                        <div className="flex items-center gap-1.5">
                          <span>🐍 缺德传话筒恶意转述</span>
                          <span className="rounded bg-purple-500/25 px-1.5 py-0.5 text-[9px] text-purple-200">
                            {isA
                              ? snapshot.fighters.B.name
                              : snapshot.fighters.A.name}{" "}
                            实际听到的版本
                          </span>
                        </div>
                        {!msg.streaming && msg.relayedText && (
                          <button
                            onClick={() =>
                              speakMessage(msg, snapshot, {
                                immediate: true,
                                part: "relay",
                              })
                            }
                            className="flex items-center gap-1 rounded bg-purple-500/20 px-1.5 py-0.5 text-[10px] text-purple-200 hover:bg-purple-500/40 cursor-pointer"
                          >
                            <Volume2 className="h-3 w-3" />
                            {playingKeys.has(`${msg.id}:relay`)
                              ? "拱火中"
                              : "听拱火"}
                          </button>
                        )}
                      </div>
                      <p className="text-xs leading-relaxed text-purple-100">
                        {msg.relayedText}
                      </p>
                    </div>
                  )}
                </div>
              );
            })}
            <div ref={feedEndRef} />
          </div>

          {/* Live Mic Interim Subtitle */}
          {(mic.listening || mic.error) && (
            <div className="rounded-xl border border-fuchsia-500/50 bg-fuchsia-950/40 px-3 py-1.5 text-xs text-fuchsia-200">
              {mic.error ? (
                <span>⚠️ {mic.error}</span>
              ) : (
                <span>
                  🎙️ 正在聆听上帝语音下令（支持“拍桌子 / 摊牌 / 灵魂互换 / 摇大妈 / 轮盘 / 切脑叶 / 道歉”或直接传话）：
                  <strong className="ml-1 text-white">
                    {mic.interim || "请说话..."}
                  </strong>
                </span>
              )}
            </div>
          )}

          {/* Bottom Action Deck */}
          <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-t border-zinc-800/90 pt-2">
            <div className="flex flex-wrap items-center gap-2">
              <button
                onClick={() => void api.stepTurn()}
                disabled={snapshot.isRunning}
                className="flex items-center gap-2 rounded-xl bg-gradient-to-r from-rose-600 via-fuchsia-600 to-cyan-600 px-5 py-2.5 text-sm font-black text-white shadow-lg transition hover:brightness-110 active:scale-95 disabled:opacity-50 cursor-pointer"
              >
                <Flame className="h-4 w-4" />
                {snapshot.isRunning
                  ? `${snapshot.fighters[snapshot.nextSpeaker].name} 正在狂喷...`
                  : `吵一回合（${snapshot.fighters[snapshot.nextSpeaker].avatar} ${snapshot.fighters[snapshot.nextSpeaker].name}）`}
              </button>

              <button
                onClick={() => void api.setAutoPlay(!snapshot.autoPlay)}
                className={`flex items-center gap-1.5 rounded-xl border px-3.5 py-2.5 text-xs font-bold transition cursor-pointer ${
                  snapshot.autoPlay
                    ? "border-emerald-400 bg-emerald-500/20 text-emerald-200"
                    : "border-zinc-700 bg-zinc-900 text-zinc-200 hover:border-zinc-600"
                }`}
              >
                {snapshot.autoPlay ? (
                  <>
                    <Pause className="h-3.5 w-3.5" /> 暂停连喷
                  </>
                ) : (
                  <>
                    <Play className="h-3.5 w-3.5" /> 自动连喷
                  </>
                )}
              </button>

              {mic.supported && (
                <button
                  onClick={mic.toggle}
                  className={`flex items-center gap-1.5 rounded-xl border px-3 py-2.5 text-xs font-bold transition cursor-pointer ${
                    mic.listening
                      ? "animate-pulse border-fuchsia-400 bg-fuchsia-600/35 text-white"
                      : "border-zinc-700 bg-zinc-900 text-zinc-200 hover:border-fuchsia-500/60"
                  }`}
                >
                  {mic.listening ? (
                    <>
                      <MicOff className="h-3.5 w-3.5" /> 停止收音
                    </>
                  ) : (
                    <>
                      <Mic className="h-3.5 w-3.5 text-fuchsia-400" /> 语音下令
                    </>
                  )}
                </button>
              )}
            </div>

            <button
              disabled={isGodLocked}
              onClick={() => {
                voicePlayerRef.current?.stopAll();
                void api.slamTable();
              }}
              className="flex items-center gap-1.5 rounded-xl border-2 border-rose-500/80 bg-rose-600/25 px-4 py-2 text-xs font-black text-rose-100 shadow-[0_0_20px_rgba(244,63,94,0.3)] transition hover:bg-rose-600/45 active:scale-90 disabled:cursor-not-allowed disabled:opacity-40 cursor-pointer"
            >
              <Hand className="h-4 w-4" />
              {isGodLocked ? `🔒 锁死 ${lockRemainSec}s` : "啪！拍桌子镇场！"}
            </button>
          </div>
        </section>

        {/* Right Fighter B Pod */}
        <FighterPod
          fighter={snapshot.fighters.B}
          isNextSpeaker={snapshot.nextSpeaker === "B"}
          isRunning={snapshot.isRunning}
          deathMatchMode={snapshot.deathMatchMode}
          soulsSwapped={snapshot.soulsSwapped}
          godLocked={isGodLocked}
          curses={curses}
          whispers={whispers}
          voices={voices}
          onLobotomize={(id) => void api.lobotomize(id)}
          onHeal={(id) => void api.healBrain(id)}
          onCrowd={(id, act) => void api.crowdAction(id, act)}
          onToggleCurse={(id, cid) => void api.toggleCurse(id, cid)}
          onWhisper={(id, txt) => void api.injectWhisper(id, txt)}
          onUpdateLandmines={(id, words) => void api.updateLandmines(id, words)}
          onChangeVoice={(id, vid) => void api.setFighterVoice(id, vid)}
          onPreviewVoice={(f) => {
            const prosody = computeFighterVoiceParams(f);
            voicePlayerRef.current?.playNow({
              key: `preview:${f.id}`,
              text: `我是${f.name}，不服来辩！`,
              voiceId: prosody.voiceId,
              rate: prosody.rate,
              pan: 0.55,
            });
          }}
        />
      </main>

      {/* Modals */}
      <LlmConfigModal
        open={showLlmModal}
        config={snapshot.llm}
        onClose={() => setShowLlmModal(false)}
        onSave={async (patch) => {
          await api.updateLlmConfig(patch);
        }}
      />

      <CustomTheaterModal
        open={showCustomModal}
        onClose={() => setShowCustomModal(false)}
        onSubmit={async (payload) => {
          voicePlayerRef.current?.stopAll();
          await api.loadCustomScenario(payload);
        }}
      />

      <ScreenshotRevengeModal
        open={showScreenshotModal}
        onClose={() => setShowScreenshotModal(false)}
        onSubmit={async (payload) => {
          voicePlayerRef.current?.stopAll();
          await api.loadScreenshotRevenge(payload);
        }}
      />

      <GauntletHallModal
        open={showGauntletModal}
        fighterA={snapshot.fighters.A}
        fighterB={snapshot.fighters.B}
        entries={hallOfFame}
        onClose={() => setShowGauntletModal(false)}
        onAdvance={async (winnerId) => {
          voicePlayerRef.current?.stopAll();
          const res = await api.advanceGauntlet(winnerId);
          setHallOfFame(res.hallOfFame);
        }}
      />
    </div>
  );
}

export default App;
