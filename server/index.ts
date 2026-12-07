import "dotenv/config";
import cors from "cors";
import express from "express";
import fs from "node:fs";
import path from "node:path";
import {
  CURSES,
  GUEST_NPCS,
  INSTIGATOR_VOICE_ID,
  ROULETTE_RULES,
  SCENARIOS,
  VOICE_PRESETS,
  WHISPER_PRESETS,
} from "../shared/presets.js";
import type {
  CurseId,
  FighterId,
  GuestNpcId,
  LlmConfigUpdate,
  RouletteRuleId,
} from "../shared/types.js";
import { ArenaEngine } from "./arena-engine.js";
import { TTS_CACHE_DIR, ttsService } from "./tts-service.js";

const app = express();
app.use(cors());
app.use(express.json({ limit: "12mb" }));

const engine = new ArenaEngine();

function isFighterId(v: unknown): v is FighterId {
  return v === "A" || v === "B";
}

app.use("/static/tts", express.static(TTS_CACHE_DIR, { maxAge: "7d" }));

app.get("/api/health", (_req, res) => {
  res.json({ ok: true, mode: engine.getPublicLlmConfig().mode });
});

app.get("/api/meta", (_req, res) => {
  res.json({
    scenarios: SCENARIOS,
    curses: CURSES,
    whispers: WHISPER_PRESETS,
    voices: VOICE_PRESETS,
    guests: GUEST_NPCS,
    rouletteRules: ROULETTE_RULES,
    instigatorVoiceId: INSTIGATOR_VOICE_ID,
  });
});

app.get("/api/state", (_req, res) => {
  res.json(engine.getSnapshot());
});

app.get("/api/hall-of-fame", (_req, res) => {
  res.json({ entries: engine.getHallOfFame() });
});

app.post("/api/speech", async (req, res) => {
  try {
    const { text, voiceId, rate, pitch } = req.body ?? {};
    if (typeof text !== "string" || !text.trim()) {
      res.status(400).json({ error: "Missing speech text" });
      return;
    }
    const result = await ttsService.synthesize({
      text,
      voiceId: typeof voiceId === "string" ? voiceId : undefined,
      rate: typeof rate === "string" ? rate : undefined,
      pitch: typeof pitch === "string" ? pitch : undefined,
    });
    res.json(result);
  } catch (err) {
    res.status(502).json({
      error: err instanceof Error ? err.message : String(err),
    });
  }
});

app.get("/api/stream", (req, res) => {
  res.setHeader("Content-Type", "text/event-stream; charset=utf-8");
  res.setHeader("Cache-Control", "no-cache, no-transform");
  res.setHeader("Connection", "keep-alive");
  res.flushHeaders?.();

  const unsubscribe = engine.subscribe((event) => {
    res.write(`data: ${JSON.stringify(event)}\n\n`);
  });

  const keepAlive = setInterval(() => {
    res.write(": ping\n\n");
  }, 20000);

  req.on("close", () => {
    clearInterval(keepAlive);
    unsubscribe();
  });
});

app.post("/api/turn", async (_req, res) => {
  try {
    const msg = await engine.stepTurn();
    res.json({ ok: true, message: msg, state: engine.getSnapshot() });
  } catch (err) {
    res.status(500).json({
      ok: false,
      error: err instanceof Error ? err.message : String(err),
    });
  }
});

app.post("/api/autoplay", (req, res) => {
  res.json(engine.setAutoPlay(Boolean(req.body?.enabled)));
});

app.post("/api/scenario", (req, res) => {
  const { scenarioId, custom } = req.body ?? {};
  if (custom && typeof custom === "object") {
    res.json(engine.loadScenario(custom));
    return;
  }
  res.json(
    engine.loadScenario(
      typeof scenarioId === "string" ? scenarioId : SCENARIOS[0].id,
    ),
  );
});

app.post("/api/scenario/from-screenshot", async (req, res) => {
  try {
    const { imageBase64, mimeType, extraContext } = req.body ?? {};
    if (typeof imageBase64 !== "string" || !imageBase64.trim()) {
      res.status(400).json({ error: "Missing screenshot imageBase64" });
      return;
    }
    const result = await engine.loadScreenshotRevenge(
      imageBase64,
      typeof mimeType === "string" ? mimeType : "image/png",
      typeof extraContext === "string" ? extraContext : undefined,
    );
    res.json(result);
  } catch (err) {
    res.status(500).json({
      error: err instanceof Error ? err.message : String(err),
    });
  }
});

app.post("/api/gauntlet/next", (req, res) => {
  const winnerId = isFighterId(req.body?.winnerId)
    ? req.body.winnerId
    : undefined;
  res.json(engine.advanceGauntlet(winnerId));
});

app.post("/api/god/lobotomy", (req, res) => {
  const { target, damage } = req.body ?? {};
  if (!isFighterId(target)) {
    res.status(400).json({ error: "Invalid target fighter" });
    return;
  }
  res.json(engine.lobotomize(target, typeof damage === "number" ? damage : 28));
});

