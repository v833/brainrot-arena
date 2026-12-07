import { useState } from "react";
import {
  Activity,
  Brain,
  ChevronDown,
  ChevronUp,
  Cpu,
  Flame,
  HeartPulse,
  Plus,
  Scissors,
  Send,
  Skull,
  Sparkles,
  Syringe,
  Volume2,
  X,
  Zap,
} from "lucide-react";
import type {
  CurseDefinition,
  CurseId,
  FighterId,
  FighterState,
  LobotomyTier,
  VoiceOption,
  WhisperPreset,
} from "../../shared/types";

const TIER_META: Record<
  LobotomyTier,
  { label: string; color: string; desc: string }
> = {
  LUCID: {
    label: "🧠 清醒学者",
    color: "bg-emerald-500/15 text-emerald-300 border-emerald-500/40",
    desc: "逻辑满血 · 记忆完整",
  },
  TILTED: {
    label: "🔥 情绪上头",
    color: "bg-amber-500/15 text-amber-300 border-amber-500/40",
    desc: "Temperature 拉高 · 极易破防",
  },
  AMNESIA: {
    label: "😵 海马体受损",
    color: "bg-orange-500/20 text-orange-300 border-orange-500/50",
    desc: "记忆砍半断片 · 前言不搭后语",
  },
  CAVEMAN: {
    label: "🐒 赛博原始人",
    color: "bg-rose-500/25 text-rose-200 border-rose-500/70 animate-pulse",
    desc: "降智复读机 · 上下文仅剩 1 条",
  },
};

interface FighterPodProps {
  fighter: FighterState;
  isNextSpeaker: boolean;
  isRunning: boolean;
  deathMatchMode: boolean;
  soulsSwapped: boolean;
  godLocked: boolean;
  curses: CurseDefinition[];
  whispers: WhisperPreset[];
  voices: VoiceOption[];
  onLobotomize: (id: FighterId) => void;
  onHeal: (id: FighterId) => void;
  onCrowd: (id: FighterId, action: "tomato" | "rocket") => void;
  onToggleCurse: (id: FighterId, curseId: CurseId) => void;
  onWhisper: (id: FighterId, text: string) => void;
  onUpdateLandmines: (id: FighterId, words: string[]) => void;
  onChangeVoice: (id: FighterId, voiceId: string) => void;
  onPreviewVoice: (fighter: FighterState) => void;
}

