import type { ArenaSnapshot } from "../../shared/types";

function drawWrappedText(
  ctx: CanvasRenderingContext2D,
  text: string,
  x: number,
  y: number,
  maxWidth: number,
  lineHeight: number,
  maxLines: number,
): number {
  const chars = Array.from(text);
  let line = "";
  let lineCount = 0;
  let curY = y;

  for (let i = 0; i < chars.length; i++) {
    const ch = chars[i];
    if (ch === "\n") {
      ctx.fillText(line, x, curY);
      curY += lineHeight;
      line = "";
      lineCount++;
      if (lineCount >= maxLines) return curY;
      continue;
    }
    const test = line + ch;
    if (ctx.measureText(test).width > maxWidth && line) {
      lineCount++;
      if (lineCount >= maxLines) {
        ctx.fillText(`${line.slice(0, -1)}…`, x, curY);
        return curY + lineHeight;
      }
      ctx.fillText(line, x, curY);
      curY += lineHeight;
      line = ch;
    } else {
      line = test;
    }
  }
  if (line && lineCount < maxLines) {
    ctx.fillText(line, x, curY);
    curY += lineHeight;
  }
  return curY;
}

function drawRoundedRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number,
) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.lineTo(x + w - r, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + r);
  ctx.lineTo(x + w, y + h - r);
  ctx.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
  ctx.lineTo(x + r, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - r);
  ctx.lineTo(x, y + r);
  ctx.quadraticCurveTo(x, y, x + r, y);
  ctx.closePath();
}

/**
 * Generates a viral 9:16 (1080x1920) vertical cyber battle report PNG poster
 * ready for Xiaohongshu / Douyin / WeChat Moments!
 */
