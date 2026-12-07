import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import type { HallOfFameEntry } from "../shared/types.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DATA_DIR = path.resolve(__dirname, "../data");
const HOF_FILE = path.join(DATA_DIR, "hall-of-fame.json");

export function loadHallOfFame(): HallOfFameEntry[] {
  try {
    if (!fs.existsSync(HOF_FILE)) return [];
    const raw = fs.readFileSync(HOF_FILE, "utf8");
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as HallOfFameEntry[]) : [];
  } catch {
    return [];
  }
}

export function upsertHallOfFame(entry: HallOfFameEntry): HallOfFameEntry[] {
  fs.mkdirSync(DATA_DIR, { recursive: true });
  const list = loadHallOfFame();
  const idx = list.findIndex(
    (e) => e.id === entry.id || (e.name === entry.name && e.avatar === entry.avatar),
  );
  if (idx >= 0) {
    list[idx] = {
      ...list[idx],
      ...entry,
      winStreak: Math.max(list[idx].winStreak, entry.winStreak),
      peakStock: Math.max(list[idx].peakStock, entry.peakStock),
      stitchedTraits: Array.from(
        new Set([...list[idx].stitchedTraits, ...entry.stitchedTraits]),
      ).slice(-8),
      defeatedOpponents: Array.from(
        new Set([...list[idx].defeatedOpponents, ...entry.defeatedOpponents]),
      ).slice(-12),
      updatedAt: Date.now(),
    };
  } else {
    list.push({ ...entry, updatedAt: Date.now() });
  }
  list.sort((a, b) => b.winStreak - a.winStreak || b.peakStock - a.peakStock);
  const trimmed = list.slice(0, 24);
  fs.writeFileSync(HOF_FILE, JSON.stringify(trimmed, null, 2), "utf8");
  return trimmed;
}
