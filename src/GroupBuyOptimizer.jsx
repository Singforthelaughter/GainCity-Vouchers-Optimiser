import { useState, useMemo, useEffect } from "react";

// localStorage key + version. Bump the version suffix if the persisted shape
// ever changes incompatibly, so old saved data is ignored instead of crashing the app.
const STORAGE_KEY = "gaincity-voucher-optimiser-v1";

// Reads the persisted { items, params, groups, history, runCounter } blob
// from localStorage. Returns null if there's nothing saved, storage is
// unavailable (e.g. private browsing), or the saved JSON is corrupt.
function loadSaved() {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
}

// Gain City department codes (from their discount-sharing table)
const CATS = ["AC", "HA", "AV", "SA", "H&L", "BED", "MISC"];
const CAT_LABELS = {
  AC: "Aircon", HA: "Home appliance", AV: "TV / AV", SA: "Small appliance",
  "H&L": "Home & living", BED: "Bedding", MISC: "Misc",
};

// ---------- calculation engine (matches Gain City sheet exactly) ----------
// Given a list of item prices, a bitmask selecting which items go into Group 1
// (the discounted invoice), and the promo parameters, computes the full
// breakdown for both invoices: Group 1 discount, vouchers earned, Group 2
// voucher redemption cap/usage, total savings, and final amount payable.
function evalSplit(prices, mask, p) {
  let g1 = 0, disc = 0, total = 0;
  for (let i = 0; i < prices.length; i++) {
    total += prices[i];
    if ((mask >> i) & 1) {
      g1 += prices[i];
      disc += Math.round(prices[i] * p.discount);
    }
  }
  const payable = g1 - disc;
  const earned = Math.floor((payable * p.rebate) / p.voucher);
  const g2 = total - g1;
  const cap = Math.floor(g2 / p.block);
  const used = Math.min(earned, cap);
  return {
    g1, g2, disc, payable, earned, used, cap,
    leftover: earned - used,
    voucherDisc: used * p.voucher,
    saving: disc + used * p.voucher,
    final: payable + g2 - used * p.voucher,
    total,
  };
}

// Exact brute force. Tie-break: max saving -> max leftover vouchers -> larger G1 (Gain City style)
// Tries every possible way to split up to 20 items between Group 1 and
// Group 2 (2^n combinations) and keeps the one with the highest total
// saving. Ties are broken by preferring more leftover vouchers, then a
// larger Group 1. Returns the winning bitmask plus how many other splits
// tied on savings (used to show the "N other splits tie" note in the UI).
function optimize(prices, p) {
  const n = prices.length;
  if (n === 0 || n > 20) return null;
  const size = 1 << n;
  let best = null, bestMask = 0, ties = 0;
  for (let m = 0; m < size; m++) {
    const e = evalSplit(prices, m, p);
    if (
      !best ||
      e.saving > best.saving ||
      (e.saving === best.saving &&
        (e.leftover > best.leftover ||
          (e.leftover === best.leftover && e.g1 > best.g1)))
    ) {
      if (best && e.saving === best.saving) ties++; else ties = 0;
      best = e; bestMask = m;
    } else if (best && e.saving === best.saving) ties++;
  }
  return { mask: bestMask, ties };
}

// Formats a number as a rounded Singapore-dollar string, e.g. 1234.5 -> "$1,235".
const fmt = (v) => "$" + Math.round(v).toLocaleString("en-SG");

const DEFAULT_ITEMS = [
  { name: "AC", price: "4039", cat: "AC", included: true },
  { name: "Fridge", price: "1269", cat: "HA", included: true },
  { name: "Washer", price: "719", cat: "HA", included: true },
  { name: "Hood", price: "639", cat: "HA", included: true },
  { name: "Hob", price: "2769", cat: "HA", included: true },
  { name: "Built-in oven", price: "899", cat: "HA", included: true },
  { name: "Mattress", price: "10112", cat: "BED", included: true },
];

const MONO = { fontFamily: "ui-monospace, SFMono-Regular, Menlo, Consolas, monospace" };
const INK = "#161616", RED = "#C8102E", YEL = "#FFD400", MUT = "#6b6b6b", FAINT = "#9a9a9a", GRN = "#0A7D33";