export function exportBattlePosterPng(snapshot: ArenaSnapshot): void {
  const W = 1080;
  const H = 1920;
  const canvas = document.createElement("canvas");
  canvas.width = W;
  canvas.height = H;
  const ctx = canvas.getContext("2d");
  if (!ctx) return;

  // 1. Cyber obsidian gradient background
  const bg = ctx.createLinearGradient(0, 0, W, H);
  bg.addColorStop(0, "#090910");
  bg.addColorStop(0.45, "#120c22");
  bg.addColorStop(1, "#090c14");
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, W, H);

  // Decorative glows
  const glowA = ctx.createRadialGradient(200, 260, 20, 200, 260, 380);
  glowA.addColorStop(0, "rgba(244,63,94,0.22)");
  glowA.addColorStop(1, "rgba(244,63,94,0)");
  ctx.fillStyle = glowA;
  ctx.fillRect(0, 0, W, H);

  const glowB = ctx.createRadialGradient(880, 300, 20, 880, 300, 380);
  glowB.addColorStop(0, "rgba(6,182,212,0.22)");
  glowB.addColorStop(1, "rgba(6,182,212,0)");
  ctx.fillStyle = glowB;
  ctx.fillRect(0, 0, W, H);

  // 2. Top Brand Header
  ctx.fillStyle = "#f43f5e";
  ctx.font = "900 32px 'Segoe UI', 'Microsoft YaHei', sans-serif";
  ctx.fillText("● BRAINROT ARENA · 赛博斗蛐蛐战报", 64, 96);

  ctx.fillStyle = "#a1a1aa";
  ctx.font = "600 24px monospace";
  ctx.fillText(
    `ROUND ${snapshot.round}  |  ${snapshot.llm.model}  |  ${new Date().toLocaleDateString("zh-CN")}`,
    64,
    140,
  );

  // Topic Box
  drawRoundedRect(ctx, 64, 175, W - 128, 130, 24);
  ctx.fillStyle = "rgba(24,24,34,0.88)";
  ctx.fill();
  ctx.strokeStyle = "rgba(217,70,239,0.5)";
  ctx.lineWidth = 2;
  ctx.stroke();

  ctx.fillStyle = "#e879f9";
  ctx.font = "700 22px 'Microsoft YaHei', sans-serif";
  ctx.fillText("🔥 今日发疯辩题", 96, 218);

  ctx.fillStyle = "#fafafa";
  ctx.font = "900 34px 'Microsoft YaHei', sans-serif";
  drawWrappedText(ctx, `「${snapshot.topic}」`, 96, 266, W - 192, 44, 2);

  // 3. Fighter A vs B Cards
  const fA = snapshot.fighters.A;
  const fB = snapshot.fighters.B;
  const cardW = (W - 156) / 2;
  const drawCard = (f: typeof fA, x: number, accent: string) => {
    drawRoundedRect(ctx, x, 336, cardW, 250, 24);
    ctx.fillStyle = "rgba(18,18,28,0.92)";
    ctx.fill();
    ctx.strokeStyle = accent;
    ctx.lineWidth = 2.5;
    ctx.stroke();

    ctx.font = "48px 'Segoe UI Emoji', sans-serif";
    ctx.fillText(f.avatar, x + 28, 405);

    ctx.fillStyle = "#ffffff";
    ctx.font = "900 34px 'Microsoft YaHei', sans-serif";
    ctx.fillText(f.name.slice(0, 8), x + 96, 400);

    ctx.fillStyle = accent;
    ctx.font = "700 22px 'Microsoft YaHei', sans-serif";
    ctx.fillText(`${f.lobotomyTier} · 血压 ${f.bloodPressure}`, x + 28, 452);

    ctx.fillStyle = "#e4e4e7";
    ctx.font = "700 26px monospace";
    ctx.fillText(`HP ${f.hp}%   股价 ¥${f.stockPrice.toFixed(1)}`, x + 28, 500);

    // HP Bar
    drawRoundedRect(ctx, x + 28, 526, cardW - 56, 18, 9);
    ctx.fillStyle = "#27272a";
    ctx.fill();
    drawRoundedRect(ctx, x + 28, 526, Math.max(12, ((cardW - 56) * f.hp) / 100), 18, 9);
    ctx.fillStyle = accent;
    ctx.fill();

    ctx.fillStyle = "#a1a1aa";
    ctx.font = "600 20px 'Microsoft YaHei', sans-serif";
    ctx.fillText(
      `灵魂污染 ${f.soulInfection}% · 诅咒 ${f.activeCurses.length}个${f.winStreak ? ` · 🏆${f.winStreak}连胜` : ""}`,
      x + 28,
      570,
    );
  };

  drawCard(fA, 64, "#f43f5e");
  drawCard(fB, 64 + cardW + 28, "#06b6d4");

  // 4. Mini Market K-line Card
  drawRoundedRect(ctx, 64, 614, W - 128, 175, 22);
  ctx.fillStyle = "rgba(15,15,24,0.9)";
  ctx.fill();
  ctx.strokeStyle = "rgba(255,255,255,0.12)";
  ctx.lineWidth = 1.5;
  ctx.stroke();

  ctx.fillStyle = "#d4d4d8";
  ctx.font = "700 22px 'Microsoft YaHei', sans-serif";
  ctx.fillText("📈 赛博斗蛐蛐胜率股价曲线", 96, 654);

  const hist = snapshot.marketHistory;
  if (hist.length > 1) {
    const vals = hist.flatMap((p) => [p.priceA, p.priceB]);
    const minV = Math.min(70, ...vals) - 5;
    const maxV = Math.max(130, ...vals) + 5;
    const span = Math.max(10, maxV - minV);
    const gx = 96;
    const gy = 674;
    const gw = W - 192;
    const gh = 92;

    const plot = (color: string, pick: (p: (typeof hist)[number]) => number) => {
      ctx.beginPath();
      hist.forEach((p, idx) => {
        const px = gx + (idx / (hist.length - 1)) * gw;
        const py = gy + gh - ((pick(p) - minV) / span) * gh;
        if (idx === 0) ctx.moveTo(px, py);
        else ctx.lineTo(px, py);
      });
      ctx.strokeStyle = color;
      ctx.lineWidth = 4;
      ctx.stroke();
    };
    plot("#f43f5e", (p) => p.priceA);
    plot("#06b6d4", (p) => p.priceB);
  }

  // 5. Highlight Quotes Section (up to 4 juiciest speeches/guests)
  ctx.fillStyle = "#f59e0b";
  ctx.font = "900 28px 'Microsoft YaHei', sans-serif";
  ctx.fillText("💥 全场高能名场面切片", 64, 848);

  const highlights = snapshot.messages
    .filter((m) => m.kind === "speech" || m.kind === "guest")
    .slice(-4);

  let curY = 882;
  for (const m of highlights) {
    const isA = m.speaker === "A";
    const isGuest = m.speaker === "GUEST";
    const border = isGuest ? "#f59e0b" : isA ? "#f43f5e" : "#06b6d4";
    const boxH = m.innerThought ? 226 : 186;
    if (curY + boxH > H - 110) break;

    drawRoundedRect(ctx, 64, curY, W - 128, boxH, 22);
    ctx.fillStyle = "rgba(22,22,34,0.92)";
    ctx.fill();
    ctx.strokeStyle = border;
    ctx.lineWidth = 2;
    ctx.stroke();

    ctx.fillStyle = border;
    ctx.font = "800 24px 'Microsoft YaHei', sans-serif";
    ctx.fillText(
      `${m.speakerAvatar} ${m.speakerName}  ·  R${m.round}${m.triggeredLandmine ? `  ⚡踩雷「${m.triggeredLandmine.word}」` : ""}`,
      94,
      curY + 42,
    );

    let textY = curY + 84;
    if (m.innerThought) {
      ctx.fillStyle = "#c084fc";
      ctx.font = "italic 21px 'Microsoft YaHei', sans-serif";
      drawWrappedText(ctx, `💭 内心戏：${m.innerThought}`, 94, textY, W - 188, 30, 1);
      textY += 40;
    }

    ctx.fillStyle = "#f4f4f5";
    ctx.font = "500 26px 'Microsoft YaHei', sans-serif";
    drawWrappedText(ctx, m.text, 94, textY, W - 188, 38, 3);

    curY += boxH + 22;
  }

  // 6. Footer Watermark
  ctx.fillStyle = "#71717a";
  ctx.font = "600 22px monospace";
  ctx.fillText(
    "GENERATED BY BRAINROT ARENA · pi-agent-core × Edge-TTS × DeepSeek V4.1",
    64,
    H - 48,
  );

  const link = document.createElement("a");
  link.download = `brainrot-arena-R${snapshot.round}-${Date.now()}.png`;
  link.href = canvas.toDataURL("image/png");
  link.click();
}
