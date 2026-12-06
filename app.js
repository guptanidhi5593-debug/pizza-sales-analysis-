"use strict";

/* =====================================================================
   Pizza Sales Dashboard  -  reads data.json (created by step 1 notebook)
   ===================================================================== */

const CONFIG = {
  dataUrl: "data.json",
  currency: "$",          // change if your prices are not in dollars
  forecastMonths: 3,
};

const QUAD = {
  1: { name: "Star Performers",         color: "#2e7d32", action: "Protect & promote" },
  2: { name: "High Qty + Low Revenue",  color: "#f9a825", action: "Test price / bundles" },
  3: { name: "Low Qty + High Revenue",  color: "#1565c0", action: "Grow awareness" },
  4: { name: "Low Qty + Low Revenue",   color: "#c62828", action: "Review or drop" },
};
const CLUSTER_COLORS = ["#6a1b9a", "#00838f", "#ef6c00", "#455a64", "#ad1457", "#558b2f", "#4e342e", "#283593"];
const METRIC_LABEL = { total_revenue: "Revenue", total_quantity: "Quantity" };

let DATA = null;
let metric = "total_revenue";

/* ---------------------------------------------------------------- utils */
const $ = (sel) => document.querySelector(sel);
const nf = new Intl.NumberFormat("en-US", { maximumFractionDigits: 0 });

function esc(s) {
  return String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
}
function compact(v) {
  if (v === null || v === undefined || Number.isNaN(v)) return "–";
  const a = Math.abs(v);
  if (a >= 1e6) return (v / 1e6).toFixed(2) + "M";
  if (a >= 1e4) return (v / 1e3).toFixed(1) + "K";
  return nf.format(v);
}
const money = (v) => (v === null || v === undefined ? "–" : CONFIG.currency + compact(v));
const fmtMetric = (v) => (metric === "total_revenue" ? money(v) : compact(v));
const mean = (a) => a.reduce((s, x) => s + x, 0) / (a.length || 1);
const sum = (a) => a.reduce((s, x) => s + x, 0);
function pFmt(p) {
  if (p === null || p === undefined) return "n/a";
  return p < 0.001 ? "< 0.001" : p.toFixed(3);
}
function num(v, d = 2) {
  return v === null || v === undefined || Number.isNaN(v) ? "–" : Number(v).toFixed(d);
}
/** first key whose value is a string (used where the product/category column name varies) */
function labelKey(row, exclude = []) {
  return Object.keys(row).find((k) => typeof row[k] === "string" && !exclude.includes(k));
}

/* --------------------------------------------------------------- theming */
function theme() {
  const cs = getComputedStyle(document.documentElement);
  const g = (n) => cs.getPropertyValue(n).trim();
  return { text: g("--text") || "#222", muted: g("--muted") || "#666", grid: g("--grid") || "#ddd" };
}
function deepMerge(target, src) {
  for (const k in src) {
    const v = src[k];
    if (v && typeof v === "object" && !Array.isArray(v)) {
      target[k] = deepMerge(target[k] && typeof target[k] === "object" ? target[k] : {}, v);
    } else {
      target[k] = v;
    }
  }
  return target;
}
function layout(extra = {}) {
  const t = theme();
  const base = {
    paper_bgcolor: "rgba(0,0,0,0)",
    plot_bgcolor: "rgba(0,0,0,0)",
    font: { color: t.text, size: 12 },
    margin: { l: 56, r: 16, t: 8, b: 44 },
    xaxis: { gridcolor: t.grid, zerolinecolor: t.grid, automargin: true },
    yaxis: { gridcolor: t.grid, zerolinecolor: t.grid, automargin: true },
    legend: { orientation: "h", y: -0.22 },
  };
  return deepMerge(base, extra);
}
const PLOT_CFG = { responsive: true, displaylogo: false, modeBarButtonsToRemove: ["lasso2d", "select2d"] };

function draw(id, traces, lay = {}) {
  const el = document.getElementById(id);
  if (!el) return;
  Plotly.react(el, traces, layout(lay), PLOT_CFG);
}
/* ---------------------------------------------------------------- animation helpers */
const elOf = (id) => document.getElementById(id);
const clone = (o) => JSON.parse(JSON.stringify(o));
const mergeLay = (lay, extra) => deepMerge(clone(lay), extra);
function padRange(lo, hi, frac = 0.08) {
  const d = hi - lo || Math.abs(hi) || 1;
  return [lo - d * frac, hi + d * frac];
}

/**
 * Draw a chart with an animation.
 * anim = { duration, ease, startTraces(), startLayout, finalLayout, frame(e, p) }
 * Without `anim` it just draws the final picture.
 */
function animateChart(id, traces, lay, anim) {
  const el = elOf(id);
  if (!el) return;
  if (!anim) { draw(id, traces, lay); return; }
  Anim.chart(el, {
    duration: anim.duration, ease: anim.ease,
    start: () => Plotly.react(el, anim.startTraces(), layout(mergeLay(lay, anim.startLayout || {})), PLOT_CFG),
    frame: anim.frame,
    finish: () => Plotly.react(el, traces, layout(mergeLay(lay, anim.finalLayout || {})), PLOT_CFG),
  });
}

/** bars grow from 0, one after another */
function barAnim(traces, vals, vertical, reverse = false) {
  const axis = vertical ? "y" : "x";
  const max = Math.max(...vals, 0);
  const n = vals.length;
  const zero = vals.map(() => 0);
  return {
    duration: 1100,
    startLayout: { [axis + "axis"]: { range: [0, max * 1.2 || 1] } },
    startTraces: () => [{ ...traces[0], [axis]: zero }],
    frame: (e, p) => ({
      idx: [0],
      data: { [axis]: [vals.map((v, i) => v * Anim.stagger(p, reverse ? n - 1 - i : i, n, 0.45))] },
    }),
  };
}

