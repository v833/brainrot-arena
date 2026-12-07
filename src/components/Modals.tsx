import { useState } from "react";
import { X } from "lucide-react";
import type { LlmConfigPublic, LlmConfigUpdate } from "../../shared/types";

interface LlmConfigModalProps {
  open: boolean;
  config: LlmConfigPublic;
  onClose: () => void;
  onSave: (patch: LlmConfigUpdate) => Promise<void>;
}

const PROVIDER_TEMPLATES = [
  {
    label: "Magpie · DeepSeek V4.1",
    baseUrl: "http://127.0.0.1:3425/v1",
    model: "workbuddy2api/deepseek-v4.1-flash",
    provider: "magpie",
    apiType: "openai-completions" as const,
  },
  {
    label: "DeepSeek 官方",
    baseUrl: "https://api.deepseek.com/v1",
    model: "deepseek-chat",
    provider: "deepseek",
    apiType: "openai-completions" as const,
  },
  {
    label: "OpenAI",
    baseUrl: "https://api.openai.com/v1",
    model: "gpt-4o-mini",
    provider: "openai",
    apiType: "openai-completions" as const,
  },
  {
    label: "OpenRouter",
    baseUrl: "https://openrouter.ai/api/v1",
    model: "anthropic/claude-3.5-haiku",
    provider: "openrouter",
    apiType: "openai-completions" as const,
  },
  {
    label: "Ollama 本地",
    baseUrl: "http://127.0.0.1:11434/v1",
    model: "qwen2.5:7b",
    provider: "openai",
    apiType: "openai-completions" as const,
  },
];

