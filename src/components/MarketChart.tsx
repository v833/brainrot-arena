import type { FighterState, MarketPoint } from "../../shared/types";

interface MarketChartProps {
  history: MarketPoint[];
  fighterA: FighterState;
  fighterB: FighterState;
}

export function MarketChart({ history, fighterA, fighterB }: MarketChartProps) {
  const width = 460;
  const height = 84;
  const padX = 10;
  const padY = 10;

  const allValues = history.flatMap((p) => [p.priceA, p.priceB]);
  const minVal = Math.min(70, ...allValues) - 5;
  const maxVal = Math.max(130, ...allValues) + 5;
  const range = Math.max(10, maxVal - minVal);

  const toPoints = (getter: (p: MarketPoint) => number) =>
    history
      .map((p, idx) => {
        const x =
          history.length <= 1
            ? padX
            : padX + (idx / (history.length - 1)) * (width - padX * 2);
        const y =
          height - padY - ((getter(p) - minVal) / range) * (height - padY * 2);
        return `${x.toFixed(1)},${y.toFixed(1)}`;
      })
      .join(" ");

  const pointsA = toPoints((p) => p.priceA);
  const pointsB = toPoints((p) => p.priceB);
  const deltaA = fighterA.stockPrice - 100;
  const deltaB = fighterB.stockPrice - 100;

  return (
    <div className="rounded-xl border border-zinc-800/90 bg-zinc-950/80 px-3 py-2">
      <div className="mb-1.5 flex items-center justify-between text-[11px]">
        <span className="font-semibold tracking-wide text-zinc-400">
          📈 赛博斗蛐蛐胜率 K 线
        </span>
        <div className="flex items-center gap-3 font-mono">
          <span className="text-rose-400">
            {fighterA.avatar} ¥{fighterA.stockPrice.toFixed(1)} (
            {deltaA >= 0 ? "+" : ""}
            {deltaA.toFixed(1)})
          </span>
          <span className="text-cyan-400">
            {fighterB.avatar} ¥{fighterB.stockPrice.toFixed(1)} (
            {deltaB >= 0 ? "+" : ""}
            {deltaB.toFixed(1)})
          </span>
        </div>
      </div>

      <svg
        viewBox={`0 0 ${width} ${height}`}
        className="h-[72px] w-full overflow-visible"
      >
        <line
          x1={padX}
          x2={width - padX}
          y1={height / 2}
          y2={height / 2}
          stroke="rgba(255,255,255,0.08)"
          strokeDasharray="4 4"
        />
        {history.length > 1 && (
          <>
            <polyline
              fill="none"
              stroke="#f43f5e"
              strokeWidth="2.4"
              strokeLinecap="round"
              strokeLinejoin="round"
              points={pointsA}
            />
            <polyline
              fill="none"
              stroke="#06b6d4"
              strokeWidth="2.4"
              strokeLinecap="round"
              strokeLinejoin="round"
              points={pointsB}
            />
          </>
        )}
      </svg>
    </div>
  );
}