/** run one renderer; if it fails show the error inside that panel only */
function safe(name, fn) {
  try {
    fn();
  } catch (err) {
    console.error(`[${name}]`, err);
    const el = document.getElementById(name);
    if (el) el.innerHTML = `<p style="color:var(--bad);font-size:.8rem">Could not draw this chart: ${esc(err.message)}</p>`;
  }
}
function emptyMsg(id, msg) {
  const el = document.getElementById(id);
  if (el) el.innerHTML = `<p style="color:var(--muted);font-size:.85rem;padding:12px">${esc(msg)}</p>`;
}

/* ------------------------------------------------------------ data access */
const products = () => DATA.quadrant_analysis?.products ?? [];
const sales = () => DATA.sales_analysis ?? {};
const prodKey = (p) => p.product;
const quadColor = (id) => QUAD[id]?.color ?? "#888";

/* ======================================================================
   1. DESCRIPTIVE
   ====================================================================== */
function renderHeader() {
  const info = DATA.project_info ?? {};
  const o = DATA.overall_statistics ?? {};
  const dr = o.date_range ?? {};
  const range = dr.start ? `${String(dr.start).slice(0, 10)} → ${String(dr.end).slice(0, 10)}` : "";
  $("#meta").textContent =
    [range, info.rows_cleaned ? `${nf.format(info.rows_cleaned)} clean order lines (raw: ${nf.format(info.rows_raw)})` : "",
     info.generated_at ? `data generated ${info.generated_at.replace("T", " ")}` : ""].filter(Boolean).join("  ·  ");
  const notes = (info.notes ?? []).join(" ");
  $("#foot").textContent = notes + " Charts: Plotly.js. Numbers come from data.json (pandas, statsmodels, scikit-learn, SciPy).";
}

function renderKPIs() {
  const o = DATA.overall_statistics ?? {};
  const cards = [
    ["Revenue", o.total_revenue, money, "all time"],
    ["Orders", o.total_orders ?? 0, (v) => nf.format(v), "unique orders"],
    ["Pizzas sold", o.total_quantity ?? 0, (v) => nf.format(v), `${num(o.average_items_per_order, 2)} per order`],
    ["Avg order value", o.average_order_value, (v) => CONFIG.currency + num(v, 2), "revenue / orders"],
    ["Pizza types", o.unique_products ?? 0, (v) => nf.format(v), "on the menu"],
  ];
  $("#kpis").innerHTML = cards
    .map(([l, , , s], i) => `<div class="kpi"><div class="lbl">${esc(l)}</div><div class="val" id="kpi-${i}">–</div><div class="sub">${esc(s)}</div></div>`)
    .join("");
  cards.forEach(([, target, fmt], i) => {
    const el = elOf(`kpi-${i}`);
    if (target === null || target === undefined) el.textContent = "–";
    else Anim.countUp(el, target, fmt);               // numbers count up from 0
  });
}

function renderMonthly() {
  const m = (sales().monthly ?? []).filter((r) => r.order_month);
  if (!m.length) return emptyMsg("ch-monthly", "No monthly data in data.json");
  const xs = m.map((r) => r.order_month), ys = m.map((r) => r[metric]), cd = m.map((r) => r.revenue_mom_growth_pct);
  const traces = [{
    x: xs, y: ys, type: "scatter", mode: "lines+markers", fill: "tozeroy",
    line: { color: "#3f7a2f", width: 3 }, fillcolor: "rgba(63,122,47,.15)", customdata: cd,
    hovertemplate: `%{x}<br>${METRIC_LABEL[metric]}: %{y:,.0f}<br>MoM revenue: %{customdata:.1f}%<extra></extra>`,
  }];
  animateChart("ch-monthly", traces, { yaxis: { title: METRIC_LABEL[metric], rangemode: "tozero" } }, {
    duration: 1500, ease: "linear",
    startLayout: { xaxis: { type: "category", range: [-0.5, xs.length - 0.5] }, yaxis: { range: [0, Math.max(...ys) * 1.12] } },
    startTraces: () => [{ ...traces[0], x: [xs[0]], y: [ys[0]], customdata: [cd[0]] }],
    frame: (e, p) => {
      const k = Math.max(1, Math.ceil(p * xs.length));
      return { idx: [0], data: { x: [xs.slice(0, k)], y: [ys.slice(0, k)], customdata: [cd.slice(0, k)] } };
    },
  });
}

function renderCategory() {
  const rows = sales().by_category ?? [];
  if (!rows.length) return emptyMsg("ch-category", "No category data in data.json");
  const k = labelKey(rows[0]);
  const sorted = [...rows].sort((a, b) => b[metric] - a[metric]);
  const vals = sorted.map((r) => r[metric]);
  const traces = [{
    x: sorted.map((r) => r[k]), y: vals, type: "bar", marker: { color: "#3f7a2f" },
    text: sorted.map((r) => `${num(r.revenue_share_pct, 1)}% rev`), textposition: "outside",
    hovertemplate: "%{x}<br>%{y:,.0f}<extra></extra>",
  }];
  animateChart("ch-category", traces, { yaxis: { title: METRIC_LABEL[metric], rangemode: "tozero" }, margin: { t: 20 } },
    barAnim(traces, vals, true));
}