export function LlmConfigModal({
  open,
  config,
  onClose,
  onSave,
}: LlmConfigModalProps) {
  const [mode, setMode] = useState<"mock" | "llm">(config.mode);
  const [baseUrl, setBaseUrl] = useState(config.baseUrl);
  const [apiKey, setApiKey] = useState("");
  const [model, setModel] = useState(config.model);
  const [provider, setProvider] = useState(config.provider);
  const [apiType, setApiType] = useState(config.apiType);
  const [instigatorModel, setInstigatorModel] = useState(config.instigatorModel);
  const [lobotomyModel, setLobotomyModel] = useState(config.lobotomyModel);
  const [saving, setSaving] = useState(false);

  if (!open) return null;

  const handleSave = async () => {
    setSaving(true);
    try {
      await onSave({
        mode,
        baseUrl,
        apiKey: apiKey.trim() || undefined,
        model,
        provider,
        apiType,
        instigatorModel,
        lobotomyModel,
      });
      onClose();
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4 backdrop-blur-sm">
      <div className="w-full max-w-lg rounded-2xl border border-zinc-700/80 bg-zinc-950 p-5 shadow-2xl">
        <div className="mb-4 flex items-center justify-between">
          <div>
            <h3 className="text-base font-bold text-zinc-100">
              🔌 模型与推理引擎配置（pi-ai 驱动）
            </h3>
            <p className="text-xs text-zinc-400">
              支持零 Key 开箱即玩，或热切换为任意 OpenAI 兼容 / DeepSeek / Claude / Gemini 模型
            </p>
          </div>
          <button
            onClick={onClose}
            className="rounded-lg p-1 text-zinc-400 hover:bg-zinc-800 hover:text-zinc-100 cursor-pointer"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="mb-4 grid grid-cols-2 gap-2">
          <button
            onClick={() => setMode("mock")}
            className={`rounded-xl border p-3 text-left transition cursor-pointer ${
              mode === "mock"
                ? "border-fuchsia-500 bg-fuchsia-500/15 text-fuchsia-100"
                : "border-zinc-800 bg-zinc-900/60 text-zinc-400"
            }`}
          >
            <div className="text-sm font-bold">🎭 疯批演示引擎</div>
            <div className="mt-0.5 text-[11px] opacity-80">
              无需 API Key，秒级体验全套脑叶切除/传话筒/煤气灯整活
            </div>
          </button>
          <button
            onClick={() => setMode("llm")}
            className={`rounded-xl border p-3 text-left transition cursor-pointer ${
              mode === "llm"
                ? "border-cyan-500 bg-cyan-500/15 text-cyan-100"
                : "border-zinc-800 bg-zinc-900/60 text-zinc-400"
            }`}
          >
            <div className="text-sm font-bold">🤖 真实大模型对轰</div>
            <div className="mt-0.5 text-[11px] opacity-80">
              直连 @mariozechner/pi-ai，真模型互喷 + 实时降智切换
            </div>
          </button>
        </div>

        {mode === "llm" && (
          <div className="space-y-3">
            <div className="flex flex-wrap gap-1.5">
              {PROVIDER_TEMPLATES.map((tpl) => (
                <button
                  key={tpl.label}
                  onClick={() => {
                    setBaseUrl(tpl.baseUrl);
                    setModel(tpl.model);
                    setProvider(tpl.provider);
                    setApiType(tpl.apiType);
                  }}
                  className="rounded-lg border border-zinc-700 bg-zinc-900 px-2.5 py-1 text-[11px] text-zinc-300 hover:border-cyan-500/60 hover:text-cyan-200 cursor-pointer"
                >
                  ⚡ 填充 {tpl.label}
                </button>
              ))}
            </div>

            <div className="grid grid-cols-2 gap-2.5">
              <label className="col-span-2 block space-y-1 text-xs">
                <span className="text-zinc-400">API Base URL</span>
                <input
                  value={baseUrl}
                  onChange={(e) => setBaseUrl(e.target.value)}
                  className="w-full rounded-lg border border-zinc-800 bg-zinc-900 px-3 py-1.5 text-zinc-100 focus:border-cyan-500 focus:outline-none"
                />
              </label>

              <label className="col-span-2 block space-y-1 text-xs">
                <span className="text-zinc-400">
                  API Key{" "}
                  {config.hasApiKey && (
                    <span className="text-emerald-400">（服务端已配置，留空保持不变）</span>
                  )}
                </span>
                <input
                  type="password"
                  value={apiKey}
                  onChange={(e) => setApiKey(e.target.value)}
                  placeholder={config.hasApiKey ? "••••••••••••" : "sk-..."}
                  className="w-full rounded-lg border border-zinc-800 bg-zinc-900 px-3 py-1.5 text-zinc-100 focus:border-cyan-500 focus:outline-none"
                />
              </label>

              <label className="block space-y-1 text-xs">
                <span className="text-zinc-400">主辩手模型 ID</span>
                <input
                  value={model}
                  onChange={(e) => setModel(e.target.value)}
                  className="w-full rounded-lg border border-zinc-800 bg-zinc-900 px-3 py-1.5 text-zinc-100 focus:border-cyan-500 focus:outline-none"
                />
              </label>

              <label className="block space-y-1 text-xs">
                <span className="text-zinc-400">协议类型 (pi-ai)</span>
                <select
                  value={apiType}
                  onChange={(e) =>
                    setApiType(e.target.value as LlmConfigPublic["apiType"])
                  }
                  className="w-full rounded-lg border border-zinc-800 bg-zinc-900 px-3 py-1.5 text-zinc-100 focus:border-cyan-500 focus:outline-none"
                >
                  <option value="openai-completions">openai-completions</option>
                  <option value="openai-responses">openai-responses</option>
                  <option value="anthropic-messages">anthropic-messages</option>
                  <option value="google-generative-ai">google-generative-ai</option>
                </select>
              </label>

              <label className="block space-y-1 text-xs">
                <span className="text-zinc-400">🐍 传话筒模型（可选）</span>
                <input
                  value={instigatorModel}
                  onChange={(e) => setInstigatorModel(e.target.value)}
                  placeholder="留空同主模型"
                  className="w-full rounded-lg border border-zinc-800 bg-zinc-900 px-3 py-1.5 text-zinc-100 focus:border-cyan-500 focus:outline-none"
                />
              </label>

              <label className="block space-y-1 text-xs">
                <span className="text-zinc-400">🐒 脑叶切除降智模型（可选）</span>
                <input
                  value={lobotomyModel}
                  onChange={(e) => setLobotomyModel(e.target.value)}
                  placeholder="HP<20%时自动切换小模型"
                  className="w-full rounded-lg border border-zinc-800 bg-zinc-900 px-3 py-1.5 text-zinc-100 focus:border-cyan-500 focus:outline-none"
                />
              </label>
            </div>
          </div>
        )}

        <div className="mt-5 flex justify-end gap-2">
          <button
            onClick={onClose}
            className="rounded-xl border border-zinc-700 px-4 py-2 text-xs font-semibold text-zinc-300 hover:bg-zinc-800 cursor-pointer"
          >
            取消
          </button>
          <button
            onClick={handleSave}
            disabled={saving}
            className="rounded-xl bg-gradient-to-r from-fuchsia-600 to-cyan-600 px-4 py-2 text-xs font-bold text-white hover:opacity-90 disabled:opacity-50 cursor-pointer"
          >
            {saving ? "应用中..." : "保存并生效"}
          </button>
        </div>
      </div>
    </div>
  );
}

interface CustomTheaterModalProps {
  open: boolean;
  onClose: () => void;
  onSubmit: (payload: {
    topic: string;
    fighterA: { name: string; avatar: string; stance: string; basePersona: string };
    fighterB: { name: string; avatar: string; stance: string; basePersona: string };
    toxicRelayEnabled: boolean;
    deathMatchMode: boolean;
  }) => Promise<void>;
}

export function CustomTheaterModal({
  open,
  onClose,
  onSubmit,
}: CustomTheaterModalProps) {
  const [topic, setTopic] = useState("前任半夜发消息问“睡了吗”，到底要不要回？");
  const [nameA, setNameA] = useState("恋爱脑残党");
  const [avatarA, setAvatarA] = useState("🥺");
  const [stanceA, setStanceA] = useState("万一TA真的知错了呢？回一句又不会少块肉！");
  const [nameB, setNameB] = useState("清醒人间大嘴巴");
  const [avatarB, setAvatarB] = useState("👋");
  const [stanceB, setStanceB] = useState("半夜发消息纯属寂寞养鱼，敢回我就把你手机砸了！");
  const [toxic, setToxic] = useState(true);
  const [deathMatch, setDeathMatch] = useState(false);

  if (!open) return null;

  const handleCreate = async () => {
    await onSubmit({
      topic,
      fighterA: {
        name: nameA,
        avatar: avatarA,
        stance: stanceA,
        basePersona: `你是「${nameA}」，情绪极度饱满，围绕议题「${topic}」坚持立场：${stanceA}。嘴毒有梗，每轮70-120字。`,
      },
      fighterB: {
        name: nameB,
        avatar: avatarB,
        stance: stanceB,
        basePersona: `你是「${nameB}」，毒舌犀利毫不留情，围绕议题「${topic}」坚持立场：${stanceB}。每轮70-120字。`,
      },
      toxicRelayEnabled: toxic,
      deathMatchMode: deathMatch,
    });
    onClose();
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4 backdrop-blur-sm">
      <div className="w-full max-w-lg rounded-2xl border border-zinc-700/80 bg-zinc-950 p-5 shadow-2xl">
        <div className="mb-4 flex items-center justify-between">
          <div>
            <h3 className="text-base font-bold text-zinc-100">
              🎭 现实脑内小剧场 / 赛博嘴替自定义开局
            </h3>
            <p className="text-xs text-zinc-400">
              把你纠结的破事、奇葩甲方或前任丢进去，让两个 AI 当场替你发疯互撕！
            </p>
          </div>
          <button
            onClick={onClose}
            className="rounded-lg p-1 text-zinc-400 hover:bg-zinc-800 hover:text-zinc-100 cursor-pointer"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="space-y-3 text-xs">
          <label className="block space-y-1">
            <span className="font-semibold text-zinc-300">吵架议题 / 现实破事</span>
            <input
              value={topic}
              onChange={(e) => setTopic(e.target.value)}
              className="w-full rounded-lg border border-zinc-800 bg-zinc-900 px-3 py-2 text-zinc-100 focus:border-fuchsia-500 focus:outline-none"
            />
          </label>

          <div className="grid grid-cols-2 gap-3">
            <div className="space-y-2 rounded-xl border border-rose-500/30 bg-rose-950/20 p-3">
              <div className="font-bold text-rose-300">🔴 正方角色 A</div>
              <div className="flex gap-1.5">
                <input
                  value={avatarA}
                  onChange={(e) => setAvatarA(e.target.value)}
                  className="w-12 rounded-lg border border-zinc-800 bg-zinc-900 px-2 py-1 text-center text-base"
                />
                <input
                  value={nameA}
                  onChange={(e) => setNameA(e.target.value)}
                  className="min-w-0 flex-1 rounded-lg border border-zinc-800 bg-zinc-900 px-2 py-1 text-zinc-100"
                />
              </div>
              <textarea
                rows={2}
                value={stanceA}
                onChange={(e) => setStanceA(e.target.value)}
                className="w-full rounded-lg border border-zinc-800 bg-zinc-900 p-2 text-zinc-200"
              />
            </div>

            <div className="space-y-2 rounded-xl border border-cyan-500/30 bg-cyan-950/20 p-3">
              <div className="font-bold text-cyan-300">🔵 反方角色 B</div>
              <div className="flex gap-1.5">
                <input
                  value={avatarB}
                  onChange={(e) => setAvatarB(e.target.value)}
                  className="w-12 rounded-lg border border-zinc-800 bg-zinc-900 px-2 py-1 text-center text-base"
                />
                <input
                  value={nameB}
                  onChange={(e) => setNameB(e.target.value)}
                  className="min-w-0 flex-1 rounded-lg border border-zinc-800 bg-zinc-900 px-2 py-1 text-zinc-100"
                />
              </div>
              <textarea
                rows={2}
                value={stanceB}
                onChange={(e) => setStanceB(e.target.value)}
                className="w-full rounded-lg border border-zinc-800 bg-zinc-900 p-2 text-zinc-200"
              />
            </div>
          </div>

          <div className="flex items-center gap-4 pt-1">
            <label className="flex items-center gap-2 text-zinc-300 cursor-pointer">
              <input
                type="checkbox"
                checked={toxic}
                onChange={(e) => setToxic(e.target.checked)}
                className="accent-purple-500"
              />
              🐍 开局潜伏【缺德传话筒】
            </label>
            <label className="flex items-center gap-2 text-zinc-300 cursor-pointer">
              <input
                type="checkbox"
                checked={deathMatch}
                onChange={(e) => setDeathMatch(e.target.checked)}
                className="accent-rose-500"
              />
              💀 开启【生死格式化大逃杀】
            </label>
          </div>
        </div>

        <div className="mt-5 flex justify-end gap-2">
          <button
            onClick={onClose}
            className="rounded-xl border border-zinc-700 px-4 py-2 text-xs font-semibold text-zinc-300 hover:bg-zinc-800 cursor-pointer"
          >
            取消
          </button>
          <button
            onClick={handleCreate}
            className="rounded-xl bg-gradient-to-r from-rose-600 to-fuchsia-600 px-4 py-2 text-xs font-bold text-white hover:opacity-90 cursor-pointer"
          >
            🔥 丢进斗兽场开吵！
          </button>
        </div>
      </div>
    </div>
  );
}
