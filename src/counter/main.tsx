import { useEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import { Minus, Pause, Play, Plus, RotateCcw, Tally5, Timer } from "lucide-react";
import "./style.css";

// Positions run clockwise from the top, with g across the middle.
const segments = ["a", "b", "c", "d", "e", "f", "g"];
const litSegments: Record<string, string> = {
  "0": "abcdef",
  "1": "bc",
  "2": "abdeg",
  "3": "abcdg",
  "4": "bcfg",
  "5": "acdfg",
  "6": "acdefg",
  "7": "abc",
  "8": "abcdefg",
  "9": "abcdfg",
  "-": "g",
};

function Readout({
  digits,
  value,
  timer = false,
}: {
  digits: string;
  value: string | number;
  timer?: boolean;
}) {
  return (
    <output
      className="screen"
      role={timer ? "timer" : undefined}
      aria-label={timer ? "経過時間" : "カウント"}
      aria-live={timer ? "off" : "polite"}
      aria-atomic="true"
    >
      <span className="readable">{value}</span>
      <span className="digits" aria-hidden="true">
        {Array.from(digits, (digit, i) =>
          digit === ":" || digit === "." ? (
            <span className={"separator " + (digit === ":" ? "colon" : "decimal")} key={i} />
          ) : (
            <span className="digit" key={i}>
              {segments.map((segment) => (
                <i
                  key={segment}
                  className={
                    "segment " + segment + (litSegments[digit].includes(segment) ? " lit" : "")
                  }
                />
              ))}
            </span>
          ),
        )}
      </span>
    </output>
  );
}

type StopwatchState = { accumulated: number; startedAt: number | null };
const initialStopwatch: StopwatchState = { accumulated: 0, startedAt: null };

function StopwatchReadout({ accumulated, startedAt }: StopwatchState) {
  const [now, setNow] = useState(() => performance.now());
  useEffect(() => {
    if (startedAt === null) return;
    const tick = () => setNow(performance.now());
    tick();
    const interval = window.setInterval(tick, 32);
    return () => window.clearInterval(interval);
  }, [startedAt]);
  const milliseconds = accumulated + (startedAt === null ? 0 : Math.max(0, now - startedAt));
  const hundredths = Math.floor(milliseconds / 10);
  const pair = (n: number) => String(n).padStart(2, "0");
  const time =
    pair(Math.floor(hundredths / 6000)) +
    ":" +
    pair(Math.floor(hundredths / 100) % 60) +
    "." +
    pair(hundredths % 100);
  return <Readout digits={time} value={time} timer />;
}

function Counter() {
  const [count, setCount] = useState(0);
  const [mode, setMode] = useState<"counter" | "stopwatch">("counter");
  const [stopwatch, setStopwatch] = useState(initialStopwatch);
  const timing = mode === "stopwatch";
  const running = stopwatch.startedAt !== null;
  const digits = (count < 0 ? "-" : "") + String(Math.abs(count)).padStart(3, "0");
  function toggleTiming() {
    const now = performance.now();
    setStopwatch((previous) =>
      previous.startedAt === null
        ? { accumulated: previous.accumulated, startedAt: now }
        : { accumulated: previous.accumulated + now - previous.startedAt, startedAt: null },
    );
  }
  return (
    <main
      className="instrument"
      data-scope-component="Counter"
      data-scope-source="src/counter/main.tsx"
    >
      <div className="housing">
        <header className="top">
          <h1>
            <Tally5 aria-hidden="true" /> Tally
          </h1>
          <div className="mode-switch" role="group" aria-label="表示モード">
            <button
              aria-label="カウンターモード"
              aria-pressed={!timing}
              onClick={() => setMode("counter")}
            >
              Counter
            </button>
            <button
              aria-label="ストップウォッチモード"
              aria-pressed={timing}
              onClick={() => setMode("stopwatch")}
            >
              <Timer aria-hidden="true" />
              Stopwatch
            </button>
          </div>
          <button
            className="reset"
            onClick={() => (timing ? setStopwatch(initialStopwatch) : setCount(0))}
            aria-label="リセット"
          >
            <RotateCcw aria-hidden="true" />
            Reset
          </button>
        </header>
        {timing ? <StopwatchReadout {...stopwatch} /> : <Readout digits={digits} value={count} />}
        {timing ? (
          <div className="keys">
            <button
              className="key add transport"
              aria-label={
                running ? "一時停止" : stopwatch.accumulated > 0 ? "計測を再開" : "計測を開始"
              }
              onClick={toggleTiming}
            >
              {running ? <Pause aria-hidden="true" /> : <Play aria-hidden="true" />}
              {running ? "Pause" : stopwatch.accumulated > 0 ? "Resume" : "Start"}
            </button>
          </div>
        ) : (
          <div className="keys">
            <button
              className="key subtract"
              aria-label="1 減らす"
              onClick={() => setCount((n) => n - 1)}
              disabled={count === Number.MIN_SAFE_INTEGER}
            >
              <Minus aria-hidden="true" />
            </button>
            <button
              className="key add"
              aria-label="1 増やす"
              onClick={() => setCount((n) => n + 1)}
              disabled={count === Number.MAX_SAFE_INTEGER}
            >
              <Plus aria-hidden="true" />
            </button>
          </div>
        )}
      </div>
    </main>
  );
}

createRoot(document.getElementById("root")!).render(<Counter />);
