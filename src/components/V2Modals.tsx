import { useState } from "react";
import { Crown, ImagePlus, Loader2, Sparkles, Trophy, X } from "lucide-react";
import type {
  FighterId,
  FighterState,
  HallOfFameEntry,
} from "../../shared/types";

interface ScreenshotRevengeModalProps {
  open: boolean;
  onClose: () => void;
  onSubmit: (payload: {
    imageBase64: string;
    mimeType: string;
    extraContext: string;
  }) => Promise<void>;
}

export function ScreenshotRevengeModal({
  open,
  onClose,
  onSubmit,
}: ScreenshotRevengeModalProps) {
  const [preview, setPreview] = useState<string>("");
  const [mimeType, setMimeType] = useState("image/png");
  const [extraContext, setExtraContext] = useState("");
  const [loading, setLoading] = useState(false);

  if (!open) return null;

  const readFile = (file: File) => {
    setMimeType(file.type || "image/png");
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === "string") {
        setPreview(reader.result);
      }
    };
    reader.readAsDataURL(file);
  };

  const handleLaunch = async () => {
    if (!preview) return;
    setLoading(true);
    try {
      await onSubmit({
        imageBase64: preview,
        mimeType,
        extraContext,
      });
      setPreview("");
      setExtraContext("");
      onClose();
    } finally {
      setLoading(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4 backdrop-blur-sm"
      onPaste={(e) => {
        const item = Array.from(e.clipboardData.items).find((i) =>
          i.type.startsWith("image/"),
        );
        const file = item?.getAsFile();
        if (file) readFile(file);
      }}
    >
      <div className="w-full max-w-lg rounded-2xl border border-fuchsia-500/40 bg-zinc-950 p-5 shadow-2xl">
        <div className="mb-4 flex items-center justify-between">
          <div>
            <h3 className="text-base font-black text-zinc-100">
              📸 聊天记录截图 · 多模态赛博嘴替复仇
            </h3>
            <p className="text-xs text-zinc-400">
              拖入或 Ctrl+V 粘贴奇葩甲方/前任/亲戚聊天截图，AI 自动识图 1:1 复刻并替你连本带利骂回去！
            </p>
          </div>
          <button
            onClick={onClose}
            className="rounded-lg p-1 text-zinc-400 hover:bg-zinc-800 hover:text-zinc-100 cursor-pointer"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <label
          onDragOver={(e) => e.preventDefault()}
          onDrop={(e) => {
            e.preventDefault();
            const f = e.dataTransfer.files?.[0];
            if (f && f.type.startsWith("image/")) readFile(f);
          }}
          className="flex min-h-[180px] cursor-pointer flex-col items-center justify-center rounded-2xl border-2 border-dashed border-zinc-700 bg-zinc-900/60 p-4 text-center transition hover:border-fuchsia-400"
        >
          <input
            type="file"
            accept="image/*"
            className="hidden"
            onChange={(e) => {
              const f = e.target.files?.[0];
              if (f) readFile(f);
            }}
          />
          {preview ? (
            <img
              src={preview}
              alt="chat screenshot preview"
              className="max-h-56 rounded-xl border border-zinc-700 object-contain"
            />
          ) : (
            <div className="space-y-2 text-zinc-400">
              <ImagePlus className="mx-auto h-10 w-10 text-fuchsia-400" />
              <div className="text-xs font-semibold text-zinc-200">
                点击选择图片 / 拖拽截图至此 / 直接 Ctrl+V 粘贴截图
              </div>
              <div className="text-[11px] text-zinc-500">
                支持 PNG / JPG / WebP，DeepSeek V4.1 多模态直读
              </div>
            </div>
          )}
        </label>

        <div className="mt-3 space-y-1 text-xs">
          <span className="text-zinc-400">补充吐槽背景（可选）</span>
          <input
            value={extraContext}
            onChange={(e) => setExtraContext(e.target.value)}
            placeholder="例如：这是我奇葩甲方凌晨2点发来的，预算就给300还让我感恩..."
            className="w-full rounded-xl border border-zinc-800 bg-zinc-900 px-3 py-2 text-zinc-100 focus:border-fuchsia-500 focus:outline-none"
          />
        </div>

        <div className="mt-5 flex justify-end gap-2">
          <button
            onClick={onClose}
            className="rounded-xl border border-zinc-700 px-4 py-2 text-xs font-semibold text-zinc-300 hover:bg-zinc-800 cursor-pointer"
          >
            取消
          </button>
          <button
            disabled={!preview || loading}
            onClick={() => void handleLaunch()}
            className="flex items-center gap-1.5 rounded-xl bg-gradient-to-r from-rose-600 to-fuchsia-600 px-4 py-2 text-xs font-black text-white hover:opacity-90 disabled:opacity-40 cursor-pointer"
          >
            {loading ? (
              <>
                <Loader2 className="h-3.5 w-3.5 animate-spin" /> AI 正在识图建局...
              </>
            ) : (
              <>
                <Sparkles className="h-3.5 w-3.5" /> 立刻开启复仇局！
              </>
            )}
          </button>
        </div>
      </div>
    </div>
  );
}

interface GauntletHallModalProps {
  open: boolean;
  fighterA: FighterState;
  fighterB: FighterState;
  entries: HallOfFameEntry[];
  onClose: () => void;
  onAdvance: (winnerId?: FighterId) => Promise<void>;
}

export function GauntletHallModal({
  open,
  fighterA,
  fighterB,
  entries,
  onClose,
  onAdvance,
}: GauntletHallModalProps) {
  const [busy, setBusy] = useState(false);

  if (!open) return null;

  const triggerAdvance = async (winnerId?: FighterId) => {
    setBusy(true);
    try {
      await onAdvance(winnerId);
      onClose();
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4 backdrop-blur-sm">
      <div className="flex max-h-[85vh] w-full max-w-2xl flex-col rounded-2xl border border-amber-500/40 bg-zinc-950 p-5 shadow-2xl">
        <div className="mb-4 flex items-center justify-between">
          <div>
            <h3 className="flex items-center gap-2 text-base font-black text-amber-200">
              <Trophy className="h-5 w-5 text-amber-400" />
              🏟️ 车轮战缝合怪天梯 & 疯人院名人堂
            </h3>
            <p className="text-xs text-zinc-400">
              败者当场格式化，胜者永久吸收对手的「灵魂污染缝合基因」直接迎战下一位新挑战者！
            </p>
          </div>
          <button
            onClick={onClose}
            className="rounded-lg p-1 text-zinc-400 hover:bg-zinc-800 hover:text-zinc-100 cursor-pointer"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Advance Current Match */}
        <div className="mb-4 rounded-xl border border-zinc-800 bg-zinc-900/70 p-3.5">
          <div className="mb-2 text-xs font-bold text-zinc-300">
            ⚔️ 结算本场，立即进入车轮战下一关：
          </div>
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
            <button
              disabled={busy}
              onClick={() => void triggerAdvance("A")}
              className="rounded-xl border border-rose-500/50 bg-rose-500/15 px-3 py-2 text-xs font-bold text-rose-200 hover:bg-rose-500/30 cursor-pointer"
            >
              🏆 判 {fighterA.avatar} {fighterA.name} 胜出晋级
            </button>
            <button
              disabled={busy}
              onClick={() => void triggerAdvance("B")}
              className="rounded-xl border border-cyan-500/50 bg-cyan-500/15 px-3 py-2 text-xs font-bold text-cyan-200 hover:bg-cyan-500/30 cursor-pointer"
            >
              🏆 判 {fighterB.avatar} {fighterB.name} 胜出晋级
            </button>
            <button
              disabled={busy}
              onClick={() => void triggerAdvance(undefined)}
              className="rounded-xl bg-gradient-to-r from-amber-500 to-orange-500 px-3 py-2 text-xs font-black text-zinc-950 hover:opacity-90 cursor-pointer"
            >
              ⚡ 按综合战力自动晋级
            </button>
          </div>
        </div>

        {/* Hall of Fame Leaderboard */}
        <div className="min-h-0 flex-1 overflow-y-auto space-y-2">
          <div className="text-xs font-bold text-zinc-400">
            👑 疯人院历史缝合怪连胜榜（持久化本地）
          </div>
          {entries.length === 0 ? (
            <div className="rounded-xl border border-zinc-800 bg-zinc-900/40 p-6 text-center text-xs text-zinc-500">
              还没有诞生的缝合怪冠军——点击上方按钮结算第一场车轮战吧！
            </div>
          ) : (
            entries.map((e, i) => (
              <div
                key={e.id}
                className="rounded-xl border border-zinc-800 bg-zinc-900/60 p-3"
              >
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-2">
                    <span className="flex h-6 w-6 items-center justify-center rounded-full bg-amber-500/20 font-mono text-xs font-black text-amber-300">
                      #{i + 1}
                    </span>
                    <span className="text-xl">{e.avatar}</span>
                    <div>
                      <div className="flex items-center gap-1.5 text-xs font-bold text-zinc-100">
                        {e.name}
                        <span className="inline-flex items-center gap-0.5 rounded bg-amber-500/20 px-1.5 py-0.5 text-[10px] text-amber-300">
                          <Crown className="h-2.5 w-2.5" /> {e.winStreak} 连胜
                        </span>
                      </div>
                      <div className="text-[10px] text-zinc-400">
                        手下败将：{e.defeatedOpponents.join("、")} · 巅峰股价 ¥
                        {e.peakStock.toFixed(1)}
                      </div>
                    </div>
                  </div>
                </div>
                {e.stitchedTraits.length > 0 && (
                  <div className="mt-2 flex flex-wrap gap-1">
                    {e.stitchedTraits.map((t, idx) => (
                      <span
                        key={idx}
                        className="rounded-md border border-fuchsia-500/30 bg-fuchsia-500/10 px-2 py-0.5 text-[10px] text-fuchsia-200"
                      >
                        🧬 {t}
                      </span>
                    ))}
                  </div>
                )}
              </div>
            ))
          )}
        </div>
      </div>
    </div>
  );
}
