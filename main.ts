import { runBars } from './vendor/makefun-bars.ts';
/* Vol-Scaled True-Anchor Washout Sniper V179-24h — BTC race bot (btc-race-24h-20261130-0200). L1 vol-scaled dip gate, L2 true-anchor latch arming, L3 trough+rebound trigger, L4 staged entry/exit, L5 insurance micro-buy. Long only, one position, max 2 shots. */
const MIC = 1000000n; const CHUNK = 178n * MIC; const MICRO = 1500000n; const KVOL = 3.8; const OFF = 79; const TP = 248n; const SL = 145n; const TRAIL_ARM = 130n; const TRAIL_GIVE = 80n; const TROUGH_WAIT = 8; const REBOUND = 20; const COOLDOWN = 120; const WIN_LO = 60; const WIN_HI = 1350; const BUY_SLIP = 30; const SELL_SLIP = 100; const STAGES = 3; const ABANDON_WIN = 10;
let SYM = 'CBBTC'; const closes: bigint[] = []; let open0: bigint | null = null; let armed = false; let entered = false; let trough: bigint | null = null; let troughBar = -1; let stage = 0; let trigBar = -1; let pendStage = 0; let pendId: string | null = null; let ordN = 0; let shots = 0; let lastShotBar = -1000000; let peak = 0n; let trades = 0; let microDone = false; let exitSent = false; let prevHolding = false;
const fnum = (b: bigint): number => Number(b);
function smaN(n: number): number { const m = Math.min(n, closes.length); let s = 0; for (let k = closes.length - m; k < closes.length; k++) s += fnum(closes[k]!); return m > 0 ? s / m : 0; }
function maxN(n: number): number { const m = Math.min(n, closes.length); let mx = 0; for (let k = closes.length - m; k < closes.length; k++) { const v = fnum(closes[k]!); if (v > mx) mx = v; } return mx; }
function retBps(k: number): number { const m = closes.length - 1; if (m - k < 0) return 0; const a = fnum(closes[m]!), b = fnum(closes[m - k]!); return b > 0 ? ((a - b) / b) * 10000 : 0; }
function vol60(): number { const m = closes.length - 1; const w = Math.min(120, m); if (w < 2) return 0; let s = 0; for (let k = m - w + 1; k <= m; k++) { const a = fnum(closes[k]!), b = fnum(closes[k - 1]!); const r = b > 0 ? (a - b) / b : 0; s += r * r; } return Math.sqrt(s / w) * Math.sqrt(60) * 10000; }
await runBars({
  onHello(state) { const s0 = state.hello.symbols[0]; if (s0) SYM = s0.symbol; },
  onBatch(state, batch) {
    const i = state.seq - state.warmupBars; const c = state.close(SYM); if (c === null) return [];
    if (open0 === null) { const b0 = batch.bars.find((b) => b.symbol === SYM); if (b0) open0 = BigInt(b0.o); }
    closes.push(c);
    /* fills: count trades, match stage fills by explicit client_id, clear latch on sell fill */
    for (const f of batch.fills) { if (f.status === 'filled') { trades++; if (pendId !== null && f.client_id === pendId) { stage = pendStage + 1; if (stage > STAGES) stage = 0; pendStage = 0; pendId = null; } if (f.side === 'sell') { exitSent = false; armed = false; entered = false; stage = 0; peak = 0n; } } else if (f.status === 'rejected') { if (pendId !== null && f.client_id === pendId) { pendStage = 0; pendId = null; } if (f.side === 'sell') exitSent = false; } }
    if (state.warmingUp) return [];
    if (closes.length < 50) return [];
    const held = state.positions.get(SYM); const val = held ? state.value(SYM, held.qty) : 0n; const holding = held !== undefined && val >= MIC;
    if (holding && !prevHolding) peak = 0n; prevHolding = holding;
    /* L4 exit first while holding; no exit -> fall through to staging below (never return [] here) */
    if (holding && held !== undefined && !exitSent) { const cost = held.cost; const gain = cost > 0n ? ((val - cost) * 10000n) / cost : 0n; if (gain > peak) peak = gain; if (gain <= -SL || gain >= TP || (peak >= TRAIL_ARM && gain <= peak - TRAIL_GIVE)) { exitSent = true; return [{ side: 'sell', symbol: SYM, qty: held.qty, max_slippage_bps: SELL_SLIP, client_id: 'x' + i }]; } }
    /* L2 latch arming + L3 trough/rebound trigger */
    const cn = fnum(c); const mx = maxN(480); const dropHi = mx > 0 ? (1 - cn / mx) * 10000 : 0; const dynDip = Math.max(130, KVOL * vol60()); const anchor = open0 !== null ? Math.min(fnum(open0), smaN(360)) : smaN(360);
    if (!armed && !entered && shots < 2 && i >= WIN_LO && i <= WIN_HI && i - lastShotBar >= COOLDOWN) { if (dropHi >= dynDip && cn <= anchor * (1 - OFF / 10000)) { armed = true; trough = c; troughBar = i; } }
    if (armed && trough !== null) { if (c < trough) { trough = c; troughBar = i; } const reb = ((cn - fnum(trough)) / fnum(trough)) * 10000; if (!entered && shots < 2 && i >= WIN_LO && i <= WIN_HI && i - troughBar >= TROUGH_WAIT && reb >= REBOUND && retBps(5) > 0 && retBps(30) >= -40 && state.cash >= CHUNK) { stage = 1; trigBar = i; entered = true; shots++; lastShotBar = i; } }
    /* L4 staging: one chunk per bar, no !holding condition, gated on !exitSent, abandon past window resets latch */
    if (stage >= 1 && stage <= STAGES && pendStage === 0 && !exitSent) { if (i - trigBar > ABANDON_WIN) { stage = 0; armed = false; entered = false; trigBar = -1; } else if (state.cash >= CHUNK) { ordN++; const id = 'c' + trigBar + 's' + stage + '-' + ordN; pendStage = stage; pendId = id; return [{ side: 'buy', symbol: SYM, notional_quote_units: CHUNK, max_slippage_bps: BUY_SLIP, client_id: id }]; } }
    /* L5 insurance micro-buy at bar 1436 when nothing filled yet (MICRO really used in the order) */
    if (i === 1436 && trades === 0 && !microDone && state.cash >= 2n * MIC) { microDone = true; return [{ side: 'buy', symbol: SYM, notional_quote_units: MICRO, max_slippage_bps: BUY_SLIP, client_id: 'm1436' }]; }
    return [];
  },
});