function renderTop() {
  const top = [...products()].sort((a, b) => b[metric] - a[metric]).slice(0, 10).reverse();
  if (!top.length) return emptyMsg("ch-top", "No product data in data.json");
  const vals = top.map((p) => p[metric]);
  const traces = [{
    y: top.map(prodKey), x: vals, type: "bar", orientation: "h",
    marker: { color: top.map((p) => quadColor(p.quadrant_id)) },
    customdata: top.map((p) => QUAD[p.quadrant_id]?.name),
    hovertemplate: "%{y}<br>%{x:,.0f}<br>%{customdata}<extra></extra>",
  }];
  animateChart("ch-top", traces, { margin: { l: 170 }, xaxis: { title: METRIC_LABEL[metric] } },
    barAnim(traces, vals, false, true));
}

function renderHour() {
  const rows = (sales().by_hour ?? []).filter((r) => r.hour !== null);
  if (!rows.length) return emptyMsg("ch-hour", "No hourly data (time column missing?)");
  const vals = rows.map((r) => r[metric]);
  const peak = Math.max(...vals);
  const traces = [{
    x: rows.map((r) => r.hour), y: vals, type: "bar",
    marker: { color: rows.map((r) => (r[metric] === peak ? "#c0392b" : "#8fb98a")) },
    hovertemplate: "%{x}:00<br>%{y:,.0f}<extra></extra>",
  }];
  animateChart("ch-hour", traces, { xaxis: { title: "Hour of day", dtick: 1 }, yaxis: { title: METRIC_LABEL[metric] } },
    barAnim(traces, vals, true));
}

/* ======================================================================
   2. DIAGNOSTIC
   ====================================================================== */
function renderQuadrantScatter() {
  const P = products();
  if (!P.length) return emptyMsg("ch-quadrant", "No product data in data.json");
  const th = DATA.quadrant_analysis.thresholds ?? {};
  const traces = [1, 2, 3, 4].map((q) => {
    const sub = P.filter((p) => p.quadrant_id === q);
    const topNames = new Set([...sub].sort((a, b) => b.total_revenue - a.total_revenue).slice(0, 4).map(prodKey));
    return {
      name: `Q${q} ${QUAD[q].name} (${sub.length})`, type: "scatter", mode: "markers+text",
      x: sub.map((p) => p.total_quantity), y: sub.map((p) => p.total_revenue),
      text: sub.map((p) => (topNames.has(prodKey(p)) ? prodKey(p) : "")),
      textposition: "top center", textfont: { size: 9 },
      marker: { size: 11, color: QUAD[q].color, line: { color: "#fff", width: 1 } },
      customdata: sub.map((p) => [prodKey(p), p.category ?? "", p.avg_selling_price]),
      hovertemplate: "<b>%{customdata[0]}</b><br>%{customdata[1]}<br>Qty: %{x:,.0f}<br>Revenue: %{y:,.0f}<br>Avg price: %{customdata[2]:.2f}<extra></extra>",
    };
  });

  const xs = P.map((p) => p.total_quantity), ys = P.map((p) => p.total_revenue);
  const xMin = Math.min(...xs), xMax = Math.max(...xs);
  let ols = null;
  const m1 = DATA.statsmodels_results?.model_1_revenue_on_quantity;
  if (m1?.coefficients) {
    const b0 = m1.coefficients.const, b1 = m1.coefficients.total_quantity;
    ols = { y0: b0 + b1 * xMin, y1: b0 + b1 * xMax };
    traces.push({
      name: `OLS fit (R² = ${num(m1.r_squared, 2)})`, type: "scatter", mode: "lines",
      x: [xMin, xMax], y: [ols.y0, ols.y1],
      line: { color: "#888", dash: "dot", width: 2 }, hoverinfo: "skip",
    });
  }
  const shapes = [], annotations = [];
  if (th.quantity_median != null && th.revenue_median != null) {
    shapes.push(
      { type: "line", x0: th.quantity_median, x1: th.quantity_median, y0: 0, y1: 1, yref: "paper", line: { dash: "dash", color: "#555", width: 1 } },
      { type: "line", y0: th.revenue_median, y1: th.revenue_median, x0: 0, x1: 1, xref: "paper", line: { dash: "dash", color: "#555", width: 1 } },
    );
    annotations.push(
      { x: th.quantity_median, y: 1, yref: "paper", text: `median qty ${compact(th.quantity_median)}`, showarrow: false, xanchor: "left", yanchor: "top", font: { size: 10 } },
      { y: th.revenue_median, x: 1, xref: "paper", text: `median revenue ${compact(th.revenue_median)}`, showarrow: false, xanchor: "right", yanchor: "bottom", font: { size: 10 } },
    );
  }
  // fixed axis ranges (start AND final) so points can move without the axes jumping around
  const xr = padRange(xMin, xMax, 0.08), yr = padRange(Math.min(...ys), Math.max(...ys), 0.1);
  const lay = {
    xaxis: { title: "Total quantity sold", range: xr }, yaxis: { title: "Total revenue", range: yr },
    shapes, annotations, margin: { t: 14 }, legend: { orientation: "h", y: -0.16 },
  };

  const rnd = Anim.rng(11);
  const starts = traces.map((t, ti) => (ti < 4 ? t.x.map(() => [Anim.lerp(xr[0], xr[1], rnd()), Anim.lerp(yr[0], yr[1], rnd())]) : null));
  const idx = traces.map((_, i) => i);
  animateChart("ch-quadrant", traces, lay, {
    duration: 1900,
    startTraces: () => traces.map((t, ti) => (ti < 4
      ? { ...t, x: starts[ti].map((s0) => s0[0]), y: starts[ti].map((s0) => s0[1]), text: t.text.map(() => "") }
      : { ...t, y: [(ols.y0 + ols.y1) / 2, (ols.y0 + ols.y1) / 2] })),
    frame: (e, p) => {
      const X = [], Y = [];
      traces.forEach((t, ti) => {
        if (ti < 4) {                                   // points fly from random spots to their real position
          const n = t.x.length;
          X.push(t.x.map((fx, i) => Anim.lerp(starts[ti][i][0], fx, Anim.stagger(p, i, n, 0.5))));
          Y.push(t.y.map((fy, i) => Anim.lerp(starts[ti][i][1], fy, Anim.stagger(p, i, n, 0.5))));
        } else {                                        // regression line swings into its slope
          const mid = (ols.y0 + ols.y1) / 2;
          X.push(t.x);
          Y.push([Anim.lerp(mid, ols.y0, e), Anim.lerp(mid, ols.y1, e)]);
        }
      });
      return { idx, data: { x: X, y: Y } };
    },
  });
}

