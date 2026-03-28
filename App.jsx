import { useState, useEffect, useRef } from "react";

/*
 * AUCTION CALC PRO — works locally with direct NHTSA API
 * VIN decode → Market analysis → Cost math → Bid ceiling
 * Deal Queue + Auction Detail Page + Portfolio
 */

// ─── NHTSA VIN Decoder (direct call — works locally, no key needed) ───
async function decodeVIN(vin) {
  const r = await fetch(
    `https://vpic.nhtsa.dot.gov/api/vehicles/decodevinvalues/${vin}?format=json`
  );
  if (!r.ok) throw new Error(`NHTSA returned ${r.status}`);
  const d = await r.json();
  const v = d.Results?.[0];
  if (!v || !v.Make || v.Make.trim() === "")
    throw new Error("Could not identify vehicle — verify VIN");
  return {
    year: v.ModelYear || "",
    make: v.Make || "",
    model: v.Model || "",
    trim: v.Trim || v.Series || v.Series2 || "Base",
    engine:
      [
        v.DisplacementL ? `${parseFloat(v.DisplacementL).toFixed(1)}L` : "",
        v.EngineCylinders ? `${v.EngineCylinders}-cyl` : "",
        v.FuelTypePrimary || "",
      ]
        .filter(Boolean)
        .join(" ") || "N/A",
    driveType: v.DriveType || "N/A",
    transmission: v.TransmissionStyle || "Automatic",
    fuelType: v.FuelTypePrimary || "Gasoline",
    bodyClass: v.BodyClass || "N/A",
    doors: v.Doors || "4",
    plantCountry: v.PlantCountry || "N/A",
  };
}

// ─── Market analysis (Claude API — add your key in .env as VITE_ANTHROPIC_KEY) ───
async function fetchMarketData(vehicle, mileage, titleStatus) {
  const name = `${vehicle.year} ${vehicle.make} ${vehicle.model} ${vehicle.trim}`;
  const apiKey = import.meta.env.VITE_ANTHROPIC_KEY || "";

  // If no API key, generate realistic estimates from vehicle data
  if (!apiKey) {
    return generateLocalEstimate(vehicle, mileage, titleStatus);
  }

  const res = await fetch("https://api.anthropic.com/v1/messages", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "x-api-key": apiKey,
      "anthropic-version": "2023-06-01",
      "anthropic-dangerous-direct-browser-access": "true",
    },
    body: JSON.stringify({
      model: "claude-sonnet-4-20250514",
      max_tokens: 1000,
      tools: [{ type: "web_search_20250305", name: "web_search" }],
      messages: [
        {
          role: "user",
          content: `You are a used vehicle market analyst. Research current market value of: ${name}, Engine: ${vehicle.engine}, Drivetrain: ${vehicle.driveType}, Mileage: ${mileage.toLocaleString()} mi, Title: ${titleStatus}. Search for pricing. Respond ONLY with JSON (no markdown): {"retailMedian":<number>,"wholesaleEstimate":<number 68-78% of retail>,"marketRange":{"low":<number>,"high":<number>},"avgDaysToSell":<number>,"salesVolume":"<High|Medium|Low>","mileageAdjPct":<number>,"marketTrend":"<Rising|Stable|Declining>","demandLevel":"<High|Medium|Low>","confidence":"<High|Medium|Low>","insight":"<1-2 sentences>","sources":["<source 1>","<source 2>"],"comparables":[{"channel":"Private Party","low":<number>,"high":<number>},{"channel":"Dealer Retail","low":<number>,"high":<number>},{"channel":"Wholesale/Auction","low":<number>,"high":<number>}]}`,
        },
      ],
    }),
  });
  if (!res.ok) throw new Error(`API returned ${res.status}`);
  const data = await res.json();
  const text = (data.content || [])
    .filter((b) => b.type === "text")
    .map((b) => b.text)
    .join("");
  return JSON.parse(text.replace(/```json|```/g, "").trim());
}

// ─── Local estimate fallback (no API key needed) ───
function generateLocalEstimate(vehicle, mileage, titleStatus) {
  // Base pricing by vehicle class
  const year = parseInt(vehicle.year) || 2020;
  const age = new Date().getFullYear() - year;
  const isLuxury = /BMW|Mercedes|Audi|Lexus|Porsche|Tesla|Cadillac|Lincoln|Infiniti|Acura|Genesis|Volvo/i.test(vehicle.make);
  const isTruck = /Truck|Pickup|F-150|F-250|Silverado|Sierra|Ram|Tundra|Tacoma|Ranger|Colorado|Frontier|Gladiator/i.test(`${vehicle.model} ${vehicle.bodyClass}`);
  const isSUV = /SUV|Utility|Explorer|Tahoe|Suburban|4Runner|Highlander|Pilot|Pathfinder|Grand Cherokee/i.test(`${vehicle.model} ${vehicle.bodyClass}`);
  const isSports = /Corvette|Mustang|Camaro|Challenger|Charger|Supra|WRX|GTI|Type R|GT/i.test(vehicle.model);

  let basePrice = 28000;
  if (isLuxury) basePrice = 45000;
  if (isTruck) basePrice = 38000;
  if (isSUV) basePrice = 35000;
  if (isSports) basePrice = 40000;

  // Age depreciation
  const depRate = age <= 1 ? 0.15 : age <= 3 ? 0.12 : age <= 5 ? 0.10 : age <= 8 ? 0.08 : 0.06;
  const ageFactor = Math.pow(1 - depRate, age);
  let retail = Math.round(basePrice * ageFactor);

  // Mileage adjustment
  const avgMilesPerYear = 12000;
  const expectedMiles = age * avgMilesPerYear;
  const mileageDiff = mileage - expectedMiles;
  const mileageAdjPct = Math.round((-mileageDiff / expectedMiles) * 15 * 10) / 10;
  retail = Math.round(retail * (1 + mileageAdjPct / 100));

  // Floor
  if (retail < 3000) retail = 3000;

  const wholesale = Math.round(retail * 0.74);
  const low = Math.round(retail * 0.78);
  const high = Math.round(retail * 1.22);

  return {
    retailMedian: retail,
    wholesaleEstimate: wholesale,
    marketRange: { low, high },
    avgDaysToSell: isTruck ? 28 : isSUV ? 35 : isLuxury ? 52 : 42,
    salesVolume: isTruck || isSUV ? "High" : isLuxury ? "Medium" : "Medium",
    mileageAdjPct: Math.round(mileageAdjPct * 10) / 10,
    marketTrend: isTruck ? "Stable" : year >= 2022 ? "Stable" : "Declining",
    demandLevel: isTruck ? "High" : isSUV ? "High" : "Medium",
    confidence: "Medium",
    insight: `Estimated from vehicle class, age, and mileage. ${isLuxury ? "Luxury vehicles depreciate faster but hold demand in clean condition." : isTruck ? "Trucks maintain strong resale value, especially 4WD models." : "Add an Anthropic API key in .env for live web-sourced pricing."}`,
    sources: ["Local algorithm estimate", "Add VITE_ANTHROPIC_KEY for live data"],
    comparables: [
      { channel: "Private Party", low: Math.round(retail * 0.9), high: Math.round(retail * 1.1) },
      { channel: "Dealer Retail", low: retail, high: Math.round(retail * 1.2) },
      { channel: "Wholesale/Auction", low: Math.round(wholesale * 0.9), high: Math.round(wholesale * 1.1) },
    ],
  };
}

