"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import s from "./waitlist.module.css";

type Phase = "open" | "locked" | "settled";
type Trade = { id: number; who: string; side: "Falcon" | "Zanta"; amount: number; you?: boolean };

const OPEN_SECONDS = 14, LOCKED_SECONDS = 5, SETTLED_SECONDS = 5;
const WINDOW = 90, W = 640, H = 260, LO = 40, HI = 64;
const alphabet = "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz";
const wallet = () => Array.from({ length: 3 }, () => alphabet[Math.floor(Math.random() * alphabet.length)]).join("") + "…" + Array.from({ length: 3 }, () => alphabet[Math.floor(Math.random() * alphabet.length)]).join("");
const usdc = (n: number) => n.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const clamp = (n: number) => Math.min(HI - 1, Math.max(LO + 1, n));

function seeded(seed: number) {
  return () => { seed = (seed + 0x6d2b79f5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}

// Deterministic first history so server and client render the same chart.
function history(random: () => number = Math.random) {
  let p = 50.2;
  return Array.from({ length: 46 }, () => (p = clamp(p + (random() - 0.5) * 0.35 + (50.2 - p) * 0.1)));
}

// Demo market: illustrative Devnet prices that follow the real lifecycle (open, closed at the bell, settled).
export function TradeDesk() {
  const ref = useRef<HTMLDivElement>(null);
  const [phase, setPhase] = useState<Phase>("open");
  const [clock, setClock] = useState(OPEN_SECONDS);
  const [series, setSeries] = useState<number[]>(() => history(seeded(284)));
  const [trades, setTrades] = useState<Trade[]>([]);
  const [volume, setVolume] = useState(18420);
  const [traders, setTraders] = useState(214);
  const [hover, setHover] = useState<number | null>(null);
  const [mode, setMode] = useState<"buy" | "sell">("buy");
  const [pick, setPick] = useState<"Falcon" | "Zanta">("Falcon");
  const [amount, setAmount] = useState(1000);
  const [toast, setToast] = useState<string | null>(null);
  const live = useRef(false);
  const tradeId = useRef(0);

  const price = series[series.length - 1];
  const prev = series[0];
  const change = price - prev;
  const lo = Math.floor(Math.min(...series) - 1.2), hi = Math.max(lo + 7, Math.ceil(Math.max(...series) + 1.2));
  const y = (p: number) => H - ((p - lo) / (hi - lo)) * H;
  const gridLines = Array.from({ length: 4 }, (_, i) => Math.round(lo + ((hi - lo) * (i + 0.5)) / 4));

  useEffect(() => {
    const seen = new IntersectionObserver(([entry]) => { live.current = entry.isIntersecting; }, { threshold: 0.2 });
    if (ref.current) seen.observe(ref.current);
    return () => seen.disconnect();
  }, []);

  // Lifecycle clock
  const phaseRef = useRef<Phase>("open");
  const remaining = useRef(OPEN_SECONDS);
  useEffect(() => {
    const seconds: Record<Phase, number> = { open: OPEN_SECONDS, locked: LOCKED_SECONDS, settled: SETTLED_SECONDS };
    const next: Record<Phase, Phase> = { open: "locked", locked: "settled", settled: "open" };
    const timer = setInterval(() => {
      if (!live.current) return;
      remaining.current -= 1;
      if (remaining.current <= 0) {
        const phaseNow = next[phaseRef.current];
        phaseRef.current = phaseNow;
        remaining.current = seconds[phaseNow];
        setPhase(phaseNow);
        if (phaseNow === "open") { setSeries(history()); setTrades([]); }
      }
      setClock(remaining.current);
    }, 1000);
    return () => clearInterval(timer);
  }, []);

  // Price ticks and the tape while the market is open
  useEffect(() => {
    if (phase !== "open") return;
    const timer = setInterval(() => {
      if (!live.current) return;
      const traded = Math.random() < 0.55;
      const side: Trade["side"] = Math.random() < 0.63 ? "Falcon" : "Zanta";
      const size = [25, 50, 100, 100, 250, 500, 1000][Math.floor(Math.random() * 7)];
      setSeries((list) => {
        const last = list[list.length - 1];
        const pull = (54.8 - last) * 0.03;
        const impact = traded ? (side === "Falcon" ? 1 : -1) * size / 2200 : 0;
        return [...list, clamp(last + pull + impact + (Math.random() - 0.5) * 0.22)].slice(-WINDOW);
      });
      if (traded) {
        setTrades((list) => [{ id: ++tradeId.current, who: wallet(), side, amount: size }, ...list].slice(0, 7));
        setVolume((v) => v + size);
        if (Math.random() < 0.3) setTraders((t) => t + 1);
      }
    }, 650);
    return () => clearInterval(timer);
  }, [phase]);

  const sidePrice = (side: "Falcon" | "Zanta") => phase === "settled" ? (side === "Falcon" ? 1 : 0) : (side === "Falcon" ? price : 100 - price) / 100;
  const quote = useMemo(() => {
    const unit = sidePrice(pick);
    const fee = amount * 0.01;
    const avg = Math.min(0.99, unit + amount / 400000);
    const shares = (amount - fee) / avg;
    return { fee, avg, shares: mode === "buy" ? shares : amount, payout: mode === "buy" ? shares : (amount * unit) - fee };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [amount, pick, price, mode, phase]);

  function submit() {
    if (phase !== "open") return;
    setTrades((list) => [{ id: ++tradeId.current, who: "You", side: pick, amount, you: true }, ...list].slice(0, 7));
    setVolume((v) => v + amount);
    setSeries((list) => [...list, clamp(list[list.length - 1] + (pick === "Falcon" ? 1 : -1) * amount / 2200)].slice(-WINDOW));
    setToast(`${mode === "buy" ? "Bought" : "Sold"} ${usdc(quote.shares)} ${pick} shares`);
    setTimeout(() => setToast(null), 2600);
  }

  const points = series.map((p, i) => [(i / (WINDOW - 1)) * W, y(p)] as const);
  const line = points.map(([px, py], i) => `${i ? "L" : "M"}${px.toFixed(1)} ${py.toFixed(1)}`).join(" ");
  const area = `${line} L${points[points.length - 1][0].toFixed(1)} ${H} L0 ${H} Z`;
  const [lastX, lastY] = points[points.length - 1];
  const hovered = hover !== null ? Math.min(series.length - 1, Math.max(0, hover)) : null;

  function onMove(event: React.PointerEvent<SVGSVGElement>) {
    const box = event.currentTarget.getBoundingClientRect();
    setHover(Math.round(((event.clientX - box.left) / box.width) * (WINDOW - 1)));
  }

  const status = phase === "open" ? { label: "Open", hint: `Closes at the bell · 0:${String(clock).padStart(2, "0")}` }
    : phase === "locked" ? { label: "Locked", hint: "Match live · trading closed at the bell" }
    : { label: "Settled", hint: "Falcon won · settled on Solana" };

  return <div ref={ref} className={`${s.desk} ${s[phase]}`}>
    <header className={s.deskHead}>
      <div className={s.deskTitle}>
        <span className={s.pair}><b>Falcon</b><i>vs</i><b>Zanta</b></span>
        <span className={s.deskSub}>Riftfall Open · Grand final</span>
      </div>
      <div className={s.deskStatus}>
        <span className={s.statusPill}><i />{status.label}</span>
        <span className={s.deskHint}>{status.hint}</span>
      </div>
    </header>

    <div className={s.deskGrid}>
      <div className={s.chartCol}>
        <div className={s.quoteRow}>
          <div><span className={s.qLabel}>Falcon to win</span><strong className={s.qPrice}>{phase === "settled" ? "100.0" : price.toFixed(1)}<small>%</small></strong></div>
          <span className={`${s.delta} ${change >= 0 ? s.up : s.down}`}>{change >= 0 ? "▲" : "▼"} {Math.abs(change).toFixed(2)}</span>
        </div>
        <div className={s.chart}>
          <svg viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" onPointerMove={onMove} onPointerLeave={() => setHover(null)} role="img" aria-label={`Falcon win probability chart, currently ${price.toFixed(1)} percent`}>
            <defs>
              <linearGradient id="deskArea" x1="0" x2="0" y1="0" y2="1"><stop offset="0" stopColor="#f04854" stopOpacity=".32" /><stop offset="1" stopColor="#f04854" stopOpacity="0" /></linearGradient>
            </defs>
            {gridLines.map((g) => <line key={g} x1="0" x2={W} y1={y(g)} y2={y(g)} className={s.grid} />)}
            <path d={area} fill="url(#deskArea)" className={s.area} />
            <path d={line} className={s.priceLine} vectorEffect="non-scaling-stroke" />
            {hovered !== null && <line x1={points[hovered][0]} x2={points[hovered][0]} y1="0" y2={H} className={s.cross} vectorEffect="non-scaling-stroke" />}
          </svg>
          {gridLines.map((g) => <span key={g} className={s.axis} style={{ top: `${(y(g) / H) * 100}%` }}>{g}</span>)}
          <span className={s.lastDot} style={{ left: `${(lastX / W) * 100}%`, top: `${(lastY / H) * 100}%` }} />
          <span className={s.lastTag} style={{ top: `${(lastY / H) * 100}%` }}>{price.toFixed(1)}</span>
          {hovered !== null && <span className={s.tip} style={{ left: `${(points[hovered][0] / W) * 100}%`, top: `${(points[hovered][1] / H) * 100}%` }}>{series[hovered].toFixed(1)}%</span>}
          {phase !== "open" && <div className={s.chartVeil}>
            {phase === "locked" ? <><svg viewBox="0 0 24 24" aria-hidden="true"><rect x="5" y="11" width="14" height="9" rx="2" /><path d="M8 11V8a4 4 0 0 1 8 0v3" /></svg><b>Trading closed at the bell</b><span>The market reopens only to settle</span></>
              : <><b className={s.won}>Falcon won 1–0</b><span>Each Falcon share paid 1 test USDC</span></>}
          </div>}
        </div>
        <div className={s.stats}>
          <div><span>Volume</span><b>{usdc(volume)}</b></div>
          <div><span>Traders</span><b>{traders}</b></div>
          <div><span>Fee</span><b>1%</b></div>
          <div><span>Settles on</span><b>Solana</b></div>
        </div>
      </div>

      <div className={s.ticket}>
        <div className={s.tabs} role="tablist" aria-label="Order side">
          {(["buy", "sell"] as const).map((m) => <button key={m} type="button" role="tab" aria-selected={mode === m} className={mode === m ? s.tabOn : undefined} onClick={() => setMode(m)}>{m === "buy" ? "Buy" : "Sell"}</button>)}
        </div>
        <div className={s.outcomes}>
          {(["Falcon", "Zanta"] as const).map((side) => <button key={side} type="button" aria-pressed={pick === side} className={`${s.outcome} ${pick === side ? s.outcomeOn : ""}`} onClick={() => setPick(side)}>
            <span>{side}</span><b>{(sidePrice(side) * 100).toFixed(1)}¢</b>
          </button>)}
        </div>
        <label className={s.amount}>
          <span>{mode === "buy" ? "Amount" : "Shares"}</span>
          <div><input inputMode="decimal" value={amount.toLocaleString("en-US")} onChange={(e) => setAmount(Math.min(100000, Number(e.target.value.replace(/[^0-9]/g, "")) || 0))} aria-label={mode === "buy" ? "Amount in test USDC" : "Shares to sell"} /><em>{mode === "buy" ? "test USDC" : "shares"}</em></div>
        </label>
        <div className={s.chips}>{[100, 500, 1000, 5000].map((n) => <button key={n} type="button" onClick={() => setAmount(n)} className={amount === n ? s.chipOn : undefined}>{n.toLocaleString("en-US")}</button>)}</div>
        <dl className={s.quote}>
          <div><dt>Avg price</dt><dd>{(quote.avg * 100).toFixed(1)}¢</dd></div>
          <div><dt>{mode === "buy" ? "Est. shares" : "Shares sold"}</dt><dd>{usdc(quote.shares)}</dd></div>
          <div><dt>Fee (1%)</dt><dd>{usdc(quote.fee)}</dd></div>
          <div className={s.payout}><dt>{mode === "buy" ? `Payout if ${pick} wins` : "You receive"}</dt><dd>{usdc(quote.payout)}</dd></div>
        </dl>
        <button type="button" className={s.trade} onClick={submit} disabled={phase !== "open" || amount <= 0}>
          {phase === "open" ? `${mode === "buy" ? "Back" : "Sell"} ${pick}` : phase === "locked" ? "Closed at the bell" : "Market settled"}
        </button>
        <p className={s.ticketFine}>Embedded wallet · No seed phrase · Max slippage 1%</p>
        {toast && <div className={s.toast} role="status"><svg viewBox="0 0 16 16" aria-hidden="true"><path d="m4 8.5 2.5 2.5L12 5.5" /></svg>{toast}<span>Devnet</span></div>}
      </div>

      <div className={s.tape}>
        <div className={s.tapeHead}><span>Live trades</span><span>Devnet demo</span></div>
        <ul>
          {trades.length === 0 && <li className={s.tapeEmpty}>{phase === "open" ? "Waiting for the first trade…" : "Market closed"}</li>}
          {trades.map((t) => <li key={t.id} className={`${t.you ? s.you : ""} ${t.side === "Falcon" ? s.buyRow : s.sellRow}`}>
            <span className={s.who}>{t.who}</span>
            <span className={s.sideTag}>{t.side}</span>
            <span className={s.amt}>{t.amount.toLocaleString("en-US")}</span>
          </li>)}
        </ul>
      </div>
    </div>
  </div>;
}