export default function GroupBuyOptimizer() {
  // Restore any previously saved cart/params/history from localStorage on
  // first render (lazy initializers run once), falling back to the defaults.
  const [saved] = useState(loadSaved);

  const [items, setItems] = useState(saved?.items ?? DEFAULT_ITEMS);
  const [groups, setGroups] = useState(saved?.groups ?? null);
  const [params, setParams] = useState(saved?.params ?? { discount: 10, rebate: 20, voucher: 20, block: 100, minSpend: 1000 });
  const [showParams, setShowParams] = useState(false);
  const [tieNote, setTieNote] = useState(0);
  const [history, setHistory] = useState(saved?.history ?? []);
  const [runCounter, setRunCounter] = useState(saved?.runCounter ?? 0);
  const [expandedRun, setExpandedRun] = useState(null);

  // Persists the cart, promo params, current split, and run history to
  // localStorage whenever any of them change, so a page reload (or revisit)
  // restores previous calculations instead of starting from the defaults.
  useEffect(() => {
    try {
      window.localStorage.setItem(
        STORAGE_KEY,
        JSON.stringify({ items, params, groups, history, runCounter })
      );
    } catch {
      // Storage unavailable (private browsing, quota exceeded, etc.) — fail silently.
    }
  }, [items, params, groups, history, runCounter]);

  const p = {
    discount: (parseFloat(params.discount) || 0) / 100,
    rebate: (parseFloat(params.rebate) || 0) / 100,
    voucher: parseFloat(params.voucher) || 20,
    block: parseFloat(params.block) || 100,
  };
  const minSpend = parseFloat(params.minSpend) || 0;

  const valid = items
    .map((it, i) => ({ ...it, i, priceNum: parseFloat(it.price) }))
    .filter((it) => it.priceNum > 0 && it.included !== false);
  const includedCount = valid.length;
  const excludedCount = items.filter((it) => it.included === false).length;

  // Sums item prices per department category, e.g. { AC: 4039, HA: 6295, ... }.
  const catTotalsOf = (arr) => {
    const t = {};
    arr.forEach((v) => { const c = v.cat || "MISC"; t[c] = (t[c] || 0) + v.priceNum; });
    return t;
  };
  // Counts how many categories individually total at least minSpend.
  // Group-buy eligibility requires this count to be >= 2 (see cartEligible below).
  const qualCatCount = (arr) => Object.values(catTotalsOf(arr)).filter((v) => v >= minSpend).length;
  const cartTotal = valid.reduce((a, b) => a + b.priceNum, 0);
  const cartQualCats = qualCatCount(valid);
  const cartEligible = cartQualCats >= 2;

  // Recomputes the invoice breakdown whenever items, params, or the current
  // Group 1/2 assignment change, by converting `groups` into a bitmask and
  // feeding it through evalSplit. Returns null until a split has been chosen.
  const result = useMemo(() => {
    if (valid.length === 0 || !groups) return null;
    let mask = 0;
    valid.forEach((it, k) => { if (groups[it.i] === 1) mask |= 1 << k; });
    return evalSplit(valid.map((v) => v.priceNum), mask, p);
  }, [items, params, groups]); // eslint-disable-line

  const g1Items = groups ? valid.filter((v) => groups[v.i] === 1) : [];
  const g2Items = groups ? valid.filter((v) => groups[v.i] === 2) : [];

  // Records a run into History (capped at the 12 most recent), so past
  // splits (auto or manually tweaked) can be compared and restored later.
  const snapshot = (g, res, label) => {
    const runNo = runCounter + 1;
    setRunCounter(runNo);
    setHistory((h) => [
      {
        id: Date.now(),
        runNo, label,
        time: new Date().toLocaleTimeString("en-SG", { hour: "2-digit", minute: "2-digit" }),
        params: { ...params },
        items: valid.map((v) => ({ name: v.name || `Item ${v.i + 1}`, price: v.priceNum, cat: v.cat || "MISC", group: g[v.i] })),
        allItems: items.map((it) => ({ ...it })),
        groups: { ...g },
        result: res,
      },
      ...h,
    ].slice(0, 12));
  };

  // Runs the brute-force optimizer over the currently included items,
  // applies the winning Group 1/2 split, records the tie count, and saves
  // an "Auto" snapshot to History.
  const distribute = () => {
    const prices = valid.map((v) => v.priceNum);
    const res = optimize(prices, p);
    if (!res) return;
    const g = {};
    valid.forEach((v, k) => { g[v.i] = (res.mask >> k) & 1 ? 1 : 2; });
    setGroups(g);
    setTieNote(res.ties);
    snapshot(g, evalSplit(prices, res.mask, p), "Auto");
  };

  // Reloads a past History run: restores its items, promo params, and group
  // assignment, then scrolls back to the top so the user sees the result.
  const restore = (h) => {
    setItems(h.allItems.map((it) => ({ ...it })));
    setParams({ ...h.params });
    setGroups({ ...h.groups });
    setTieNote(0);
    window.scrollTo({ top: 0, behavior: "smooth" });
  };

  // Removes a single run from History, leaving the rest intact.
  const deleteRun = (id) => {
    setHistory((h) => h.filter((run) => run.id !== id));
    setExpandedRun((cur) => (cur === id ? null : cur));
  };

  // Updates a single field (name/price/cat/etc.) on item `i` and invalidates
  // the current split, since the optimal grouping may have changed.
  const setItem = (i, field, val) => {
    const next = items.map((it) => ({ ...it }));
    next[i][field] = val;
    setItems(next);
    setGroups(null); setTieNote(0);
  };
  // Toggles whether item `i` is included in this round's calculation.
  const toggleInclude = (i) => {
    const next = items.map((it) => ({ ...it }));
    next[i].included = next[i].included === false ? true : false;
    setItems(next);
    setGroups(null); setTieNote(0);
  };
  // Manually flips a single item between Group 1 and Group 2 (overriding the optimizer).
  const toggleGroup = (inputIdx) => setGroups((g) => ({ ...g, [inputIdx]: g[inputIdx] === 1 ? 2 : 1 }));
  // Appends a new blank item row to the cart.
  const addRow = () => { setItems([...items, { name: "", price: "", cat: "MISC", included: true }]); setGroups(null); setTieNote(0); };
  // Removes item `i` from the cart entirely.
  const delRow = (i) => { setItems(items.filter((_, k) => k !== i)); setGroups(null); setTieNote(0); };

  const pct = result && result.total ? ((100 * result.saving) / result.total).toFixed(2) : "0";
  const bestSaving = history.length ? Math.max(...history.map((h) => h.result.saving)) : null;

  return (
    <div className="min-h-screen" style={{ background: "#F2F1EE", color: INK }}>
      <div className="max-w-md lg:max-w-6xl mx-auto px-4 pb-16 pt-6" style={{ fontFamily: "-apple-system, 'Segoe UI', Roboto, sans-serif" }}>

        {/* Header */}
        <div className="flex items-baseline justify-between border-b-4 pb-3 mb-6" style={{ borderColor: INK }}>
          <div>
            <div className="text-xs font-bold tracking-widest uppercase" style={{ color: RED }}>BTO Group Buy</div>
            <h1 className="text-2xl lg:text-3xl font-extrabold tracking-tight">Voucher Optimiser</h1>
          </div>
        </div>

        <div className="lg:grid lg:grid-cols-[420px_1fr] lg:gap-8 lg:items-start">

          {/* ============ LEFT: inputs ============ */}
          <div className="lg:sticky lg:top-4">
            <div className="text-xs font-bold uppercase tracking-widest mb-2" style={{ color: MUT }}>
              Items — lowest displayed price
            </div>
            <div className="rounded-lg overflow-hidden shadow-sm" style={{ background: "#fff" }}>
              {items.map((it, i) => {
                const isOn = it.included !== false;
                return (
                  <div key={i} className="flex items-center gap-1.5 px-3 py-2 border-b" style={{ borderColor: "#EDEDEA", opacity: isOn ? 1 : 0.45 }}>
                    <button
                      onClick={() => toggleInclude(i)}
                      className="w-5 h-5 rounded shrink-0 flex items-center justify-center text-xs font-bold"
                      style={isOn ? { background: INK, color: YEL } : { background: "#fff", border: "1.5px solid #ccc", color: "#ccc" }}
                      title={isOn ? "Included — tap to exclude" : "Excluded — tap to include"}
                    >
                      {isOn ? "\u2713" : ""}
                    </button>
                    <input
                      value={it.name}
                      onChange={(e) => setItem(i, "name", e.target.value)}
                      placeholder={`Item ${i + 1}`}
                      className="flex-1 min-w-0 text-sm py-1 outline-none bg-transparent"
                      style={{ textDecoration: isOn ? "none" : "line-through" }}
                    />
                    <select
                      value={it.cat || "MISC"}
                      onChange={(e) => setItem(i, "cat", e.target.value)}
                      className="text-[10px] font-bold rounded px-1 py-1 outline-none shrink-0 truncate"
                      style={{ background: "#EDEDEA", color: MUT, maxWidth: 96 }}
                      title={CAT_LABELS[it.cat || "MISC"]}
                    >
                      {CATS.map((c) => <option key={c} value={c}>{CAT_LABELS[c]}</option>)}
                    </select>
                    <div className="flex items-center shrink-0" style={MONO}>
                      <span className="text-xs mr-0.5" style={{ color: FAINT }}>$</span>
                      <input
                        value={it.price}
                        onChange={(e) => setItem(i, "price", e.target.value.replace(/[^0-9.]/g, ""))}
                        placeholder="0"
                        inputMode="decimal"
                        className="w-14 text-sm text-right py-1 outline-none bg-transparent"
                        style={{ textDecoration: isOn ? "none" : "line-through" }}
                      />
                    </div>
                    <button onClick={() => delRow(i)} className="text-lg leading-none px-0.5 shrink-0" style={{ color: "#c9c9c9" }}>×</button>
                  </div>
                );
              })}
              <button onClick={addRow} className="w-full py-2.5 text-sm font-semibold" style={{ color: RED }}>
                + Add item
              </button>
            </div>
            <div className="mt-1.5 text-[11px]" style={{ color: FAINT }}>
              Checkbox = include/exclude from this round ({includedCount} in, {excludedCount} out). Grey tag = Gain City department.
            </div>

            {/* Cart eligibility */}
            {includedCount > 0 && (
              <div className="mt-3 rounded-lg px-3 py-2 text-xs font-semibold flex items-center gap-2"
                style={cartEligible ? { background: "#E7F3EB", color: GRN } : { background: "#FBE9EB", color: RED }}>
                <span>{cartEligible ? "\u2713" : "\u26a0"}</span>
                <span>
                  {cartEligible
                    ? `Qualifies: ${cartQualCats} categories each ≥ ${fmt(minSpend)} (cart total ${fmt(cartTotal)})`
                    : `Not eligible yet: only ${cartQualCats} categor${cartQualCats === 1 ? "y" : "ies"} reach${cartQualCats === 1 ? "es" : ""} ${fmt(minSpend)} — need at least 2`}
                </span>
              </div>
            )}

            {/* Discount + promo terms */}
            <div className="mt-4 flex items-center gap-2 rounded-lg px-3 py-2.5 shadow-sm" style={{ background: "#fff" }}>
              <span className="text-xs font-bold uppercase tracking-widest" style={{ color: MUT }}>Group 1 discount</span>
              <div className="flex items-center ml-auto">
                <input
                  value={params.discount}
                  inputMode="decimal"
                  onChange={(e) => { setParams({ ...params, discount: e.target.value.replace(/[^0-9.]/g, "") }); setGroups(null); }}
                  className="w-14 text-right text-lg font-extrabold px-2 py-1 rounded-md outline-none"
                  style={{ background: INK, color: YEL, ...MONO }}
                />
                <span className="text-lg font-extrabold ml-1">%</span>
              </div>
            </div>

            <button
              onClick={() => setShowParams(!showParams)}
              className="mt-2 text-xs font-bold uppercase tracking-widest flex items-center gap-1"
              style={{ color: MUT }}
            >
              More promo terms {showParams ? "\u25be" : "\u25b8"}
              <span className="normal-case font-normal tracking-normal ml-1">
                ({params.rebate}% rebate · ${params.voucher} voc / ${params.block} · min ${params.minSpend})
              </span>
            </button>
            {showParams && (
              <div className="mt-2 grid grid-cols-4 gap-2 rounded-lg p-3" style={{ background: "#fff" }}>
                {[["rebate", "Rebate %"], ["voucher", "Voucher $"], ["block", "Per $ spent"], ["minSpend", "Min spend $"]].map(([key, label]) => (
                  <label key={key} className="text-xs" style={{ color: MUT }}>
                    {label}
                    <input
                      value={params[key]}
                      inputMode="decimal"
                      onChange={(e) => { setParams({ ...params, [key]: e.target.value.replace(/[^0-9.]/g, "") }); setGroups(null); }}
                      className="mt-1 w-full border rounded-md px-2 py-1.5 text-sm text-black outline-none"
                      style={{ borderColor: "#E0DFDB", ...MONO }}
                    />
                  </label>
                ))}
              </div>
            )}

            <button
              onClick={distribute}
              disabled={includedCount === 0 || includedCount > 20}
              className="mt-5 w-full py-3.5 rounded-lg text-base font-extrabold tracking-wide shadow-md active:scale-[0.99]"
              style={{ background: RED, color: "#fff", opacity: includedCount === 0 || includedCount > 20 ? 0.4 : 1 }}
            >
              DISTRIBUTE — find best split
            </button>
            {includedCount > 20 && (
              <div className="mt-1 text-xs text-center" style={{ color: RED }}>Max 20 items for exact optimisation.</div>
            )}
            {tieNote > 0 && (
              <div className="mt-2 text-xs text-center" style={{ color: MUT }}>
                {tieNote} other split{tieNote > 1 ? "s" : ""} give the same cash savings — this one maximises leftover vouchers.
              </div>
            )}
            {!groups && includedCount > 0 && (
              <div className="mt-3 text-xs text-center lg:text-left" style={{ color: FAINT }}>
                Tap Distribute to see the best Group 1 / Group 2 split. Each run is saved to History for comparison.
              </div>
            )}
          </div>

          {/* ============ RIGHT: results ============ */}
          <div className="mt-6 lg:mt-0">
            {result && groups && (
              <div className="space-y-4">
                <div className="sm:grid sm:grid-cols-2 sm:gap-4 space-y-4 sm:space-y-0">
                  {/* Group 1 */}
                  <div className="rounded-lg shadow-sm overflow-hidden flex flex-col" style={{ background: "#fff", borderTop: `4px solid ${INK}` }}>
                    <div className="px-4 pt-3 pb-1 flex items-center justify-between gap-2">
                      <div className="text-[10px] font-bold uppercase tracking-widest" style={{ color: MUT }}>
                        Group 1 · {params.discount}% off + rebate
                      </div>
                      <div className="text-[10px] font-bold px-1.5 py-0.5 rounded-sm" style={{ background: INK, color: YEL }}>
                        {g1Items.length} item{g1Items.length !== 1 ? "s" : ""}
                      </div>
                    </div>
                    <div className="px-4 py-1 flex-1">
                      {g1Items.length === 0 && <div className="text-xs py-2" style={{ color: FAINT }}>No items in Group 1.</div>}
                      {g1Items.map((it) => {
                        const d = Math.round(it.priceNum * p.discount);
                        return (
                          <div key={it.i} className="flex items-center gap-2 py-1 border-b border-dashed" style={{ borderColor: "#EEE" }}>
                            <button onClick={() => toggleGroup(it.i)} className="text-[10px] font-bold w-6 h-5 rounded shrink-0"
                              style={{ background: INK, color: YEL }} title="Move to Group 2">1</button>
                            <span className="flex-1 min-w-0 truncate text-sm">{it.name || `Item ${it.i + 1}`}</span>
                            <span className="text-[9px] font-bold px-1 rounded-sm shrink-0 truncate" style={{ background: "#EDEDEA", color: MUT, maxWidth: 72 }} title={CAT_LABELS[it.cat || "MISC"]}>{CAT_LABELS[it.cat || "MISC"]}</span>
                            <span className="text-xs line-through" style={{ ...MONO, color: "#b3b3b3" }}>{fmt(it.priceNum)}</span>
                            <span className="text-sm font-semibold w-16 text-right" style={MONO}>{fmt(it.priceNum - d)}</span>
                          </div>
                        );
                      })}
                    </div>
                    <div className="px-4 py-3" style={{ background: "#FAFAF8" }}>
                      <Row label="Subtotal" value={fmt(result.g1)} />
                      <Row label={`−${params.discount}% off`} value={"−" + fmt(result.disc)} red />
                      <Row label="Pay" value={fmt(result.payable)} bold />
                      <div className="mt-1 pt-1 border-t border-dashed" style={{ borderColor: "#DDD" }}>
                        <Row label={`Vouchers earned ($${params.voucher})`} value={result.earned} />
                      </div>
                    </div>
                  </div>

                  {/* Group 2 */}
                  <div className="rounded-lg shadow-sm overflow-hidden flex flex-col" style={{ background: "#fff", borderTop: `4px solid ${RED}` }}>
                    <div className="px-4 pt-3 pb-1 flex items-center justify-between gap-2">
                      <div className="text-[10px] font-bold uppercase tracking-widest" style={{ color: MUT }}>
                        Group 2 · redeem vouchers
                      </div>
                      <div className="text-[10px] font-bold px-1.5 py-0.5 rounded-sm" style={{ background: "#E8E7E3", color: INK }}>
                        {g2Items.length} item{g2Items.length !== 1 ? "s" : ""}
                      </div>
                    </div>
                    <div className="px-4 py-1 flex-1">
                      {g2Items.length === 0 && <div className="text-xs py-2" style={{ color: FAINT }}>No items in Group 2.</div>}
                      {g2Items.map((it) => (
                        <div key={it.i} className="flex items-center gap-2 py-1 border-b border-dashed" style={{ borderColor: "#EEE" }}>
                          <button onClick={() => toggleGroup(it.i)} className="text-[10px] font-bold w-6 h-5 rounded shrink-0"
                            style={{ background: "#E8E7E3", color: INK }} title="Move to Group 1">2</button>
                          <span className="flex-1 min-w-0 truncate text-sm">{it.name || `Item ${it.i + 1}`}</span>
                          <span className="text-[9px] font-bold px-1 rounded-sm shrink-0 truncate" style={{ background: "#EDEDEA", color: MUT, maxWidth: 72 }} title={CAT_LABELS[it.cat || "MISC"]}>{CAT_LABELS[it.cat || "MISC"]}</span>
                          <span className="text-sm font-semibold w-20 text-right" style={MONO}>{fmt(it.priceNum)}</span>
                        </div>
                      ))}
                    </div>
                    <div className="px-4 py-3" style={{ background: "#FAFAF8" }}>
                      <Row label="Subtotal" value={fmt(result.g2)} />
                      <Row label={`Redeem cap (per $${params.block})`} value={result.cap} />
                      <Row label={`${result.used} vouchers used`} value={"−" + fmt(result.voucherDisc)} red />
                      <Row label="Pay" value={fmt(result.g2 - result.voucherDisc)} bold />
                    </div>
                  </div>
                </div>

                {/* Summary */}
                <div className="rounded-lg p-4 shadow-sm" style={{ background: INK, color: "#fff" }}>
                  <Row label="Displayed total" value={fmt(result.total)} dim />
                  <Row label="You pay" value={fmt(result.final)} big />
                  <div className="flex justify-between items-baseline mt-2 pt-2 border-t" style={{ borderColor: "#333" }}>
                    <span className="text-sm font-bold" style={{ color: YEL }}>Savings</span>
                    <span className="text-xl font-extrabold" style={{ ...MONO, color: YEL }}>
                      {fmt(result.saving)} <span className="text-sm font-bold">({pct}%)</span>
                    </span>
                  </div>
                  {result.leftover > 0 && (
                    <div className="mt-3 flex items-center gap-2 flex-wrap">
                      {Array.from({ length: Math.min(result.leftover, 8) }).map((_, k) => (
                        <span key={k} className="text-[10px] font-extrabold px-2 py-1 rounded-sm"
                          style={{ background: YEL, color: INK, ...MONO }}>
                          ${p.voucher} VOC
                        </span>
                      ))}
                      <span className="text-xs" style={{ color: "#bbb" }}>
                        +{result.leftover} leftover ({fmt(result.leftover * p.voucher)}) issued to you
                      </span>
                    </div>
                  )}
                </div>
              </div>
            )}

            {/* History */}
            {history.length > 0 && (
              <div className="mt-8">
                <div className="flex items-baseline justify-between mb-2">
                  <div className="text-xs font-bold uppercase tracking-widest" style={{ color: MUT }}>
                    History — {history.length} run{history.length > 1 ? "s" : ""}
                  </div>
                  <button onClick={() => { setHistory([]); setExpandedRun(null); setRunCounter(0); }} className="text-[11px] font-semibold" style={{ color: FAINT }}>
                    Clear all
                  </button>
                </div>

                <div className="flex gap-3 overflow-x-auto pb-2 lg:grid lg:grid-cols-3 lg:overflow-visible snap-x">
                  {history.map((h) => {
                    const isBest = h.result.saving === bestSaving;
                    const dSave = result ? h.result.saving - result.saving : null;
                    const dPay = result ? h.result.final - result.final : null;
                    const sgn = (d) => (d > 0 ? "+" : "\u2212") + fmt(Math.abs(d));
                    const open = expandedRun === h.id;
                    return (
                      <div key={h.id}
                        className="shrink-0 w-64 lg:w-auto snap-start rounded-lg shadow-sm overflow-hidden"
                        style={{ background: "#fff", border: isBest ? `2px solid ${YEL}` : "2px solid transparent" }}>
                        <div className="px-3 pt-2.5 pb-1 flex items-center justify-between gap-2">
                          <div className="text-[10px] font-bold uppercase tracking-widest truncate" style={{ color: MUT }}>
                            Run {h.runNo} · {h.label} · {h.time}
                          </div>
                          <div className="flex items-center gap-1.5 shrink-0">
                            {isBest && (
                              <span className="text-[9px] font-extrabold px-1.5 py-0.5 rounded-sm" style={{ background: YEL, color: INK }}>BEST</span>
                            )}
                            <button onClick={() => deleteRun(h.id)} className="text-sm leading-none px-0.5" style={{ color: "#c9c9c9" }} title="Delete this run">×</button>
                          </div>
                        </div>
                        <div className="px-3 pb-2">
                          <div className="flex justify-between items-baseline">
                            <span className="text-xs" style={{ color: MUT }}>Savings</span>
                            <span className="text-base font-extrabold" style={MONO}>
                              {fmt(h.result.saving)}
                              <span className="text-[10px] font-bold ml-1" style={{ color: MUT }}>
                                ({h.result.total ? ((100 * h.result.saving) / h.result.total).toFixed(1) : 0}%)
                              </span>
                              {dSave !== null && (
                                <span className="text-[10px] font-bold ml-1.5" style={{ color: dSave > 0 ? GRN : dSave < 0 ? RED : FAINT }}>
                                  {dSave === 0 ? "=" : sgn(dSave)}
                                </span>
                              )}
                            </span>
                          </div>
                          <div className="flex justify-between items-baseline">
                            <span className="text-xs" style={{ color: MUT }}>You pay</span>
                            <span className="text-sm font-semibold" style={MONO}>
                              {fmt(h.result.final)}
                              {dPay !== null && (
                                <span className="text-[10px] font-bold ml-1.5" style={{ color: dPay < 0 ? GRN : dPay > 0 ? RED : FAINT }}>
                                  {dPay === 0 ? "=" : sgn(dPay)}
                                </span>
                              )}
                            </span>
                          </div>
                          <div className="text-xs mt-0.5" style={{ color: MUT }}>
                            {h.items.length} items · {h.params.discount}% · leftover {h.result.leftover}
                          </div>
                        </div>
                        {open && (
                          <div className="px-3 pb-2 border-t border-dashed pt-1.5" style={{ borderColor: "#EEE" }}>
                            {[1, 2].map((gn) => (
                              <div key={gn} className="mb-1">
                                <div className="text-[9px] font-bold uppercase tracking-widest" style={{ color: FAINT }}>Group {gn}</div>
                                {h.items.filter((x) => x.group === gn).map((x, k) => (
                                  <div key={k} className="flex justify-between text-xs py-0.5">
                                    <span className="truncate mr-2">{x.name} <span style={{ color: FAINT }}>· {CAT_LABELS[x.cat] || x.cat}</span></span>
                                    <span style={MONO}>{fmt(x.price)}</span>
                                  </div>
                                ))}
                              </div>
                            ))}
                          </div>
                        )}
                        <div className="flex border-t" style={{ borderColor: "#EDEDEA" }}>
                          <button onClick={() => setExpandedRun(open ? null : h.id)}
                            className="flex-1 py-2 text-[11px] font-bold" style={{ color: MUT }}>
                            {open ? "Hide items" : "Show items"}
                          </button>
                          <button onClick={() => restore(h)}
                            className="flex-1 py-2 text-[11px] font-bold border-l" style={{ color: RED, borderColor: "#EDEDEA" }}>
                            Restore
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>
                <div className="mt-1 text-[11px]" style={{ color: FAINT }}>
                  Every Distribute is saved automatically. The small coloured deltas compare each run against the CURRENT split: green = better (more savings / lower pay), red = worse. Note "You pay" deltas also reflect cart changes, not just the split. History is saved in this browser and persists across reloads — use "Clear all" or the × on a run to wipe it.
                </div>
              </div>
            )}

            {result && (
              <div className="mt-6 text-[11px] leading-relaxed" style={{ color: "#8a8a8a" }}>
                Group 1 items get {params.discount}% off and earn a {params.rebate}% rebate in ${params.voucher} vouchers
                (rounded down). Group 2 items pay displayed price and redeem 1 voucher per ${params.block} spent — all in
                one transaction. Group buy eligibility (checked on the whole cart before distribution): at least 2
                departments with ≥ {fmt(minSpend)} spend each. Leftover vouchers are issued for future use (1 yr,
                Sungei Kadut, exclusions apply). Tap the 1/2 chip beside any item to override — recalculates live.
              </div>
            )}
          </div>
        </div>

        {/* Footer: crowdsource a photo of the real Gain City discount sheet */}
        <div className="mt-10 pt-4 border-t text-center" style={{ borderColor: "#E0DFDB" }}>
          <p className="text-[11px]" style={{ color: FAINT }}>
            Spotted a calculation that doesn't match Gain City's actual sheet? Send a photo and help improve this tool.
          </p>
          <a
            href="https://forms.gle/vsKj5S6rkFvoXzkc9"
            target="_blank"
            rel="noopener noreferrer"
            className="mt-2 inline-block text-xs font-semibold px-3 py-1.5 rounded-full border"
            style={{ color: MUT, borderColor: "#D8D7D2" }}
          >
            Submit a photo of the Gain City sheet
          </a>
          <p className="mt-4 text-[11px]" style={{ color: FAINT }}>
            <a
              href="https://github.com/Singforthelaughter/GainCity-Vouchers-Optimiser"
              target="_blank"
              rel="noopener noreferrer"
              className="underline"
              style={{ color: FAINT }}
            >
              View source on GitHub
            </a>
          </p>
        </div>
      </div>
    </div>
  );
}

// Small presentational helper: renders a label/value line item (used throughout
// the Group 1/2 and summary cards), with optional bold/red/dim/big styling.
function Row({ label, value, bold, red, dim, big }) {
  return (
    <div className="flex justify-between items-baseline py-0.5">
      <span className={`text-xs ${bold ? "font-bold" : ""}`} style={{ color: dim ? "#999" : red ? "#C8102E" : undefined, opacity: dim ? 1 : 0.85 }}>
        {label}
      </span>
      <span
        className={big ? "text-2xl font-extrabold" : `text-sm ${bold ? "font-extrabold" : "font-medium"}`}
        style={{ ...MONO, color: red ? "#C8102E" : undefined }}
      >
        {value}
      </span>
    </div>
  );
}