app.post("/api/god/heal", (req, res) => {
  const { target } = req.body ?? {};
  if (!isFighterId(target)) {
    res.status(400).json({ error: "Invalid target fighter" });
    return;
  }
  res.json(engine.healBrain(target));
});

app.post("/api/god/toxic-relay", (req, res) => {
  res.json(engine.setToxicRelay(Boolean(req.body?.enabled)));
});

app.post("/api/god/expose", (_req, res) => {
  res.json(engine.exposeInstigator());
});

app.post("/api/god/death-match", (req, res) => {
  res.json(engine.setDeathMatchMode(Boolean(req.body?.enabled)));
});

app.post("/api/god/dirty-tools", (req, res) => {
  res.json(engine.setDirtyTools(Boolean(req.body?.enabled)));
});

app.post("/api/god/inner-thought", (req, res) => {
  res.json(engine.setInnerThought(Boolean(req.body?.enabled)));
});

app.post("/api/god/interrupt-mode", (req, res) => {
  res.json(engine.setInterruptMode(Boolean(req.body?.enabled)));
});

app.post("/api/god/swap-souls", (_req, res) => {
  res.json(engine.swapSouls());
});

app.post("/api/god/summon-guest", async (req, res) => {
  try {
    const npcId =
      typeof req.body?.npcId === "string"
        ? (req.body.npcId as GuestNpcId)
        : undefined;
    const msg = await engine.summonGuest(npcId);
    res.json({ ok: true, message: msg, state: engine.getSnapshot() });
  } catch (err) {
    res.status(500).json({
      ok: false,
      error: err instanceof Error ? err.message : String(err),
    });
  }
});

app.post("/api/god/roulette", (req, res) => {
  const { action, ruleId, autoEnabled } = req.body ?? {};
  if (action === "clear") {
    res.json(engine.clearRoulette());
    return;
  }
  res.json(
    engine.spinRoulette(
      typeof ruleId === "string" ? (ruleId as RouletteRuleId) : undefined,
      typeof autoEnabled === "boolean" ? autoEnabled : undefined,
    ),
  );
});

app.post("/api/god/apologize", (_req, res) => {
  res.json(engine.apologizeToAis());
});

app.post("/api/god/curse", (req, res) => {
  const { target, curseId } = req.body ?? {};
  if (!isFighterId(target) || typeof curseId !== "string") {
    res.status(400).json({ error: "Invalid target or curseId" });
    return;
  }
  res.json(engine.toggleCurse(target, curseId as CurseId));
});

app.post("/api/god/whisper", (req, res) => {
  const { target, text } = req.body ?? {};
  if (!isFighterId(target) || typeof text !== "string") {
    res.status(400).json({ error: "Invalid target or whisper text" });
    return;
  }
  res.json(engine.injectWhisper(target, text));
});

app.post("/api/god/gaslight", (req, res) => {
  const { messageId, target, tamperedText } = req.body ?? {};
  if (
    typeof messageId !== "string" ||
    !isFighterId(target) ||
    typeof tamperedText !== "string"
  ) {
    res.status(400).json({ error: "Invalid gaslight payload" });
    return;
  }
  res.json(engine.gaslightMessage(messageId, target, tamperedText));
});

app.post("/api/god/landmines", (req, res) => {
  const { target, words } = req.body ?? {};
  if (!isFighterId(target) || !Array.isArray(words)) {
    res.status(400).json({ error: "Invalid landmines payload" });
    return;
  }
  res.json(engine.updateLandmines(target, words.map(String)));
});

app.post("/api/god/voice", (req, res) => {
  const { target, voiceId } = req.body ?? {};
  if (!isFighterId(target) || typeof voiceId !== "string") {
    res.status(400).json({ error: "Invalid voice payload" });
    return;
  }
  res.json(engine.setFighterVoice(target, voiceId));
});

app.post("/api/god/crowd", (req, res) => {
  const { target, action } = req.body ?? {};
  if (!isFighterId(target) || (action !== "tomato" && action !== "rocket")) {
    res.status(400).json({ error: "Invalid crowd action" });
    return;
  }
  res.json(engine.crowdAction(target, action));
});

app.post("/api/god/slam", (_req, res) => {
  res.json(engine.slamTable());
});

app.post("/api/config/llm", (req, res) => {
  const patch = (req.body ?? {}) as LlmConfigUpdate;
  res.json({ llm: engine.updateLlmConfig(patch), state: engine.getSnapshot() });
});

const distDir = path.resolve(process.cwd(), "dist");
if (fs.existsSync(distDir)) {
  app.use(express.static(distDir));
  app.get("*", (_req, res) => {
    res.sendFile(path.join(distDir, "index.html"));
  });
}

const PORT = Number(process.env.PORT || 3188);
app.listen(PORT, () => {
  console.log(
    `[BRAINROT ARENA] API running on http://localhost:${PORT} (mode=${engine.getPublicLlmConfig().mode})`,
  );
});