// ─── Helpers ───
const fmt = (n) => "$" + (n || 0).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const fmtS = (n) => "$" + Math.round(n || 0).toLocaleString();
const SAMPLES = [
  { vin: "1FTEW1EP6PFD32290", label: "2023 F-150" },
  { vin: "5UXCR6C09R9M48122", label: "2024 BMW X5" },
  { vin: "1G1YY22G465107865", label: "2006 Corvette" },
  { vin: "3N1AB8CV7MY300001", label: "2021 Sentra" },
];

// ─── Storage (localStorage for local app) ───
function load(key) {
  try { return JSON.parse(localStorage.getItem(key) || "[]"); } catch { return []; }
}
function save(key, val) {
  try { localStorage.setItem(key, JSON.stringify(val)); } catch {}
}

// ─── AnimNum ───
function AnimNum({ value, prefix = "$" }) {
  const [d, setD] = useState(0); const ref = useRef();
  useEffect(() => { const s = d, diff = value - s, t0 = performance.now(); const step = t => { const p = Math.min((t - t0) / 700, 1); setD(s + diff * (1 - Math.pow(1 - p, 3))); if (p < 1) ref.current = requestAnimationFrame(step); }; ref.current = requestAnimationFrame(step); return () => cancelAnimationFrame(ref.current); }, [value]);
  return <span>{prefix}{Math.round(d).toLocaleString()}</span>;
}

// ─── Glow Divider ───
function GlowDivider() {
  const canvasRef = useRef(null); const particles = useRef([]); const animRef = useRef();
  useEffect(() => {
    const canvas = canvasRef.current; if (!canvas) return;
    const ctx = canvas.getContext("2d"); const W = canvas.offsetWidth; const H = 60;
    canvas.width = W * 2; canvas.height = H * 2; ctx.scale(2, 2);
    particles.current = Array.from({ length: 80 }, () => ({ x: Math.random() * W, y: 10 + Math.random() * 40, r: 0.5 + Math.random() * 2, vx: -0.3 + Math.random() * 0.6, vy: -0.1 + Math.random() * 0.2, alpha: 0.2 + Math.random() * 0.8, pulse: Math.random() * Math.PI * 2, pulseSpeed: 0.02 + Math.random() * 0.03 }));
    function draw() {
      ctx.clearRect(0, 0, W, H);
      const grad = ctx.createLinearGradient(0, 30, W, 30);
      grad.addColorStop(0, "rgba(0,0,0,0)"); grad.addColorStop(0.15, "rgba(0,210,180,0.15)"); grad.addColorStop(0.3, "rgba(0,232,180,0.4)"); grad.addColorStop(0.5, "rgba(0,255,200,0.6)"); grad.addColorStop(0.7, "rgba(0,232,180,0.4)"); grad.addColorStop(0.85, "rgba(0,210,180,0.15)"); grad.addColorStop(1, "rgba(0,0,0,0)");
      ctx.beginPath(); ctx.moveTo(0, 30); ctx.lineTo(W, 30); ctx.strokeStyle = grad; ctx.lineWidth = 2; ctx.stroke();
      const glow = ctx.createLinearGradient(0, 20, W, 20);
      glow.addColorStop(0, "rgba(0,0,0,0)"); glow.addColorStop(0.3, "rgba(0,220,180,0.06)"); glow.addColorStop(0.5, "rgba(0,240,200,0.12)"); glow.addColorStop(0.7, "rgba(0,220,180,0.06)"); glow.addColorStop(1, "rgba(0,0,0,0)");
      ctx.fillStyle = glow; ctx.fillRect(0, 18, W, 24);
      particles.current.forEach(p => {
        p.x += p.vx; p.y += p.vy; p.pulse += p.pulseSpeed; const a = p.alpha * (0.4 + 0.6 * Math.sin(p.pulse));
        if (p.x < -10) p.x = W + 10; if (p.x > W + 10) p.x = -10; if (p.y < 5 || p.y > 55) p.vy *= -1;
        const rG = ctx.createRadialGradient(p.x, p.y, 0, p.x, p.y, p.r * 4);
        rG.addColorStop(0, `rgba(0,232,200,${a})`); rG.addColorStop(0.5, `rgba(0,200,180,${a * 0.3})`); rG.addColorStop(1, "rgba(0,180,160,0)");
        ctx.beginPath(); ctx.arc(p.x, p.y, p.r * 4, 0, Math.PI * 2); ctx.fillStyle = rG; ctx.fill();
        ctx.beginPath(); ctx.arc(p.x, p.y, p.r * 0.6, 0, Math.PI * 2); ctx.fillStyle = `rgba(180,255,240,${a * 0.9})`; ctx.fill();
      });
      animRef.current = requestAnimationFrame(draw);
    }
    draw(); return () => cancelAnimationFrame(animRef.current);
  }, []);
  return <canvas ref={canvasRef} style={{ width: "100%", height: 60, display: "block", margin: "4px 0", pointerEvents: "none" }} />;
}

// ─── Section ───
function Section({ icon, title, children, defaultOpen = true, rightContent }) {
  const [open, setOpen] = useState(defaultOpen);
  return (
    <div style={{ ...ST.card, paddingBottom: open ? 20 : 18 }}>
      <button onClick={() => setOpen(!open)} style={{ display: "flex", alignItems: "center", justifyContent: "space-between", width: "100%", background: "none", border: "none", cursor: "pointer", padding: 0, marginBottom: open ? 16 : 0 }}>
        <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
          <span style={{ fontSize: 16 }}>{icon}</span>
          <span style={{ fontFamily: TH.mono, fontSize: 13, color: "#e8edf5", fontWeight: 700 }}>{title}</span>
          {rightContent && !open && rightContent}
        </div>
        <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
          {rightContent && open && rightContent}
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="#556680" strokeWidth="2.5" style={{ transform: open ? "rotate(180deg)" : "rotate(0deg)", transition: "transform 0.2s" }}><polyline points="6 9 12 15 18 9" /></svg>
        </div>
      </button>
      {open && children}
    </div>
  );
}

function InfoBadge({ text }) {
  return <div style={{ display: "flex", alignItems: "center", gap: 4, marginTop: 4 }}><span style={{ width: 14, height: 14, borderRadius: 3, background: "rgba(64,144,255,0.08)", display: "inline-flex", alignItems: "center", justifyContent: "center", fontSize: 8, color: "#4090ff", fontWeight: 700, flexShrink: 0 }}>i</span><span style={{ fontSize: 10, color: TH.tm }}>{text}</span></div>;
}