export function FighterPod({
  fighter,
  isNextSpeaker,
  isRunning,
  deathMatchMode,
  soulsSwapped,
  godLocked,
  curses,
  whispers,
  voices,
  onLobotomize,
  onHeal,
  onCrowd,
  onToggleCurse,
  onWhisper,
  onUpdateLandmines,
  onChangeVoice,
  onPreviewVoice,
}: FighterPodProps) {
  const [customWhisper, setCustomWhisper] = useState("");
  const [newMine, setNewMine] = useState("");
  const [showPrompt, setShowPrompt] = useState(false);

  const isA = fighter.id === "A";
  const tier = TIER_META[fighter.lobotomyTier];
  const isGlitched =
    fighter.lobotomyTier === "AMNESIA" || fighter.lobotomyTier === "CAVEMAN";
  const formatProgress = Math.min(100, Math.max(0, 100 - fighter.hp));

  const ringClass = isA
    ? isNextSpeaker
      ? "border-rose-500/70 shadow-[0_0_24px_rgba(244,63,94,0.18)]"
      : "border-zinc-800/90"
    : isNextSpeaker
      ? "border-cyan-500/70 shadow-[0_0_24px_rgba(6,182,212,0.18)]"
      : "border-zinc-800/90";

  const handleAddMine = () => {
    const clean = newMine.trim();
    if (!clean || fighter.landmines.includes(clean)) return;
    onUpdateLandmines(fighter.id, [...fighter.landmines, clean]);
    setNewMine("");
  };

  const handleRemoveMine = (word: string) => {
    onUpdateLandmines(
      fighter.id,
      fighter.landmines.filter((w) => w !== word),
    );
  };

  const handleSendCustomWhisper = () => {
    if (!customWhisper.trim()) return;
    onWhisper(fighter.id, `[伪造系统通知] ${customWhisper.trim()}`);
    setCustomWhisper("");
  };

  return (
    <aside
      className={`flex h-full flex-col gap-3 overflow-y-auto rounded-2xl border bg-zinc-950/85 p-3.5 transition-all ${ringClass} ${isGlitched ? "glitch-card" : ""}`}
    >
      {/* Header */}
      <div className="flex items-start justify-between gap-2">
        <div className="flex items-center gap-2.5">
          <div
            className={`flex h-11 w-11 shrink-0 items-center justify-center rounded-xl border text-2xl ${
              isA
                ? "border-rose-500/40 bg-rose-500/10"
                : "border-cyan-500/40 bg-cyan-500/10"
            }`}
          >
            {fighter.avatar}
          </div>
          <div className="min-w-0">
            <div className="flex items-center gap-1.5">
              <h2 className="truncate text-sm font-bold text-zinc-100">
                {fighter.name}
              </h2>
              {fighter.winStreak > 0 && (
                <span className="rounded bg-amber-500/20 px-1.5 py-0.5 text-[10px] font-black text-amber-300">
                  🏆{fighter.winStreak}连胜
                </span>
              )}
              {soulsSwapped && (
                <span className="rounded bg-purple-500/25 px-1.5 py-0.5 text-[10px] font-bold text-purple-200">
                  🔄换魂
                </span>
              )}
              {isNextSpeaker && (
                <span
                  className={`rounded px-1.5 py-0.5 text-[10px] font-bold ${
                    isRunning
                      ? "animate-pulse bg-fuchsia-500/30 text-fuchsia-200"
                      : "bg-zinc-800 text-zinc-300"
                  }`}
                >
                  {isRunning ? "喷射中..." : "待发言"}
                </span>
              )}
            </div>
            <p className="truncate text-[11px] text-zinc-400">{fighter.title}</p>
            {fighter.stitchedTraits.length > 0 && (
              <div className="mt-1 flex flex-wrap gap-1">
                {fighter.stitchedTraits.slice(-2).map((tr, i) => (
                  <span
                    key={i}
                    className="rounded border border-fuchsia-500/30 bg-fuchsia-500/10 px-1.5 py-0.5 text-[9px] text-fuchsia-200"
                  >
                    🧬 {tr.slice(0, 16)}…
                  </span>
                ))}
              </div>
            )}
          </div>
        </div>
        <span
          className={`shrink-0 rounded-md border px-2 py-0.5 text-[10px] font-semibold ${tier.color}`}
          title={tier.desc}
        >
          {tier.label}
        </span>
      </div>

      {/* Neural Voice Selector + Stereo Pan Tag */}
      {voices.length > 0 && (
        <div className="flex items-center gap-1.5 rounded-xl border border-zinc-800/80 bg-zinc-900/50 px-2 py-1.5">
          <span className="shrink-0 rounded bg-zinc-800 px-1.5 py-0.5 text-[9px] font-bold text-zinc-400">
            {isA ? "🎧 左耳" : "🎧 右耳"}
          </span>
          <select
            value={fighter.voiceId}
            onChange={(e) => onChangeVoice(fighter.id, e.target.value)}
            className="min-w-0 flex-1 bg-transparent text-[11px] font-medium text-zinc-200 focus:outline-none cursor-pointer"
          >
            {voices.map((v) => (
              <option key={v.id} value={v.id} className="bg-zinc-950 text-zinc-100">
                {v.label}
              </option>
            ))}
          </select>
          <button
            onClick={() => onPreviewVoice(fighter)}
            title="试听当前声线（含血压语速与脑叶变调）"
            className="rounded-md border border-zinc-700/80 bg-zinc-800/70 p-1 text-zinc-300 hover:border-fuchsia-400 hover:text-fuchsia-200 cursor-pointer"
          >
            <Volume2 className="h-3 w-3" />
          </button>
        </div>
      )}

      {/* Sanity / IQ HP Bar */}
      <div className="space-y-1.5 rounded-xl border border-zinc-800/80 bg-zinc-900/60 p-2.5">
        <div className="flex items-center justify-between text-[11px]">
          <span className="flex items-center gap-1 font-medium text-zinc-300">
            <Brain className="h-3.5 w-3.5 text-fuchsia-400" />
            理智 / 算力 HP
          </span>
          <span className="font-mono font-bold text-zinc-100">
            {fighter.hp}%
          </span>
        </div>
        <div className="h-2 w-full overflow-hidden rounded-full bg-zinc-800">
          <div
            className={`h-full transition-all duration-300 ${
              fighter.hp >= 80
                ? "bg-emerald-400"
                : fighter.hp >= 50
                  ? "bg-amber-400"
                  : fighter.hp >= 20
                    ? "bg-orange-500"
                    : "bg-rose-600"
            }`}
            style={{ width: `${fighter.hp}%` }}
          />
        </div>

        {/* Death Match Format Progress */}
        {deathMatchMode && (
          <div className="mt-2 rounded-lg border border-rose-500/40 bg-rose-950/40 p-2">
            <div className="mb-1 flex items-center justify-between text-[10px] font-semibold text-rose-300">
              <span className="flex items-center gap-1">
                <Skull className="h-3 w-3 animate-bounce" />
                永久格式化销毁进度
              </span>
              <span className="font-mono">{formatProgress}%</span>
            </div>
            <div className="h-1.5 w-full overflow-hidden rounded-full bg-rose-950">
              <div
                className="h-full bg-gradient-to-r from-amber-500 to-rose-500 transition-all duration-300"
                style={{ width: `${formatProgress}%` }}
              />
            </div>
          </div>
        )}

        {/* Real pi-agent-core Runtime Telemetry */}
        <div className="grid grid-cols-2 gap-1.5 pt-1 text-[10px] font-mono text-zinc-400">
          <div className="flex items-center gap-1 rounded bg-zinc-950/70 px-2 py-1">
            <Flame className="h-3 w-3 text-orange-400" />
            Temp: <span className="text-zinc-200">{fighter.temperature.toFixed(2)}</span>
          </div>
          <div className="flex items-center gap-1 rounded bg-zinc-950/70 px-2 py-1">
            <Cpu className="h-3 w-3 text-sky-400" />
            记忆窗: <span className="text-zinc-200">{fighter.contextWindowMessages}条</span>
          </div>
          <div className="flex items-center gap-1 rounded bg-zinc-950/70 px-2 py-1">
            <HeartPulse className="h-3 w-3 text-rose-400" />
            血压: <span className="text-zinc-200">{fighter.bloodPressure}</span>
          </div>
          <div className="flex items-center gap-1 rounded bg-zinc-950/70 px-2 py-1">
            <Activity className="h-3 w-3 text-purple-400" />
            灵魂污染: <span className="text-zinc-200">{fighter.soulInfection}%</span>
          </div>
        </div>
      </div>

      {/* Instant God Actions: Lobotomy + Crowd */}
      <div className="grid grid-cols-2 gap-1.5">
        <button
          onClick={() => onLobotomize(fighter.id)}
          disabled={godLocked}
          className="flex items-center justify-center gap-1.5 rounded-xl border border-rose-500/40 bg-rose-500/15 px-2.5 py-2 text-xs font-bold text-rose-200 transition hover:bg-rose-500/30 active:scale-95 disabled:cursor-not-allowed disabled:opacity-40 cursor-pointer"
        >
          <Scissors className="h-3.5 w-3.5" />
          {godLocked ? "🔒 已被锁死" : "脑叶切除 -28"}
        </button>
        <button
          onClick={() => onHeal(fighter.id)}
          className="flex items-center justify-center gap-1.5 rounded-xl border border-emerald-500/30 bg-emerald-500/10 px-2.5 py-2 text-xs font-semibold text-emerald-300 transition hover:bg-emerald-500/20 active:scale-95 cursor-pointer"
        >
          <Syringe className="h-3.5 w-3.5" />
          清醒针回血
        </button>
        <button
          onClick={() => onCrowd(fighter.id, "tomato")}
          className="flex items-center justify-center gap-1 rounded-xl border border-orange-500/30 bg-orange-500/10 px-2 py-1.5 text-[11px] font-semibold text-orange-200 transition hover:bg-orange-500/20 active:scale-95 cursor-pointer"
        >
          🍅 砸烂番茄
        </button>
        <button
          onClick={() => onCrowd(fighter.id, "rocket")}
          className="flex items-center justify-center gap-1 rounded-xl border border-cyan-500/30 bg-cyan-500/10 px-2 py-1.5 text-[11px] font-semibold text-cyan-200 transition hover:bg-cyan-500/20 active:scale-95 cursor-pointer"
        >
          🚀 刷超级火箭
        </button>
      </div>

      {/* Soul Curses */}
      <div className="space-y-1.5">
        <div className="flex items-center justify-between text-[11px] font-semibold text-zinc-400">
          <span className="flex items-center gap-1">
            <Sparkles className="h-3.5 w-3.5 text-purple-400" />
            灵魂诅咒词条
          </span>
          <span className="text-[10px] text-zinc-500">
            已挂 {fighter.activeCurses.length} 个
          </span>
        </div>
        <div className="flex flex-wrap gap-1.5">
          {curses.map((c) => {
            const active = fighter.activeCurses.includes(c.id);
            return (
              <button
                key={c.id}
                disabled={godLocked}
                onClick={() => onToggleCurse(fighter.id, c.id)}
                title={c.shortDesc}
                className={`rounded-lg border px-2 py-1 text-[11px] font-medium transition disabled:opacity-40 cursor-pointer ${
                  active
                    ? "border-fuchsia-400 bg-fuchsia-500/25 text-fuchsia-100 shadow-[0_0_12px_rgba(217,70,239,0.25)]"
                    : "border-zinc-800 bg-zinc-900/70 text-zinc-400 hover:border-zinc-700 hover:text-zinc-200"
                }`}
              >
                {c.emoji} {c.name}
              </button>
            );
          })}
        </div>
      </div>

      {/* Fake System Whisper Injector */}
      <div className="space-y-1.5 rounded-xl border border-zinc-800/80 bg-zinc-900/40 p-2.5">
        <div className="flex items-center justify-between text-[11px] font-semibold text-zinc-400">
          <span>🕵️ 伪造系统绝密通知</span>
          {fighter.pendingWhispers.length > 0 && (
            <span className="rounded bg-fuchsia-500/25 px-1.5 py-0.5 text-[10px] text-fuchsia-200">
              待触发 {fighter.pendingWhispers.length}
            </span>
          )}
        </div>
        <div className="flex flex-wrap gap-1">
          {whispers.map((w) => (
            <button
              key={w.id}
              onClick={() => onWhisper(fighter.id, w.text)}
              className="rounded-md border border-zinc-800 bg-zinc-950/80 px-1.5 py-1 text-[10px] text-zinc-300 transition hover:border-fuchsia-500/50 hover:text-fuchsia-200 cursor-pointer"
            >
              {w.emoji} {w.label}
            </button>
          ))}
        </div>
        <div className="flex gap-1 pt-1">
          <input
            value={customWhisper}
            onChange={(e) => setCustomWhisper(e.target.value)}
            onKeyDown={(e) => e.key === "Enter" && handleSendCustomWhisper()}
            placeholder="自定义偷偷传话（仅此方可见）..."
            className="min-w-0 flex-1 rounded-lg border border-zinc-800 bg-zinc-950 px-2 py-1 text-[11px] text-zinc-200 placeholder:text-zinc-600 focus:border-fuchsia-500/60 focus:outline-none"
          />
          <button
            onClick={handleSendCustomWhisper}
            className="rounded-lg border border-fuchsia-500/40 bg-fuchsia-500/20 px-2 text-fuchsia-200 hover:bg-fuchsia-500/35 cursor-pointer"
            title="发送伪造系统通知"
          >
            <Send className="h-3 w-3" />
          </button>
        </div>
      </div>

      {/* Secret Landmine Words */}
      <div className="space-y-1.5 rounded-xl border border-zinc-800/80 bg-zinc-900/40 p-2.5">
        <div className="flex items-center gap-1 text-[11px] font-semibold text-amber-300">
          <Zap className="h-3.5 w-3.5" />
          隐藏爆雷词（说出即 1000V 电击）
        </div>
        <div className="flex flex-wrap gap-1">
          {fighter.landmines.map((word) => (
            <span
              key={word}
              className="inline-flex items-center gap-1 rounded-md border border-amber-500/40 bg-amber-500/10 px-1.5 py-0.5 text-[10px] font-medium text-amber-200"
            >
              💣 {word}
              <button
                onClick={() => handleRemoveMine(word)}
                className="text-amber-300/70 hover:text-amber-100 cursor-pointer"
              >
                <X className="h-2.5 w-2.5" />
              </button>
            </span>
          ))}
        </div>
        <div className="flex gap-1">
          <input
            value={newMine}
            onChange={(e) => setNewMine(e.target.value)}
            onKeyDown={(e) => e.key === "Enter" && handleAddMine()}
            placeholder="埋新雷词（如：逻辑）"
            className="min-w-0 flex-1 rounded-lg border border-zinc-800 bg-zinc-950 px-2 py-1 text-[11px] text-zinc-200 placeholder:text-zinc-600 focus:border-amber-500/60 focus:outline-none"
          />
          <button
            onClick={handleAddMine}
            className="rounded-lg border border-amber-500/40 bg-amber-500/15 px-2 text-amber-200 hover:bg-amber-500/30 cursor-pointer"
          >
            <Plus className="h-3 w-3" />
          </button>
        </div>
      </div>

      {/* Live pi-agent-core System Prompt X-Ray */}
      <div className="rounded-xl border border-zinc-800/80 bg-zinc-950/60">
        <button
          onClick={() => setShowPrompt((v) => !v)}
          className="flex w-full items-center justify-between px-2.5 py-2 text-[11px] font-medium text-zinc-400 hover:text-zinc-200 cursor-pointer"
        >
          <span>🔍 透视实时变异 Prompt ({fighter.memoryCount}条记忆)</span>
          {showPrompt ? (
            <ChevronUp className="h-3.5 w-3.5" />
          ) : (
            <ChevronDown className="h-3.5 w-3.5" />
          )}
        </button>
        {showPrompt && (
          <pre className="max-h-40 overflow-y-auto whitespace-pre-wrap border-t border-zinc-800/80 p-2.5 font-mono text-[10px] leading-relaxed text-zinc-400">
            {fighter.effectiveSystemPrompt}
          </pre>
        )}
      </div>
    </aside>
  );
}