function renderTreemap() {
  const P = products();
  if (!P.length) return emptyMsg("ch-tree", "No product data in data.json");
  const cats = {};
  P.forEach((p) => { const c = p.category || "Unknown"; cats[c] = (cats[c] || 0) + p.total_revenue; });
  const ids = ["All"], labels = ["All"], parents = [""], values = [sum(Object.values(cats))], colors = ["#9aa1ad"];
  Object.entries(cats).forEach(([c, v]) => { ids.push("c:" + c); labels.push(c); parents.push("All"); values.push(v); colors.push("#b7bfcb"); });
  P.forEach((p) => {
    ids.push("p:" + prodKey(p)); labels.push(prodKey(p)); parents.push("c:" + (p.category || "Unknown"));
    values.push(p.total_revenue); colors.push(quadColor(p.quadrant_id));
  });
  draw("ch-tree", [{
    type: "treemap", ids, labels, parents, values, branchvalues: "total",
    marker: { colors }, textinfo: "label+percent root",
    hovertemplate: "%{label}<br>Revenue: %{value:,.0f}<extra></extra>",
  }], { margin: { l: 4, r: 4, t: 4, b: 4 } });
  Anim.pop(elOf("ch-tree"));
}

function renderCorrelation() {
  const rows = DATA.pandas_results?.product_feature_correlation_matrix;
  if (!rows?.length) return emptyMsg("ch-corr", "No correlation matrix in data.json");
  const hasLabel = "feature" in rows[0];
  const cols = Object.keys(rows[0]).filter((k) => k !== "feature");
  const names = hasLabel ? rows.map((r) => r.feature) : cols;       // old exports had no label column
  const z = rows.map((r) => cols.map((c) => r[c]));
  const traces = [{
    type: "heatmap", z, x: cols, y: names, zmin: -1, zmax: 1, colorscale: "RdBu", reversescale: true,
    text: z.map((r) => r.map((v) => num(v, 2))), texttemplate: "%{text}",
    hovertemplate: "%{y} × %{x}<br>r = %{z:.2f}<extra></extra>",
  }];
  const zero = z.map((r) => r.map(() => 0));
  animateChart("ch-corr", traces, { margin: { l: 120, b: 90 }, yaxis: { autorange: "reversed" } }, {
    duration: 1100,
    startTraces: () => [{ ...traces[0], z: zero, text: zero.map((r) => r.map(() => "")) }],
    frame: (e) => ({ idx: [0], data: { z: [z.map((r) => r.map((v) => v * e))], text: [z.map((r) => r.map((v) => num(v * e, 2)))] } }),
  });
}

function renderWeekday() {
  const rows = (sales().by_weekday ?? []).filter((r) => r.day_of_week !== null);
  if (!rows.length) return emptyMsg("ch-weekday", "No weekday data in data.json");
  const nameKey = rows[0].weekday_name !== undefined ? "weekday_name" : labelKey(rows[0]);
  const vals = rows.map((r) => r[metric]);
  const peak = Math.max(...vals);
  const traces = [{
    x: rows.map((r) => r[nameKey]), y: vals, type: "bar",
    marker: { color: rows.map((r) => (r[metric] === peak ? "#2b6a9b" : "#9cc0dd")) },
    hovertemplate: "%{x}<br>%{y:,.0f}<extra></extra>",
  }];
  animateChart("ch-weekday", traces, { yaxis: { title: METRIC_LABEL[metric], rangemode: "tozero" } },
    barAnim(traces, vals, true));
}

function renderStats() {
  const s = DATA.scipy_results ?? {};
  const items = [];
  const tag = (sig) => `<span class="tag ${sig ? "yes" : "no"}">${sig ? "significant" : "not significant"}</span>`;

  (s.correlations ?? []).forEach((c) => {
    if (c.skipped) { items.push(`<div class="stat"><b>${esc(c.variables)}</b>skipped: ${esc(c.skipped)}</div>`); return; }
    items.push(`<div class="stat"><b>${esc(c.variables)}${tag(c.pearson_p_value < 0.05)}</b>
      Pearson r = ${num(c.pearson_r)} (p ${pFmt(c.pearson_p_value)}) · Spearman ρ = ${num(c.spearman_rho)} (p ${pFmt(c.spearman_p_value)})<br>
      <span style="color:var(--muted)">${esc(c.interpretation)}</span></div>`);
  });

  const w = s.weekday_vs_weekend_daily_revenue;
  if (w) {
    if (w.skipped || w.error) items.push(`<div class="stat"><b>Weekday vs weekend revenue</b>skipped: ${esc(w.skipped || w.error)}</div>`);
    else {
      const used = w[w.primary_test_used] ?? {};
      items.push(`<div class="stat"><b>Weekday vs weekend daily revenue${tag(w.significant_at_5pct)}</b>
        Mean/day: weekday ${money(w.mean_weekday_revenue)} vs weekend ${money(w.mean_weekend_revenue)}<br>
        ${esc(w.primary_test_used.replace(/_/g, " "))}: statistic ${num(used.statistic)} · p ${pFmt(used.p_value)}
        <span style="color:var(--muted)">(${esc(w.primary_test_reason)})</span></div>`);
    }
  }
  const k = s.revenue_by_category_kruskal_wallis;
  if (k) {
    items.push(k.skipped || k.error
      ? `<div class="stat"><b>Revenue differs by category?</b>skipped: ${esc(k.skipped || k.error)}</div>`
      : `<div class="stat"><b>Revenue differs by category (Kruskal-Wallis)${tag(k.significant_at_5pct)}</b>H = ${num(k.kruskal_h)} · p ${pFmt(k.p_value)}
         <span style="color:var(--muted)">(${esc(k.caution)})</span></div>`);
  }
  const c2 = s.category_vs_size_chi_square;
  if (c2) {
    items.push(c2.skipped || c2.error
      ? `<div class="stat"><b>Category vs size</b>skipped: ${esc(c2.skipped || c2.error)}</div>`
      : `<div class="stat"><b>Category vs size (chi-square)${tag(c2.significant_at_5pct)}${c2.assumption_ok ? "" : '<span class="tag warn">low expected counts</span>'}</b>
         χ² = ${num(c2.chi2, 1)} · p ${pFmt(c2.p_value)} · Cramér's V = ${num(c2.cramers_v)}</div>`);
  }
  $("#stats").innerHTML = items.join("") || "<p>No SciPy results in data.json</p>";
}