function DetailRow({ label, value, color = TH.tx, mono = true, link = false }) {
  return (
    <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", padding: "11px 14px", background: TH.sf, borderRadius: 8, marginBottom: 5 }}>
      <span style={{ fontSize: 12, color: TH.ts }}>{label}</span>
      {link && value ? (
        <a href={value} target="_blank" rel="noopener noreferrer" style={{ fontFamily: mono ? TH.mono : TH.sans, fontSize: 13, color: TH.bl, fontWeight: 600, textDecoration: "none", maxWidth: 220, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap", display: "block" }}>{value}</a>
      ) : (
        <span style={{ fontFamily: mono ? TH.mono : TH.sans, fontSize: 13, color, fontWeight: 600 }}>{value || "—"}</span>
      )}
    </div>
  );
}

// ─── Theme ───
const TH = {
  mono: "'IBM Plex Mono', 'JetBrains Mono', monospace", sans: "'DM Sans', system-ui, sans-serif",
  bg: "#060a13", sf: "#0c1220", cd: "#0f1628", br: "#182040",
  ac: "#00e878", acd: "#00b85e", acb: "rgba(0,232,120,0.06)",
  wn: "#ffb020", dg: "#ff4060", dgb: "rgba(255,64,96,0.08)",
  bl: "#4090ff", blb: "rgba(64,144,255,0.08)",
  tx: "#e8edf5", ts: "#8899b4", tm: "#556680",
};
const ST = {
  card: { background: TH.cd, border: `1px solid ${TH.br}`, borderRadius: 16, padding: "18px 22px", marginBottom: 0 },
  input: { background: TH.sf, border: `1px solid ${TH.br}`, borderRadius: 10, padding: "12px 16px", color: TH.tx, fontFamily: TH.mono, fontSize: 14, width: "100%", outline: "none", boxSizing: "border-box" },
  select: { background: TH.sf, border: `1px solid ${TH.br}`, borderRadius: 10, padding: "12px 16px", color: TH.tx, fontFamily: TH.mono, fontSize: 14, width: "100%", outline: "none", boxSizing: "border-box", appearance: "none", backgroundImage: `url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='12' height='12' viewBox='0 0 24 24' fill='none' stroke='%23556680' stroke-width='2.5'%3E%3Cpolyline points='6 9 12 15 18 9'/%3E%3C/svg%3E")`, backgroundRepeat: "no-repeat", backgroundPosition: "right 14px center", paddingRight: 36 },
  label: { fontSize: 10, fontFamily: TH.mono, color: TH.tm, textTransform: "uppercase", letterSpacing: "1.8px", marginBottom: 8, display: "block", fontWeight: 600 },
  btnP: { background: `linear-gradient(135deg, ${TH.ac}, ${TH.acd})`, color: "#060a13", border: "none", borderRadius: 10, padding: "13px 28px", fontFamily: TH.mono, fontSize: 13, fontWeight: 700, cursor: "pointer" },
  btnS: { background: "transparent", color: TH.ts, border: `1px solid ${TH.br}`, borderRadius: 10, padding: "11px 20px", fontFamily: TH.mono, fontSize: 12, cursor: "pointer" },
};
const sBox = (label, value, color = TH.tx) => (
  <div style={{ background: TH.sf, borderRadius: 10, padding: "12px 14px", textAlign: "center" }}>
    <div style={{ fontSize: 9, color: TH.tm, fontFamily: TH.mono, letterSpacing: "1.2px", textTransform: "uppercase", fontWeight: 600 }}>{label}</div>
    <div style={{ fontSize: 15, color, fontFamily: TH.mono, marginTop: 5, fontWeight: 700 }}>{value}</div>
  </div>
);

// ════════════════════════════════
//  MAIN APP
// ════════════════════════════════
export default function App() {
  const [view, setView] = useState("calc");
  const [phase, setPhase] = useState("vin");
  const [vin, setVin] = useState("");
  const [vehicle, setVehicle] = useState(null);
  const [vinErr, setVinErr] = useState("");
  const [mileage, setMileage] = useState("");
  const [auctionHouse, setAuctionHouse] = useState("Copart");
  const [titleStatus, setTitleStatus] = useState("Clean Title");
  const [dateStatus, setDateStatus] = useState("Future (Unknown)");
  const [listingUrl, setListingUrl] = useState("");
  const [costs, setCosts] = useState({ repair: 2000, parts: 1500, fees: 1500, transport: 450, license: 0, floorplan: 0, other: 0 });
  const [market, setMarket] = useState(null);
  const [err, setErr] = useState("");
  const [deals, setDeals] = useState([]);
  const [portfolio, setPortfolio] = useState([]);
  const [selectedDeal, setSelectedDeal] = useState(null);
  const [dealNotes, setDealNotes] = useState("");

  useEffect(() => { setDeals(load("ac-deals")); setPortfolio(load("ac-port")); }, []);

  const totalCosts = Object.values(costs).reduce((a, b) => a + Number(b || 0), 0);
  const mi = Number(mileage) || 0;

  function adjVals(m) {
    const mk = m || market; if (!mk) return { r: 0, w: 0 };
    let r = mk.retailMedian || 0, w = mk.wholesaleEstimate || 0;
    const a = 1 + (mk.mileageAdjPct || 0) / 100; r *= a; w *= a;
    const ts = (m ? selectedDeal?.titleStatus : titleStatus)?.toLowerCase() || "";
    if (ts.includes("salvage")) { r *= 0.55; w *= 0.55; } else if (ts.includes("rebuilt")) { r *= 0.72; w *= 0.72; } else if (ts.includes("flood")) { r *= 0.5; w *= 0.5; }
    return { r: Math.round(r * 100) / 100, w: Math.round(w * 100) / 100 };
  }

  function makeCeilings(tc, mk) {
    const { r, w } = adjVals(mk); const t = tc ?? totalCosts;
    const re = [20, 30, 40, 50].map(roi => ({ label: `${roi}% ROI`, bid: Math.round((r - t) / (1 + roi / 100) * 100) / 100, profit: Math.round((r - t - (r - t) / (1 + roi / 100)) * 100) / 100 }));
    const we = [1500, 2000, 2500, 3000].map(p => ({ label: `${fmtS(p)} Profit`, bid: Math.round((w - t - p) * 100) / 100, profit: p }));
    return { re, we };
  }

  async function doDecode() {
    setVinErr(""); const c = vin.replace(/[^A-HJ-NPR-Z0-9]/gi, "").toUpperCase();
    if (c.length !== 17) { setVinErr("VIN must be exactly 17 characters"); return; }
    setVin(c); setPhase("loading");
    try { setVehicle(await decodeVIN(c)); setPhase("details"); }
    catch (e) { setVinErr(e.message); setPhase("vin"); }
  }

  async function doAnalyze() {
    if (!mi || mi <= 0) { setErr("Enter valid mileage"); return; }
    setErr(""); setPhase("analyzing");
    try { setMarket(await fetchMarketData(vehicle, mi, titleStatus)); setPhase("results"); }
    catch (e) { setErr("Analysis failed: " + (e.message || "try again")); setPhase("details"); }
  }

  function doSave() {
    const { r, w } = adjVals(); const c = makeCeilings();
    const deal = {
      id: Date.now(), vin,
      name: `${vehicle.year} ${vehicle.make} ${vehicle.model} ${vehicle.trim}`,
      year: vehicle.year, make: vehicle.make, model: vehicle.model, trim: vehicle.trim,
      engine: vehicle.engine, driveType: vehicle.driveType, transmission: vehicle.transmission,
      fuelType: vehicle.fuelType, bodyClass: vehicle.bodyClass,
      auctionHouse, titleStatus, dateStatus, listingUrl,
      mileage: mi, costs: { ...costs },
      retail: r, wholesale: w, totalCosts,
      maxBidR: c.re[0]?.bid, maxBidW: c.we[0]?.bid, profitR: c.re[0]?.profit,
      market: market ? { ...market } : null,
      notes: "", savedAt: new Date().toISOString(),
    };
    const u = [deal, ...deals]; setDeals(u); save("ac-deals", u); setView("queue");
  }

  function openDetail(deal) { setSelectedDeal(deal); setDealNotes(deal.notes || ""); setView("detail"); }
  function updateDealNotes() {
    if (!selectedDeal) return;
    const u = deals.map(d => d.id === selectedDeal.id ? { ...d, notes: dealNotes } : d);
    setDeals(u); save("ac-deals", u); setSelectedDeal({ ...selectedDeal, notes: dealNotes });
  }
  function doWon(id) {
    const d = deals.find(x => x.id === id); if (!d) return;
    const u = [{ ...d, status: "won", wonAt: new Date().toISOString() }, ...portfolio];
    setPortfolio(u); save("ac-port", u);
    const ud = deals.filter(x => x.id !== id); setDeals(ud); save("ac-deals", ud);
    if (selectedDeal?.id === id) setView("portfolio");
  }
  function doRemove(id) {
    const u = deals.filter(x => x.id !== id); setDeals(u); save("ac-deals", u);
    if (selectedDeal?.id === id) setView("queue");
  }
  function reset() {
    setPhase("vin"); setVin(""); setVehicle(null); setMarket(null); setMileage(""); setVinErr(""); setErr("");
    setCosts({ repair: 2000, parts: 1500, fees: 1500, transport: 450, license: 0, floorplan: 0, other: 0 }); setTitleStatus("Clean Title"); setListingUrl("");
  }

  const milTag = mi > 0 && mi < 15000 ? { t: "Very Low Mileage (+3% value)", c: TH.ac } : mi > 100000 ? { t: "High Mileage (−value)", c: TH.wn } : null;

  return (
    <div style={{ background: TH.bg, minHeight: "100vh", fontFamily: TH.sans, color: TH.tx, position: "relative", overflow: "hidden" }}>
      <div style={{ position: "fixed", top: -300, left: -200, width: 700, height: 700, borderRadius: "50%", background: `radial-gradient(circle, ${TH.ac} 0%, transparent 70%)`, opacity: 0.02, pointerEvents: "none", filter: "blur(80px)" }} />

      {/* Header */}
      <header style={{ borderBottom: `1px solid ${TH.br}`, padding: "12px 20px", display: "flex", alignItems: "center", justifyContent: "space-between", background: "rgba(6,10,19,0.88)", backdropFilter: "blur(24px)", position: "sticky", top: 0, zIndex: 100 }}>
        <div style={{ display: "flex", alignItems: "center", gap: 6, cursor: "pointer" }} onClick={() => setView("calc")}>
          <span style={{ fontFamily: TH.mono, fontSize: 19, fontWeight: 800, color: "#fff" }}>Auction</span>
          <span style={{ fontFamily: TH.mono, fontSize: 19, fontWeight: 800, color: TH.ac }}>Calc</span>
          <span style={{ fontSize: 8, color: TH.tm, fontFamily: TH.mono, marginLeft: 6, padding: "2px 6px", border: `1px solid ${TH.br}`, borderRadius: 3, letterSpacing: "1px", fontWeight: 700 }}>PRO</span>
        </div>
        <nav style={{ display: "flex", gap: 3 }}>
          {[["calc", "Calculator"], ["queue", `Queue${deals.length ? ` (${deals.length})` : ""}`], ["portfolio", `Portfolio${portfolio.length ? ` (${portfolio.length})` : ""}`]].map(([k, l]) => (
            <button key={k} onClick={() => setView(k)} style={{ ...ST.btnS, padding: "5px 12px", fontSize: 10, color: (view === k || (view === "detail" && k === "queue")) ? TH.ac : TH.tm, borderColor: (view === k || (view === "detail" && k === "queue")) ? TH.ac + "40" : "transparent", background: (view === k || (view === "detail" && k === "queue")) ? TH.acb : "transparent", fontWeight: (view === k || (view === "detail" && k === "queue")) ? 700 : 500, borderRadius: 6 }}>{l}</button>
          ))}
        </nav>
      </header>

      <main style={{ maxWidth: 720, margin: "0 auto", padding: "24px 16px 120px" }}>

        {/* ════ CALCULATOR ════ */}
        {view === "calc" && <>
          {phase === "vin" && (
            <div style={{ animation: "slideUp .45s cubic-bezier(.16,1,.3,1)" }}>
              <div style={{ textAlign: "center", marginBottom: 36 }}>
                <div style={{ fontSize: 11, fontFamily: TH.mono, color: TH.ac, letterSpacing: "3px", fontWeight: 700, marginBottom: 8 }}>01</div>
                <h1 style={{ fontSize: 30, fontWeight: 800, margin: 0, color: "#fff" }}>Decode the VIN</h1>
                <p style={{ color: TH.ts, fontSize: 14, marginTop: 10, lineHeight: 1.7, maxWidth: 460, margin: "10px auto 0" }}>Paste any VIN and instantly get year, make, model, trim, and full specs.</p>
                <p style={{ color: TH.wn, fontSize: 12, fontStyle: "italic", marginTop: 6 }}>Why it matters: Bidding on the wrong trim wipes your margin before you start.</p>
              </div>
              <Section icon="🔑" title="Vehicle Identification">
                <div style={{ display: "flex", gap: 8, marginBottom: 8 }}>
                  <input style={{ ...ST.input, flex: 1, textTransform: "uppercase", fontSize: 16, fontWeight: 600, letterSpacing: "1.5px", padding: "14px 16px" }} placeholder="Enter 17-character VIN..." value={vin} onChange={e => setVin(e.target.value.toUpperCase().replace(/[^A-HJ-NPR-Z0-9]/g, "").slice(0, 17))} onKeyDown={e => e.key === "Enter" && doDecode()} />
                  <button style={{ ...ST.btnP, padding: "14px 24px" }} onClick={doDecode}>Decode VIN</button>
                </div>
                <InfoBadge text="Auto-identifies year, make, model, and specs via NHTSA" />
                {vinErr && <div style={{ color: TH.dg, fontSize: 12, marginTop: 10, fontFamily: TH.mono, padding: "8px 12px", background: TH.dgb, borderRadius: 8 }}>⚠ {vinErr}</div>}
              </Section>
              <div style={{ marginTop: 14, marginBottom: 28 }}>
                <span style={{ fontSize: 10, color: TH.tm, fontFamily: TH.mono, letterSpacing: "1px" }}>TRY A SAMPLE</span>
                <div style={{ display: "flex", gap: 6, marginTop: 6, flexWrap: "wrap" }}>{SAMPLES.map(s => <button key={s.vin} onClick={() => setVin(s.vin)} style={{ ...ST.btnS, padding: "5px 12px", fontSize: 11, borderRadius: 6 }}>{s.label}</button>)}</div>
              </div>
            </div>
          )}

          {(phase === "loading" || phase === "analyzing") && (
            <div style={{ textAlign: "center", padding: "100px 20px", animation: "fadeIn .3s" }}>
              <div style={{ width: 56, height: 56, margin: "0 auto 28px", borderRadius: "50%", border: `2px solid ${TH.br}`, borderTopColor: TH.ac, animation: "spin .8s linear infinite" }} />
              <div style={{ fontFamily: TH.mono, fontSize: 12, color: TH.ac, letterSpacing: "2.5px", fontWeight: 700, marginBottom: 6 }}>{phase === "loading" ? "DECODING VIN" : "ANALYZING MARKET"}</div>
              <div style={{ fontSize: 13, color: TH.tm }}>{phase === "loading" ? "Querying NHTSA database..." : "Calculating market values..."}</div>
            </div>
          )}

          {phase === "details" && vehicle && (
            <div style={{ animation: "slideUp .45s cubic-bezier(.16,1,.3,1)", display: "flex", flexDirection: "column", gap: 0 }}>
              <div style={{ textAlign: "center", marginBottom: 20 }}>
                <div style={{ fontSize: 11, fontFamily: TH.mono, color: TH.ac, letterSpacing: "3px", fontWeight: 700, marginBottom: 8 }}>VIN DECODED</div>
                <h2 style={{ fontSize: 24, margin: 0, color: "#fff", fontWeight: 800 }}>{vehicle.year} {vehicle.make} {vehicle.model}</h2>
                <div style={{ display: "inline-flex", marginTop: 8, gap: 6 }}>
                  <span style={{ fontFamily: TH.mono, fontSize: 11, color: TH.ac, background: TH.acb, padding: "3px 10px", borderRadius: 4, fontWeight: 600 }}>{vehicle.trim}</span>
                  <span style={{ fontFamily: TH.mono, fontSize: 11, color: TH.tm, background: TH.sf, padding: "3px 10px", borderRadius: 4 }}>✓ Decoded</span>
                </div>
              </div>
              <Section icon="🔍" title="Vehicle Specs">
                <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr 1fr", gap: 8 }}>
                  {[["Engine", vehicle.engine], ["Drivetrain", vehicle.driveType], ["Transmission", vehicle.transmission], ["Fuel", vehicle.fuelType], ["Body", vehicle.bodyClass], ["Origin", vehicle.plantCountry]].map(([k, v]) => (
                    <div key={k} style={{ background: TH.sf, borderRadius: 8, padding: "10px 12px" }}><div style={{ fontSize: 9, color: TH.tm, fontFamily: TH.mono, letterSpacing: "1.2px", textTransform: "uppercase", fontWeight: 600 }}>{k}</div><div style={{ fontSize: 13, color: TH.tx, fontFamily: TH.mono, marginTop: 3, fontWeight: 500 }}>{v}</div></div>
                  ))}
                </div>
              </Section>
              <GlowDivider />
              <Section icon="📋" title="Auction Details">
                <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 12, marginBottom: 12 }}>
                  <div><label style={ST.label}>Description</label><input style={ST.input} readOnly value={`${vehicle.year} ${vehicle.make} ${vehicle.model} ${vehicle.trim}`} /></div>
                  <div><label style={ST.label}>Listing URL</label><input style={ST.input} placeholder="https://auction-site.com/listing/123" value={listingUrl} onChange={e => setListingUrl(e.target.value)} /></div>
                </div>
                <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr 1fr", gap: 12, marginBottom: 12 }}>
                  <div><label style={ST.label}>Auction House</label><select style={ST.select} value={auctionHouse} onChange={e => setAuctionHouse(e.target.value)}>{["Copart", "IAAI", "Manheim", "ADESA", "ACV", "Other"].map(h => <option key={h}>{h}</option>)}</select></div>
                  <div><label style={ST.label}>Date Status</label><select style={ST.select} value={dateStatus} onChange={e => setDateStatus(e.target.value)}>{["Future (Unknown)", "This Week", "Today", "Past"].map(s => <option key={s}>{s}</option>)}</select></div>
                  <div><label style={ST.label}>Title Status</label><select style={ST.select} value={titleStatus} onChange={e => setTitleStatus(e.target.value)}>{["Clean Title", "Salvage", "Rebuilt", "Flood"].map(s => <option key={s}>{s}</option>)}</select></div>
                </div>
                <div><label style={ST.label}>Mileage *</label><input style={ST.input} type="number" placeholder="e.g. 5400" value={mileage} onChange={e => setMileage(e.target.value)} /></div>
                {milTag && <div style={{ marginTop: 10, background: milTag.c + "0d", border: `1.5px solid ${milTag.c}35`, borderRadius: 10, padding: "10px 16px", fontSize: 13, color: milTag.c, fontFamily: TH.mono, fontWeight: 600 }}>📊 {milTag.t}</div>}
              </Section>
              <GlowDivider />
              <Section icon="💼" title="Costs" rightContent={<span style={{ fontFamily: TH.mono, fontSize: 14, color: TH.dg, fontWeight: 700, marginLeft: 8 }}>{fmtS(totalCosts)}</span>}>
                <div style={{ display: "grid", gridTemplateColumns: "repeat(4, 1fr)", gap: 10 }}>
                  {[["repair", "Repair Costs", "Estimated repairs"], ["parts", "Parts Cost", "Parts needed"], ["fees", "Auction Fees", "Premium, gate fees"], ["transport", "Transportation", "Shipping cost"], ["license", "License/Title", "Title transfer"], ["floorplan", "Floor Plan", "Holding cost"], ["other", "Other", "Misc"]].map(([k, l, h]) => (
                    <div key={k}><label style={ST.label}>{l}</label><input style={ST.input} type="number" value={costs[k] || ""} placeholder="0" onChange={e => setCosts(p => ({ ...p, [k]: Number(e.target.value) || 0 }))} /><InfoBadge text={h} /></div>
                  ))}
                </div>
              </Section>
              {err && <div style={{ color: TH.dg, fontSize: 12, marginTop: 8, fontFamily: TH.mono, padding: "8px 12px", background: TH.dgb, borderRadius: 8 }}>{err}</div>}
              <div style={{ display: "flex", gap: 10, marginTop: 16 }}>
                <button style={ST.btnS} onClick={reset}>← Start Over</button>
                <button style={{ ...ST.btnP, flex: 1, fontSize: 14, padding: "14px 28px" }} onClick={doAnalyze}>🔍 Analyze Market Value</button>
              </div>
            </div>
          )}

          {phase === "results" && market && (() => {
            const { r, w } = adjVals(); const { re, we } = makeCeilings();
            return (
              <div style={{ animation: "slideUp .45s cubic-bezier(.16,1,.3,1)" }}>
                <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", marginBottom: 20, flexWrap: "wrap", gap: 8 }}>
                  <div>
                    <div style={{ display: "flex", alignItems: "center", gap: 6 }}><span style={{ width: 20, height: 20, borderRadius: 5, background: TH.acb, border: `1px solid ${TH.ac}30`, display: "flex", alignItems: "center", justifyContent: "center", fontSize: 11, color: TH.ac }}>✓</span><span style={{ fontSize: 17, fontWeight: 700, color: "#fff" }}>{vehicle.year} {vehicle.make} {vehicle.model} {vehicle.trim}</span></div>
                    <div style={{ fontFamily: TH.mono, fontSize: 10, color: TH.tm, marginTop: 3 }}>VIN: {vin} · {mi.toLocaleString()} mi · {auctionHouse}</div>
                  </div>
                  <div style={{ display: "flex", gap: 6 }}>
                    <button style={{ ...ST.btnS, padding: "5px 10px", fontSize: 10 }} onClick={() => setPhase("details")}>✏ Edit</button>
                    <button style={{ ...ST.btnS, padding: "5px 10px", fontSize: 10 }} onClick={reset}>↺ New</button>
                  </div>
                </div>
                <div style={{ ...ST.card, borderColor: TH.ac + "25", position: "relative", overflow: "hidden", marginBottom: 14 }}>
                  <div style={{ position: "absolute", top: 0, left: 0, right: 0, height: 2, background: `linear-gradient(90deg, ${TH.ac}, ${TH.bl})` }} />
                  <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 16, marginTop: 4 }}>
                    <span style={{ fontFamily: TH.mono, fontSize: 11, color: TH.ts, letterSpacing: "1.2px", fontWeight: 700 }}>📊 MARKET VALUATION</span>
                    <span style={{ fontSize: 9, fontFamily: TH.mono, color: TH.tm, fontWeight: 600 }}>{market.confidence === "High" ? "HIGH CONFIDENCE" : "ESTIMATE"}</span>
                  </div>
                  {market.marketRange && <div style={{ background: TH.sf, borderRadius: 8, padding: "10px 14px", marginBottom: 12, display: "flex", justifyContent: "space-between" }}><span style={{ fontSize: 11, color: TH.tm, fontFamily: TH.mono }}>Market Range:</span><span style={{ fontFamily: TH.mono, fontSize: 14, color: TH.tx, fontWeight: 600 }}>{fmtS(market.marketRange.low)} — {fmtS(market.marketRange.high)}</span></div>}
                  <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 10, marginBottom: 12 }}>
                    <div style={{ background: TH.sf, borderRadius: 10, padding: 16, borderLeft: `3px solid ${TH.ac}` }}><div style={ST.label}>Clean Retail</div><div style={{ fontFamily: TH.mono, fontSize: 26, color: TH.ac, fontWeight: 800, marginTop: 4 }}><AnimNum value={r} /></div></div>
                    <div style={{ background: TH.sf, borderRadius: 10, padding: 16, borderLeft: `3px solid ${TH.wn}` }}><div style={ST.label}>Wholesale Exit</div><div style={{ fontFamily: TH.mono, fontSize: 26, color: TH.wn, fontWeight: 800, marginTop: 4 }}><AnimNum value={w} /></div></div>
                  </div>
                  <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr 1fr 1fr 1fr", gap: 6 }}>
                    {[["Mileage Adj", `${(market.mileageAdjPct||0) > 0 ? "+" : ""}${market.mileageAdjPct||0}%`, (market.mileageAdjPct||0) >= 0 ? TH.ac : TH.wn], ["Days to Sell", market.avgDaysToSell, TH.tx], ["Demand", market.demandLevel, market.demandLevel === "High" ? TH.ac : TH.tx], ["Trend", market.marketTrend, market.marketTrend === "Rising" ? TH.ac : market.marketTrend === "Declining" ? TH.dg : TH.tx], ["Confidence", market.confidence, market.confidence === "High" ? TH.ac : TH.wn]].map(([k, v, c]) => sBox(k, v, c))}
                  </div>
                  {market.insight && <div style={{ marginTop: 12, fontSize: 12, color: TH.ts, fontStyle: "italic", lineHeight: 1.6, padding: "10px 14px", background: TH.sf, borderRadius: 8, borderLeft: `3px solid ${TH.ac}30` }}>💡 {market.insight}</div>}
                </div>
                {market.comparables?.length > 0 && <div style={{ ...ST.card, marginBottom: 14 }}><div style={{ display: "flex", alignItems: "center", gap: 8, marginBottom: 14 }}><span>📈</span><span style={{ fontFamily: TH.mono, fontSize: 11, color: TH.ts, letterSpacing: "1.2px", fontWeight: 600 }}>COMPARABLES</span></div>{market.comparables.map((c, i) => <div key={i} style={{ display: "flex", justifyContent: "space-between", padding: "10px 14px", background: TH.sf, borderRadius: 7, marginBottom: 5 }}><span style={{ fontSize: 12, color: TH.ts }}>{c.channel}</span><span style={{ fontFamily: TH.mono, fontSize: 13, color: TH.tx, fontWeight: 600 }}>{fmtS(c.low)} — {fmtS(c.high)}</span></div>)}</div>}
                <GlowDivider />
                <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 12, marginBottom: 14 }}>
                  <div style={{ ...ST.card, borderColor: TH.ac + "20" }}><div style={{ fontFamily: TH.mono, fontSize: 10, color: TH.ac, letterSpacing: "1.5px", fontWeight: 700, marginBottom: 3 }}>🏷 RETAIL EXIT</div><div style={{ fontFamily: TH.mono, fontSize: 10, color: TH.tm, marginBottom: 12 }}>Sell For: {fmt(r)}</div>{re.map((c, i) => <div key={i} style={{ display: "flex", justifyContent: "space-between", alignItems: "center", padding: "8px 10px", background: TH.sf, borderRadius: 7, marginBottom: 5, borderLeft: `3px solid ${i === 0 ? TH.ac : TH.br}` }}><div><div style={{ fontSize: 10, color: TH.tm, fontFamily: TH.mono, fontWeight: 600 }}>{c.label}</div><div style={{ fontSize: 9, color: TH.ac + "88", fontFamily: TH.mono }}>Profit: {fmtS(c.profit)}</div></div><div style={{ fontFamily: TH.mono, fontSize: 16, color: TH.ac, fontWeight: 800 }}>{fmtS(c.bid)}</div></div>)}</div>
                  <div style={{ ...ST.card, borderColor: TH.wn + "20" }}><div style={{ fontFamily: TH.mono, fontSize: 10, color: TH.wn, letterSpacing: "1.5px", fontWeight: 700, marginBottom: 3 }}>🏢 WHOLESALE EXIT</div><div style={{ fontFamily: TH.mono, fontSize: 10, color: TH.tm, marginBottom: 12 }}>Sell For: {fmt(w)}</div>{we.map((c, i) => <div key={i} style={{ display: "flex", justifyContent: "space-between", alignItems: "center", padding: "8px 10px", background: TH.sf, borderRadius: 7, marginBottom: 5, borderLeft: `3px solid ${i === 0 ? TH.wn : TH.br}` }}><div><div style={{ fontSize: 10, color: TH.tm, fontFamily: TH.mono, fontWeight: 600 }}>{c.label}</div></div><div style={{ fontFamily: TH.mono, fontSize: 16, color: TH.wn, fontWeight: 800 }}>{fmtS(c.bid)}</div></div>)}</div>
                </div>
                <div style={{ ...ST.card, background: TH.sf, marginBottom: 14 }}><div style={{ display: "flex", justifyContent: "space-between" }}><span style={{ fontFamily: TH.mono, fontSize: 11, color: TH.ts, fontWeight: 600 }}>⚡ Total Costs</span><span style={{ fontFamily: TH.mono, fontSize: 18, color: TH.dg, fontWeight: 800 }}>{fmtS(totalCosts)}</span></div></div>
                <div style={{ display: "flex", gap: 10, marginTop: 8 }}>
                  <button style={ST.btnS} onClick={reset}>↺ New</button>
                  <button style={{ ...ST.btnP, flex: 1, fontSize: 14, padding: "14px" }} onClick={doSave}>💾 Save to Deal Queue</button>
                </div>
              </div>
            );
          })()}
        </>}

        {/* ════ AUCTION DETAIL PAGE ════ */}
        {view === "detail" && selectedDeal && (() => {
          const d = selectedDeal; const dc = d.costs || {};
          const dTC = d.totalCosts || Object.values(dc).reduce((a, b) => a + Number(b || 0), 0);
          const dMil = d.mileage > 0 && d.mileage < 15000 ? { t: "Very Low Mileage (+3%)", c: TH.ac } : d.mileage > 100000 ? { t: "High Mileage (−value)", c: TH.wn } : null;
          const dC = d.market ? makeCeilings(dTC, d.market) : null;
          const dA = d.market ? adjVals(d.market) : { r: d.retail, w: d.wholesale };
          return (
            <div style={{ animation: "slideUp .45s cubic-bezier(.16,1,.3,1)" }}>
              <div style={{ display: "flex", alignItems: "center", gap: 12, marginBottom: 24 }}>
                <button onClick={() => setView("queue")} style={{ ...ST.btnS, padding: "8px 14px", fontSize: 12, borderRadius: 8, display: "flex", alignItems: "center", gap: 4 }}><svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5"><polyline points="15 18 9 12 15 6" /></svg>Back</button>
                <div style={{ flex: 1 }}><h2 style={{ fontSize: 20, fontWeight: 800, color: "#fff", margin: 0 }}>{d.name}</h2><div style={{ fontFamily: TH.mono, fontSize: 10, color: TH.tm, marginTop: 2 }}>Saved {new Date(d.savedAt).toLocaleDateString()}</div></div>
              </div>
              <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr 1fr", gap: 10, marginBottom: 14 }}>
                <div style={{ background: TH.cd, border: `1px solid ${TH.ac}25`, borderRadius: 12, padding: 16, textAlign: "center" }}><div style={{ fontSize: 9, color: TH.tm, fontFamily: TH.mono, letterSpacing: "1px", fontWeight: 600 }}>EST. RETAIL</div><div style={{ fontFamily: TH.mono, fontSize: 22, color: TH.ac, fontWeight: 800, marginTop: 6 }}>{fmtS(dA.r)}</div></div>
                <div style={{ background: TH.cd, border: `1px solid ${TH.wn}25`, borderRadius: 12, padding: 16, textAlign: "center" }}><div style={{ fontSize: 9, color: TH.tm, fontFamily: TH.mono, letterSpacing: "1px", fontWeight: 600 }}>EST. WHOLESALE</div><div style={{ fontFamily: TH.mono, fontSize: 22, color: TH.wn, fontWeight: 800, marginTop: 6 }}>{fmtS(dA.w)}</div></div>
                <div style={{ background: TH.cd, border: `1px solid ${TH.dg}25`, borderRadius: 12, padding: 16, textAlign: "center" }}><div style={{ fontSize: 9, color: TH.tm, fontFamily: TH.mono, letterSpacing: "1px", fontWeight: 600 }}>TOTAL COSTS</div><div style={{ fontFamily: TH.mono, fontSize: 22, color: TH.dg, fontWeight: 800, marginTop: 6 }}>{fmtS(dTC)}</div></div>
              </div>
              <Section icon="📋" title="Auction Details">
                <DetailRow label="Description" value={d.name} />
                <DetailRow label="VIN" value={d.vin} />
                <DetailRow label="Listing URL" value={d.listingUrl} link />
                <DetailRow label="Auction House" value={d.auctionHouse} />
                <DetailRow label="Date Status" value={d.dateStatus} />
                <DetailRow label="Title Status" value={d.titleStatus} color={d.titleStatus?.toLowerCase().includes("clean") ? TH.ac : TH.wn} />
              </Section>
              <GlowDivider />
              <Section icon="🚗" title="Vehicle Details">
                <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 5 }}>
                  <DetailRow label="Year" value={d.year} /><DetailRow label="Make" value={d.make} />
                  <DetailRow label="Model" value={d.model} /><DetailRow label="Trim" value={d.trim} />
                  <DetailRow label="Engine" value={d.engine} /><DetailRow label="Drivetrain" value={d.driveType} />
                </div>
              </Section>
              <GlowDivider />
              <Section icon="📏" title="Mileage">
                <div style={{ background: TH.sf, borderRadius: 10, padding: 16, display: "flex", justifyContent: "space-between", alignItems: "center" }}>
                  <div><div style={{ fontSize: 10, color: TH.tm, fontFamily: TH.mono, letterSpacing: "1px", fontWeight: 600 }}>ODOMETER</div><div style={{ fontFamily: TH.mono, fontSize: 28, color: "#fff", fontWeight: 800, marginTop: 4 }}>{(d.mileage || 0).toLocaleString()}</div><div style={{ fontSize: 12, color: TH.tm, marginTop: 2 }}>miles</div></div>
                  {d.market?.mileageAdjPct != null && <div style={{ textAlign: "right" }}><div style={{ fontSize: 10, color: TH.tm, fontFamily: TH.mono, fontWeight: 600 }}>ADJUSTMENT</div><div style={{ fontFamily: TH.mono, fontSize: 20, color: d.market.mileageAdjPct >= 0 ? TH.ac : TH.wn, fontWeight: 800, marginTop: 4 }}>{d.market.mileageAdjPct > 0 ? "+" : ""}{d.market.mileageAdjPct}%</div></div>}
                </div>
                {dMil && <div style={{ marginTop: 8, background: dMil.c + "0d", border: `1.5px solid ${dMil.c}35`, borderRadius: 10, padding: "10px 16px", fontSize: 13, color: dMil.c, fontFamily: TH.mono, fontWeight: 600 }}>📊 {dMil.t}</div>}
              </Section>
              <GlowDivider />
              <Section icon="💰" title="Cost Breakdown" rightContent={<span style={{ fontFamily: TH.mono, fontSize: 14, color: TH.dg, fontWeight: 700, marginLeft: 8 }}>{fmtS(dTC)}</span>}>
                <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 5 }}>
                  {[["Repair Costs", dc.repair], ["Parts Cost", dc.parts], ["Auction Fees", dc.fees], ["Transportation", dc.transport], ["License/Title", dc.license], ["Floor Plan", dc.floorplan], ["Other", dc.other]].filter(([, v]) => v > 0).map(([k, v]) => <DetailRow key={k} label={k} value={fmtS(v)} color={TH.dg} />)}
                </div>
              </Section>
              <GlowDivider />
              {dC && <Section icon="🎯" title="Max Bid Options">
                <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 12 }}>
                  <div><div style={{ fontFamily: TH.mono, fontSize: 10, color: TH.ac, letterSpacing: "1.2px", fontWeight: 700, marginBottom: 8 }}>RETAIL (ROI-Based)</div>{dC.re.map((c, i) => <div key={i} style={{ display: "flex", justifyContent: "space-between", padding: "8px 10px", background: TH.sf, borderRadius: 7, marginBottom: 5, borderLeft: `3px solid ${i === 0 ? TH.ac : TH.br}` }}><div><div style={{ fontSize: 10, color: TH.tm, fontFamily: TH.mono, fontWeight: 600 }}>{c.label}</div><div style={{ fontSize: 9, color: TH.ac + "88", fontFamily: TH.mono }}>Profit: {fmtS(c.profit)}</div></div><div style={{ fontFamily: TH.mono, fontSize: 16, color: TH.ac, fontWeight: 800 }}>{fmtS(c.bid)}</div></div>)}</div>
                  <div><div style={{ fontFamily: TH.mono, fontSize: 10, color: TH.wn, letterSpacing: "1.2px", fontWeight: 700, marginBottom: 8 }}>WHOLESALE (Profit-Based)</div>{dC.we.map((c, i) => <div key={i} style={{ display: "flex", justifyContent: "space-between", padding: "8px 10px", background: TH.sf, borderRadius: 7, marginBottom: 5, borderLeft: `3px solid ${i === 0 ? TH.wn : TH.br}` }}><div><div style={{ fontSize: 10, color: TH.tm, fontFamily: TH.mono, fontWeight: 600 }}>{c.label}</div></div><div style={{ fontFamily: TH.mono, fontSize: 16, color: TH.wn, fontWeight: 800 }}>{fmtS(c.bid)}</div></div>)}</div>
                </div>
              </Section>}
              <GlowDivider />
              <Section icon="📝" title="Auction Result & Notes">
                <div style={{ marginBottom: 12 }}><label style={ST.label}>Notes</label><textarea style={{ ...ST.input, minHeight: 80, resize: "vertical", fontFamily: TH.sans, fontSize: 13, lineHeight: 1.6 }} placeholder="Add notes about condition, competition, strategy..." value={dealNotes} onChange={e => setDealNotes(e.target.value)} onBlur={updateDealNotes} /></div>
                <div style={{ display: "flex", gap: 8 }}>
                  <button style={{ ...ST.btnP, flex: 1, padding: "12px", fontSize: 13 }} onClick={() => doWon(d.id)}>✓ Won</button>
                  <button style={{ ...ST.btnS, flex: 1, padding: "12px", fontSize: 13, color: TH.dg, borderColor: TH.dg + "40" }} onClick={() => doRemove(d.id)}>✕ Lost</button>
                </div>
                <button style={{ ...ST.btnS, width: "100%", marginTop: 8, padding: "10px", fontSize: 11, color: TH.tm }} onClick={() => doRemove(d.id)}>🗑 Delete from Queue</button>
              </Section>
            </div>
          );
        })()}

        {/* ════ DEAL QUEUE ════ */}
        {view === "queue" && (
          <div style={{ animation: "slideUp .4s cubic-bezier(.16,1,.3,1)" }}>
            <div style={{ textAlign: "center", marginBottom: 24 }}><h2 style={{ fontSize: 24, margin: 0, color: "#fff", fontWeight: 800 }}>Deal Queue</h2><p style={{ fontSize: 12, color: TH.tm, fontFamily: TH.mono }}>{deals.length} estimates · Tap for full details</p></div>
            {deals.length === 0 ? (
              <div style={{ ...ST.card, textAlign: "center", padding: 50 }}><div style={{ fontSize: 36, marginBottom: 12 }}>📋</div><div style={{ color: TH.tm, fontSize: 14 }}>No deals saved yet</div><button style={{ ...ST.btnP, marginTop: 18, fontSize: 12 }} onClick={() => { setView("calc"); reset(); }}>Start a Calculation</button></div>
            ) : (
              <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
                {deals.map(d => (
                  <div key={d.id} style={{ ...ST.card, borderLeft: `3px solid ${TH.ac}`, cursor: "pointer" }} onClick={() => openDetail(d)}>
                    <div style={{ display: "flex", justifyContent: "space-between", marginBottom: 12, alignItems: "flex-start" }}>
                      <div><div style={{ fontSize: 15, fontWeight: 700, color: "#fff" }}>{d.name}</div><div style={{ fontSize: 10, fontFamily: TH.mono, color: TH.tm, marginTop: 2 }}>{d.auctionHouse} · {d.titleStatus} · {d.mileage?.toLocaleString()} mi</div></div>
                      <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke={TH.tm} strokeWidth="2"><polyline points="9 18 15 12 9 6" /></svg>
                    </div>
                    <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr 1fr 1fr", gap: 8, marginBottom: 12 }}>
                      {sBox("Retail", fmtS(d.retail), TH.ac)}{sBox("Wholesale", fmtS(d.wholesale), TH.wn)}{sBox("Max Bid", fmtS(d.maxBidR), TH.ac)}{sBox("Costs", fmtS(d.totalCosts), TH.dg)}
                    </div>
                    <div style={{ display: "flex", gap: 6 }} onClick={e => e.stopPropagation()}>
                      <button style={{ ...ST.btnP, flex: 1, padding: "8px", fontSize: 11 }} onClick={() => doWon(d.id)}>✓ Won</button>
                      <button style={{ ...ST.btnS, padding: "8px 14px", fontSize: 11, color: TH.dg, borderColor: TH.dg + "30" }} onClick={() => doRemove(d.id)}>✕ Lost</button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}

        {/* ════ PORTFOLIO ════ */}
        {view === "portfolio" && (
          <div style={{ animation: "slideUp .4s cubic-bezier(.16,1,.3,1)" }}>
            <div style={{ textAlign: "center", marginBottom: 24 }}><h2 style={{ fontSize: 24, margin: 0, color: "#fff", fontWeight: 800 }}>Portfolio</h2><p style={{ fontSize: 12, color: TH.tm, fontFamily: TH.mono }}>Track won deals</p></div>
            {portfolio.length > 0 && <div style={{ display: "grid", gridTemplateColumns: "repeat(4, 1fr)", gap: 8, marginBottom: 20 }}>{[["Deals", portfolio.length, TH.tx], ["Invested", fmtS(portfolio.reduce((s, p) => s + (p.totalCosts || 0), 0)), TH.dg], ["Est. Profit", fmtS(portfolio.reduce((s, p) => s + (p.profitR || 0), 0)), TH.ac], ["Avg/Deal", fmtS(portfolio.reduce((s, p) => s + (p.profitR || 0), 0) / portfolio.length), TH.wn]].map(([k, v, c], i) => <div key={i} style={{ ...ST.card, textAlign: "center", padding: 14 }}><div style={{ fontSize: 8, color: TH.tm, fontFamily: TH.mono, letterSpacing: "1.2px", textTransform: "uppercase", fontWeight: 600, marginBottom: 4 }}>{k}</div><div style={{ fontSize: 16, color: c, fontFamily: TH.mono, fontWeight: 800 }}>{v}</div></div>)}</div>}
            {portfolio.length === 0 ? (
              <div style={{ ...ST.card, textAlign: "center", padding: 50 }}><div style={{ fontSize: 36, marginBottom: 12 }}>🏆</div><div style={{ color: TH.tm, fontSize: 14 }}>No won deals yet</div></div>
            ) : (
              <div style={{ background: TH.cd, borderRadius: 14, border: `1px solid ${TH.br}`, overflow: "hidden" }}>
                <div style={{ display: "grid", gridTemplateColumns: "2fr 1fr 1fr 1fr", padding: "10px 16px", background: TH.sf, borderBottom: `1px solid ${TH.br}` }}>{["Vehicle", "Max Bid", "Cost", "Profit"].map(h => <div key={h} style={{ fontSize: 9, fontFamily: TH.mono, color: TH.tm, letterSpacing: "1px", textTransform: "uppercase", fontWeight: 700 }}>{h}</div>)}</div>
                {portfolio.map((p, i) => <div key={p.id || i} style={{ display: "grid", gridTemplateColumns: "2fr 1fr 1fr 1fr", padding: "12px 16px", borderBottom: `1px solid ${TH.br}`, alignItems: "center" }}><div><div style={{ fontSize: 13, fontWeight: 600, color: "#fff" }}>{p.name}</div><div style={{ fontSize: 9, fontFamily: TH.mono, color: TH.tm }}>{p.auctionHouse}</div></div><div style={{ fontFamily: TH.mono, fontSize: 12, color: TH.tx }}>{fmtS(p.maxBidR)}</div><div style={{ fontFamily: TH.mono, fontSize: 12, color: TH.tx }}>{fmtS(p.totalCosts)}</div><div style={{ fontFamily: TH.mono, fontSize: 12, color: TH.ac, fontWeight: 700 }}>{fmtS(p.profitR)}</div></div>)}
              </div>
            )}
          </div>
        )}
      </main>

      <style>{`
        @import url('https://fonts.googleapis.com/css2?family=DM+Sans:wght@400;500;600;700;800&family=IBM+Plex+Mono:wght@400;500;600;700&display=swap');
        @keyframes fadeIn{from{opacity:0}to{opacity:1}}
        @keyframes slideUp{from{opacity:0;transform:translateY(16px)}to{opacity:1;transform:translateY(0)}}
        @keyframes spin{to{transform:rotate(360deg)}}
        input:focus,select:focus,textarea:focus{border-color:rgba(0,232,120,0.4)!important;box-shadow:0 0 0 3px rgba(0,232,120,0.06)}
        input[readonly]{opacity:0.7;cursor:default}
        button:hover{filter:brightness(1.08)}button:active{transform:scale(0.98)}
        *{box-sizing:border-box;margin:0}
        ::-webkit-scrollbar{width:3px}::-webkit-scrollbar-track{background:transparent}::-webkit-scrollbar-thumb{background:#1a2744;border-radius:3px}
        ::selection{background:rgba(0,232,120,0.2)}
      `}</style>
    </div>
  );
}
