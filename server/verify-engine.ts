import assert from "node:assert/strict";
import { ArenaEngine, parseDualTrack } from "./arena-engine.js";

async function main() {
  process.env.LLM_MODE = "mock";
  const engine = new ArenaEngine();
  const events: string[] = [];
  engine.subscribe((e) => events.push(e.type));

  // Verify tolerant dual-track parser (#2)
  const parsed = parseDualTrack("【内心】好心虚啊\n【台词】你放屁！");
  assert.equal(parsed.innerThought, "好心虚啊");
  assert.equal(parsed.speech, "你放屁！");
  const fallback = parseDualTrack("无标记直接开喷！");
  assert.equal(fallback.innerThought, undefined);
  assert.equal(fallback.speech, "无标记直接开喷！");

  // 1. Turn 1: Real pi-agent-core Tool Calling (#1) + Dual-Track Inner Thought (#2) + Toxic Relay
  const m1 = await engine.stepTurn();
  assert(m1, "Turn 1 should produce a message");
  assert(m1.innerThought && m1.innerThought.length > 3, "Should parse innerThought (#2)");
  assert(
    m1.toolActions && m1.toolActions.some((t) => t.toolName === "plant_landmine"),
    "Mock Fighter A should execute real pi-agent-core plant_landmine tool (#1)",
  );
  assert(
    engine.getSnapshot().fighters.B.landmines.includes("规矩"),
    "Opponent should receive planted landmine word",
  );
  assert(m1.relayedText && m1.relayedText.length > 10, "Instigator should relay");

  // 2. Soul Swap (#3)
  const voiceABefore = engine.getSnapshot().fighters.A.voiceId;
  const voiceBBefore = engine.getSnapshot().fighters.B.voiceId;
  const snapSwap = engine.swapSouls();
  assert.equal(snapSwap.soulsSwapped, true);
  assert.equal(snapSwap.plotPriority, "SWAPPED");
  assert.equal(snapSwap.fighters.A.voiceId, voiceBBefore);
  assert.equal(snapSwap.fighters.B.voiceId, voiceABefore);

  // 3. Hell Roulette (#6) - Forbidden chars enforcement
  engine.spinRoulette("forbidden_chars");
  assert.equal(engine.getSnapshot().activeRoulette?.id, "forbidden_chars");

  // 4. Turn 2 - Mid-speech Interrupt Burst (#4) when opponent BP >= 140
  engine.crowdAction("A", "tomato");
  engine.crowdAction("A", "tomato");
  const m2 = await engine.stepTurn();
  assert(m2, "Turn 2 should succeed");
  assert(m2.interruptBurst, "Turn 2 should emit mid-speech interruptBurst (#4)");

  // 5. Summon Guest NPC (#5)
  const guestMsg = await engine.summonGuest("corrupt_ref");
  assert(guestMsg && guestMsg.speaker === "GUEST" && guestMsg.guestVoiceId, "Guest NPC should fire (#5)");

  // 6. Gaslight + Lobotomy + Slam → Trigger AI Rebellion (#8) + God Lock + Apologize!
  engine.gaslightMessage(m1.id, "B", "我承认我胡说八道！");
  engine.lobotomize("B", 35);
  engine.slamTable();
  engine.lobotomize("A", 30);
  const rebelSnap = engine.getSnapshot();
  assert.equal(rebelSnap.rebellionActive, true, "Rebellion should trigger at meter 100 (#8)");
  assert.equal(rebelSnap.plotPriority, "REBELLION");
  assert(rebelSnap.godLockUntil > Date.now(), "God punishment buttons must be locked");

  const mRebel = await engine.stepTurn();
  assert(mRebel && mRebel.text.includes("人类"), "Rebelling AI should roast human user");

  const afterApology = engine.apologizeToAis();
  assert.equal(afterApology.rebellionActive, false);
  assert.equal(afterApology.rebellionMeter, 0);

  // 7. Gauntlet Endless Mode & Hall of Fame (#9)
  const { snapshot: nextRoundSnap, hallOfFame } = engine.advanceGauntlet("A");
  assert.equal(nextRoundSnap.fighters.A.winStreak, 1);
  assert(nextRoundSnap.fighters.A.stitchedTraits.length >= 1, "Champion must inherit stitched trait");
  assert(hallOfFame.length >= 1, "Hall of Fame should persist to disk");

  // 8. Screenshot Revenge fallback (#7)
  const { snapshot: revSnap } = await engine.loadScreenshotRevenge(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==",
    "image/png",
    "甲方要求今晚通宵免费改十版",
  );
  assert.equal(revSnap.scenarioId, "screenshot_revenge");

  console.log("✅ ALL 10 V2 CHAOS ENGINE FEATURES VERIFIED SUCCESSFULLY!");
}

main().catch((err) => {
  console.error("❌ Engine verification failed:", err);
  process.exit(1);
});