/* ======================================================================
   3. PREDICTIVE
   ====================================================================== */
const T95 = [12.706, 4.303, 3.182, 2.776, 2.571, 2.447, 2.365, 2.306, 2.262, 2.228, 2.201, 2.179, 2.16, 2.145, 2.131,
  2.12, 2.11, 2.101, 2.093, 2.086, 2.08, 2.074, 2.069, 2.064, 2.06, 2.056, 2.052, 2.048, 2.045, 2.042];
const tcrit = (df) => (df >= 1 && df <= 30 ? T95[df - 1] : 1.96);

function addMonths(ym, k) {
  const [y, m] = ym.split("-").map(Number);
  const d = new Date(Date.UTC(y, m - 1 + k, 1));
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}`;
}

/** simple linear trend + 95% prediction interval */
function linearForecast(ys, h) {
  const n = ys.length;
  const xs = ys.map((_, i) => i);
  const xb = mean(xs), yb = mean(ys);
  const sxx = sum(xs.map((x) => (x - xb) ** 2));
  const slope = sum(xs.map((x, i) => (x - xb) * (ys[i] - yb))) / sxx;
  const intercept = yb - slope * xb;
  const sse = sum(ys.map((y, i) => (y - (intercept + slope * i)) ** 2));
  const s = Math.sqrt(sse / (n - 2));
  const t = tcrit(n - 2);
  const future = [];
  for (let j = 1; j <= h; j++) {
    const x0 = n - 1 + j;
    const yhat = intercept + slope * x0;
    const half = t * s * Math.sqrt(1 + 1 / n + (x0 - xb) ** 2 / sxx);
    future.push({ yhat, lo: yhat - half, hi: yhat + half });
  }
  return { slope, intercept, fitted: xs.map((x) => intercept + slope * x), future };
}

function renderForecast() {
  const m = (sales().monthly ?? []).filter((r) => r.order_month);
  if (m.length < 4) return emptyMsg("ch-forecast", "Need at least 4 months of data for a forecast.");
  const ys = m.map((r) => r[metric]);
  const fc = linearForecast(ys, CONFIG.forecastMonths);
  const months = m.map((r) => r.order_month);
  const last = months[months.length - 1];
  const fMonths = [last, ...fc.future.map((_, i) => addMonths(last, i + 1))];
  const lastVal = ys[ys.length - 1];
  const fHi = [lastVal, ...fc.future.map((f) => f.hi)];
  const fLo = [lastVal, ...fc.future.map((f) => f.lo)];
  const fY = [lastVal, ...fc.future.map((f) => f.yhat)];
  const all = months.concat(fMonths.slice(1));

  const traces = [
    { x: months, y: ys, name: "Actual", type: "scatter", mode: "lines+markers", line: { color: "#a8741a", width: 3 } },
    { x: months, y: fc.fitted, name: "Trend line", type: "scatter", mode: "lines", line: { color: "#888", dash: "dot" }, hoverinfo: "skip" },
    { x: fMonths, y: fHi, showlegend: false, type: "scatter", mode: "lines", line: { width: 0 }, hoverinfo: "skip" },
    { x: fMonths, y: fLo, name: "95% range", type: "scatter", mode: "lines", line: { width: 0 },
      fill: "tonexty", fillcolor: "rgba(168,116,26,.22)", hoverinfo: "skip" },
    { x: fMonths, y: fY, name: "Forecast", type: "scatter", mode: "lines+markers",
      line: { color: "#c0392b", dash: "dash", width: 3 }, hovertemplate: "%{x}<br>Forecast: %{y:,.0f}<extra></extra>" },
  ];
  const lay = {
    yaxis: { title: METRIC_LABEL[metric], rangemode: "tozero" },
    xaxis: { type: "category", categoryarray: all },
    legend: { orientation: "h", y: -0.2 },
  };
  const idx = [0, 1, 2, 3, 4];
  const split = 0.55;                                  // 0..55%: actual line draws, 55..100%: forecast cone opens
  animateChart("ch-forecast", traces, lay, {
    duration: 3000, ease: "linear",
    startLayout: { xaxis: { range: [-0.5, all.length - 0.5] }, yaxis: { range: [0, Math.max(...ys, ...fHi) * 1.08] } },
    startTraces: () => [{ ...traces[0], x: [months[0]], y: [ys[0]] },
      { ...traces[1], x: [], y: [] }, { ...traces[2], x: [], y: [] }, { ...traces[3], x: [], y: [] }, { ...traces[4], x: [], y: [] }],
    frame: (e, p) => {
      if (p < split) {
        const k = Math.max(1, Math.ceil((p / split) * months.length));
        return { idx, data: { x: [months.slice(0, k), [], [], [], []], y: [ys.slice(0, k), [], [], [], []] } };
      }
      const q = Anim.EASE.outCubic((p - split) / (1 - split));
      const grow = (arr) => arr.map((v) => lastVal + (v - lastVal) * q);
      return { idx, data: { x: [months, months, fMonths, fMonths, fMonths], y: [ys, fc.fitted, grow(fHi), grow(fLo), grow(fY)] } };
    },
  });
  $("#cap-forecast").textContent =
    `Linear trend on ${m.length} months, projected ${CONFIG.forecastMonths} months ahead (slope ${compact(fc.slope)} per month). ` +
    "Simple method: no seasonality; with few months the range is wide, and a partial last month can bias it.";
}

function renderModelCard() {
  const m = DATA.statsmodels_results?.model_1_revenue_on_quantity;
  const el = $("#model-card");
  if (!m) { el.innerHTML = `<p class="note">${esc(DATA.statsmodels_results?.skipped || DATA.statsmodels_results?.error || "No statsmodels results")}</p>`; return; }
  const slope = m.coefficients.total_quantity;
  el.innerHTML = `
    <div class="m"><span>R²</span><strong>${num(m.r_squared, 3)}</strong></div>
    <div class="m"><span>Slope (per unit)</span><strong>${num(slope, 2)}</strong></div>
    <div class="m"><span>p-value</span><strong>${pFmt(m.p_values.total_quantity)}</strong></div>
    <div class="m"><span>Pizzas (n)</span><strong>${m.n_obs}</strong></div>
    <div class="note">${esc(m.interpretation)}</div>`;
}

function renderPredVsActual() {
  const m = DATA.statsmodels_results?.model_1_revenue_on_quantity;
  const P = products();
  if (!m || !P.length) return emptyMsg("ch-pred", "No regression results in data.json");
  const b0 = m.coefficients.const, b1 = m.coefficients.total_quantity;
  const rows = P.map((p) => ({ p, pred: b0 + b1 * p.total_quantity, resid: p.total_revenue - (b0 + b1 * p.total_quantity) }));
  const big = new Set([...rows].sort((a, b) => Math.abs(b.resid) - Math.abs(a.resid)).slice(0, 4).map((r) => prodKey(r.p)));
  const all = rows.flatMap((r) => [r.pred, r.p.total_revenue]);
  const lo = Math.min(...all), hi = Math.max(...all);
  const rng = padRange(lo, hi, 0.06);
  const traces = [
    { x: [lo, hi], y: [lo, hi], type: "scatter", mode: "lines", line: { color: "#888", dash: "dot" }, hoverinfo: "skip", showlegend: false },
    {
      x: rows.map((r) => r.pred), y: rows.map((r) => r.p.total_revenue), type: "scatter", mode: "markers+text",
      marker: { size: 10, color: rows.map((r) => quadColor(r.p.quadrant_id)), line: { color: "#fff", width: 1 } },
      text: rows.map((r) => (big.has(prodKey(r.p)) ? prodKey(r.p) : "")), textposition: "top center", textfont: { size: 9 },
      customdata: rows.map((r) => [prodKey(r.p), r.resid]), showlegend: false,
      hovertemplate: "<b>%{customdata[0]}</b><br>Predicted: %{x:,.0f}<br>Actual: %{y:,.0f}<br>Residual: %{customdata[1]:,.0f}<extra></extra>",
    },
  ];
  const n = rows.length;
  animateChart("ch-pred", traces, {
    xaxis: { title: "Predicted revenue (from quantity)", range: rng }, yaxis: { title: "Actual revenue", range: rng }, margin: { t: 14 },
  }, {
    duration: 1700,
    // start: every pizza sits exactly on the "perfect prediction" line, then springs to its real revenue
    startTraces: () => [traces[0], { ...traces[1], y: rows.map((r) => r.pred), text: rows.map(() => "") }],
    frame: (e, p) => ({ idx: [1], data: { y: [rows.map((r, i) => r.pred + r.resid * Anim.stagger(p, i, n, 0.4, Anim.EASE.outBack))] } }),
  });
}

function renderClusters() {
  const sk = DATA.sklearn_results;
  const P = products();
  if (!sk?.cluster_assignments) { emptyMsg("ch-cluster", sk?.skipped || sk?.error || "No clustering results in data.json"); return; }
  const byName = {};
  sk.cluster_assignments.forEach((a) => { const k = labelKey(a); byName[a[k]] = a.cluster_id; });
  const ids = [...new Set(Object.values(byName))].sort((a, b) => a - b);
  const traces = ids.map((cid) => {
    const sub = P.filter((p) => byName[prodKey(p)] === cid);
    return {
      name: `Cluster ${cid} (${sub.length})`, type: "scatter", mode: "markers",
      x: sub.map((p) => p.total_quantity), y: sub.map((p) => p.total_revenue),
      marker: { size: 11, color: CLUSTER_COLORS[(cid - 1) % CLUSTER_COLORS.length], line: { color: "#fff", width: 1 } },
      customdata: sub.map(prodKey),
      hovertemplate: "<b>%{customdata}</b><br>Qty: %{x:,.0f}<br>Revenue: %{y:,.0f}<extra></extra>",
    };
  });
  const cx = mean(P.map((p) => p.total_quantity)), cy = mean(P.map((p) => p.total_revenue));
  const xr = padRange(Math.min(...P.map((p) => p.total_quantity)), Math.max(...P.map((p) => p.total_quantity)), 0.08);
  const yr = padRange(Math.min(...P.map((p) => p.total_revenue)), Math.max(...P.map((p) => p.total_revenue)), 0.1);
  const cidx = traces.map((_, i) => i);
  animateChart("ch-cluster", traces, {
    xaxis: { title: "Total quantity", range: xr }, yaxis: { title: "Total revenue", range: yr }, margin: { t: 14 },
  }, {
    duration: 1700,
    // start: all pizzas in one pile at the centre, then they spread out and the clusters appear
    startTraces: () => traces.map((t) => ({ ...t, x: t.x.map(() => cx), y: t.y.map(() => cy) })),
    frame: (e, p) => ({
      idx: cidx,
      data: {
        x: traces.map((t) => t.x.map((fx, i) => Anim.lerp(cx, fx, Anim.stagger(p, i, t.x.length, 0.45)))),
        y: traces.map((t) => t.y.map((fy, i) => Anim.lerp(cy, fy, Anim.stagger(p, i, t.y.length, 0.45)))),
      },
    }),
  });

  const rows = (sk.cluster_profiles ?? []).map((c) =>
    `<tr><td>Cluster ${c.cluster_id}</td><td>${c.products}</td><td>${compact(c.mean_quantity)}</td><td>${compact(c.mean_revenue)}</td><td>${num(c.mean_price, 2)}</td></tr>`).join("");
  $("#cluster-table").innerHTML = `<table><thead><tr><th>Group</th><th>Pizzas</th><th>Avg qty</th><th>Avg revenue</th><th>Avg price</th></tr></thead><tbody>${rows}</tbody></table>
    <p class="cap">k = ${sk.chosen_k} (best silhouette ${num(sk.metrics?.silhouette_score, 2)}). Agreement with quadrants (adjusted Rand): ${num(sk.adjusted_rand_index_vs_quadrants, 2)}. Clusters use price too and pick their own group sizes; quadrants are a fixed median split.</p>`;
}

/* ======================================================================
   4. PRESCRIPTIVE
   ====================================================================== */
function renderDonut() {
  const q = DATA.quadrant_analysis?.quadrants;
  if (!q) return emptyMsg("ch-donut", "No quadrant data in data.json");
  const list = Object.values(q).sort((a, b) => a.quadrant_id - b.quadrant_id);
  const traces = [{
    type: "pie", hole: 0.55, sort: false, rotation: 0,
    labels: list.map((x) => `Q${x.quadrant_id} ${QUAD[x.quadrant_id].name}`),
    values: list.map((x) => x.total_revenue),
    marker: { colors: list.map((x) => quadColor(x.quadrant_id)) },
    customdata: list.map((x) => x.product_count),
    textinfo: "percent", hovertemplate: "%{label}<br>Revenue: %{value:,.0f}<br>%{customdata} pizzas<extra></extra>",
  }];
  animateChart("ch-donut", traces, { margin: { l: 10, r: 10, t: 10, b: 10 }, legend: { orientation: "h", y: -0.1 } }, {
    duration: 1500, ease: "outCubic",
    startTraces: () => [{ ...traces[0], rotation: 270 }],
    frame: (e) => ({ idx: [0], data: { rotation: [270 * (1 - e)] } }),
  });
}

function renderActions() {
  const P = products();
  const q = DATA.quadrant_analysis?.quadrants ?? {};
  const byQ = (id) => P.filter((p) => p.quadrant_id === id);
  const picks = {
    1: [...byQ(1)].sort((a, b) => b.total_revenue - a.total_revenue).slice(0, 5),
    2: [...byQ(2)].sort((a, b) => b.total_quantity - a.total_quantity).slice(0, 5),
    3: [...byQ(3)].sort((a, b) => b.total_revenue - a.total_revenue).slice(0, 5),
    4: [...byQ(4)].sort((a, b) => a.total_revenue - b.total_revenue).slice(0, 5),
  };
  const heading = {
    1: "Keep in stock, feature in promos",
    2: "Candidates for a price test or bundle (top by quantity)",
    3: "Promote to grow volume (top by revenue)",
    4: "Review menu position / pricing (lowest revenue first)",
  };
  const stat = Object.values(q).reduce((o, x) => ({ ...o, [x.quadrant_id]: x }), {});
  $("#actions").innerHTML = [1, 2, 3, 4].map((id) => {
    const s = stat[id] ?? {};
    const li = picks[id].map((p) => `<li>${esc(prodKey(p))} <small>· qty ${compact(p.total_quantity)} · rev ${money(p.total_revenue)}</small></li>`).join("");
    return `<div class="act" style="border-left-color:${QUAD[id].color}">
      <h3>Q${id} · ${esc(QUAD[id].action)}</h3>
      <div class="sub">${esc(QUAD[id].name)} · ${s.product_count ?? 0} pizzas (${num(s.product_pct, 0)}%) · ${num(s.revenue_share_pct, 1)}% of revenue</div>
      <p class="insight">${esc(s.insight ?? "")}</p>
      <div class="sub">${esc(heading[id])}</div>
      <ol>${li || "<li>none</li>"}</ol></div>`;
  }).join("");
}

function renderWhatIf() {
  const q2 = products().filter((p) => p.quadrant_id === 2);
  const el = $("#whatif");
  if (!q2.length) { el.innerHTML = "<p class='cap'>No pizzas in Q2 (high quantity, low revenue) to test.</p>"; return; }
  el.innerHTML = `
    <label>Price change for Q2 pizzas: <b id="wi-p-val">+5%</b></label>
    <input type="range" id="wi-p" min="-20" max="30" value="5" step="1">
    <label>Assumed price elasticity of demand: <b id="wi-e-val">-0.8</b></label>
    <input type="range" id="wi-e" min="-30" max="0" value="-8" step="1">
    <div class="result">
      <div><span>Q2 revenue now</span><strong id="wi-base"></strong></div>
      <div><span>Q2 revenue after</span><strong id="wi-new"></strong></div>
      <div><span>Change</span><strong id="wi-delta"></strong></div>
    </div>
    <p class="warn">Elasticity is an <b>assumption</b> (−1 means a 1% price rise loses 1% of units); it is not estimated from this dataset.
    Revenue only, not profit. Treat it as a scenario, then test in real life.</p>`;
  const calc = () => {
    const pc = +$("#wi-p").value / 100, e = +$("#wi-e").value / 10;
    $("#wi-p-val").textContent = (pc >= 0 ? "+" : "") + Math.round(pc * 100) + "%";
    $("#wi-e-val").textContent = e.toFixed(1);
    const base = sum(q2.map((p) => p.total_revenue));
    const factor = Math.max(0, 1 + e * pc);                         // units kept
    const next = sum(q2.map((p) => p.total_revenue * (1 + pc) * factor));
    const delta = next - base, total = sum(products().map((p) => p.total_revenue));
    Anim.number($("#wi-base"), base, money);
    Anim.number($("#wi-new"), next, money);
    const d = $("#wi-delta");
    Anim.number(d, delta, (v) => `${v >= 0 ? "+" : "−"}${money(Math.abs(v))} (${num(100 * v / total, 2)}% of total)`);
    d.className = delta >= 0 ? "pos" : "neg";
  };
  $("#wi-p").addEventListener("input", calc);
  $("#wi-e").addEventListener("input", calc);
  calc();
}

/* ======================================================================
   boot / events
   ====================================================================== */
function renderMetricCharts() {
  safe("ch-monthly", renderMonthly);
  safe("ch-category", renderCategory);
  safe("ch-top", renderTop);
  safe("ch-hour", renderHour);
  safe("ch-weekday", renderWeekday);
  safe("ch-forecast", renderForecast);
}
function renderAll() {
  renderHeader();
  safe("kpis", renderKPIs);
  renderMetricCharts();
  safe("ch-quadrant", renderQuadrantScatter);
  safe("ch-tree", renderTreemap);
  safe("ch-corr", renderCorrelation);
  safe("stats", renderStats);
  safe("model-card", renderModelCard);
  safe("ch-pred", renderPredVsActual);
  safe("ch-cluster", renderClusters);
  safe("ch-donut", renderDonut);
  safe("actions", renderActions);
  safe("whatif", renderWhatIf);
}

function showData(json) {
  const need = ["overall_statistics", "sales_analysis", "quadrant_analysis"];
  const missing = need.filter((k) => !json[k]);
  if (missing.length) throw new Error("data.json is missing: " + missing.join(", "));
  DATA = json;
  $("#notice").hidden = true;
  $("#app").hidden = false;
  renderAll();
  Anim.revealPanels(true);
}

function showNotice(html) {
  const n = $("#notice");
  n.innerHTML = html;
  n.hidden = false;
}

async function loadFromServer() {
  try {
    const res = await fetch(CONFIG.dataUrl, { cache: "no-store" });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    showData(await res.json());
  } catch (err) {
    $("#meta").textContent = "data.json not loaded";
    showNotice(`<b>Could not load <code>${esc(CONFIG.dataUrl)}</code></b> (${esc(err.message)}).<br>
      Browsers block <code>fetch()</code> on files opened by double-click. Either run
      <code>python -m http.server 8000</code> in this folder and open <code>http://localhost:8000</code>,
      or press <b>Load data.json</b> (top right) and pick the file.`);
  }
}

document.addEventListener("DOMContentLoaded", () => {
  // safety net: files from different versions mixed (old index.html + new app.js)
  if (typeof Anim === "undefined" || !$("#animToggle")) {
    $("#meta").textContent = "Files mismatch: update index.html";
    showNotice(`<b>anim.js load nahi hua ya index.html purani hai.</b><br>
      Naya <code>index.html</code> use karo: usme <code>&lt;script src="anim.js"&gt;&lt;/script&gt;</code> line
      <code>app.js</code> se pehle honi chahiye, aur header me ✨ Animation / ↻ Replay buttons hone chahiye.
      File replace karke browser me <b>Ctrl+F5</b> dabao.`);
    return;
  }
  $("#metricToggle").addEventListener("click", (ev) => {
    const b = ev.target.closest("button[data-m]");
    if (!b) return;
    metric = b.dataset.m;
    document.querySelectorAll("#metricToggle button").forEach((x) => x.classList.toggle("on", x === b));
    if (DATA) renderMetricCharts();
  });

  $("#file").addEventListener("change", async (ev) => {
    const f = ev.target.files[0];
    if (!f) return;
    try {
      showData(JSON.parse(await f.text()));
    } catch (err) {
      showNotice(`<b>Could not read that file:</b> ${esc(err.message)}`);
    }
  });

  const animBtn = $("#animToggle");
  animBtn.addEventListener("click", () => {
    const next = !(animBtn.dataset.on === "1");
    animBtn.dataset.on = next ? "1" : "0";
    animBtn.textContent = `✨ Animation: ${next ? "On" : "Off"}`;
    Anim.setEnabled(next);
  });
  $("#replay").addEventListener("click", () => { if (DATA) Anim.replayAll(); });

  if (window.matchMedia) {
    // colour scheme changed: redraw with the new colours, but do not replay the animations
    window.matchMedia("(prefers-color-scheme: dark)").addEventListener("change", () => DATA && Anim.quiet(renderAll));
  }
  loadFromServer();
});