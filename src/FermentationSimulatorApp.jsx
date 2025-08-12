import React, { useMemo, useState, useId } from "react";
import {
  LineChart,
  Line,
  XAxis,
  YAxis,
  Tooltip,
  Legend,
  CartesianGrid,
  ResponsiveContainer,
} from "recharts";
import { motion } from "framer-motion";

/* ----------------------- Helpers ----------------------- */
const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
const round = (v, n = 3) => Math.round(v * 10 ** n) / 10 ** n;

function gaussianFitness(x, opt, width) {
  if (width <= 0) return 0;
  const z = (x - opt) / width;
  return Math.exp(-0.5 * z * z); // 0..1
}

function muEffective({ S, DO, T, pH }, params) {
  const { umax, Ks, Kdo, Topt, Twidth, pHopt, pHwidth } = params;
  const fS = S > 0 ? S / (Ks + S) : 0;
  const fDO = DO > 0 ? DO / (Kdo + DO) : 0;
  const fT = gaussianFitness(T, Topt, Twidth);
  const fPH = gaussianFitness(pH, pHopt, pHwidth);
  return umax * fS * fDO * fT * fPH; // h^-1
}

/* --------------------- Simulation core --------------------- */
/**
 * Simulate fermentation for batch / fed-batch / chemostat.
 * State vector: [X, S, P, V, DO]
 * Units: X,S,P → g/L; V → L; DO → % saturation (0–100)
 */
function simulate(params) {
  const {
    mode,
    tEnd,
    dt,
    X0,
    S0,
    P0,
    V0,
    DO0,
    umax,
    Ks,
    Yxs,
    Yps,
    m,
    kd,
    kdp,
    Kdo,
    Topt,
    Twidth,
    pHopt,
    pHwidth,
    T,
    pH,
    F,
    Sf,
    DO_sat,
    kla,
  } = params;

  const steps = Math.max(2, Math.floor(tEnd / dt));
  let X = Math.max(0, X0);
  let S = Math.max(0, S0);
  let P = Math.max(0, P0);
  let V = Math.max(1e-9, V0);
  let DO = clamp(DO0, 0, 100);

  const data = [];

  for (let i = 0; i <= steps; i++) {
    const t = i * dt; // h
    const mu = muEffective(
      { S, DO, T, pH },
      { umax, Ks, Kdo, Topt, Twidth, pHopt, pHwidth }
    );

    let D = 0;
    if (mode === "chemostat") D = F / V;

    const growth = mu * X;
    const death = kd * X;

    const uptake = (mu / Math.max(1e-12, Yxs)) * X + m * X; // g/L/h
    const prod = Yps * mu * X - kdp * P;

    const OUR = 0.1 * mu * X; // pseudo OUR
    const dDOdt = kla * (DO_sat - DO) - OUR;

    let dVdt = 0;
    if (mode !== "batch") dVdt = F;

    const dXdt = growth - death - D * X;
    const dSdt = -uptake + (mode !== "batch" ? (F / V) * (Sf - S) : 0);
    const dPdt = prod - D * P;

    // semi-implicit Euler
    X = Math.max(0, X + dt * dXdt);
    S = Math.max(0, S + dt * dSdt);
    P = Math.max(0, P + dt * dPdt);
    V = Math.max(1e-9, V + dt * dVdt);
    DO = clamp(DO + dt * dDOdt, 0, 100);

    data.push({
      t: round(t, 3),
      X: round(X),
      S: round(S),
      P: round(P),
      V: round(V, 3),
      DO: round(DO, 2),
      mu: round(mu, 4),
    });
  }

  return data;
}

/* ------------------------ Presets ------------------------ */
const PRESETS = {
  "Yeast (Saccharomyces)": {
    umax: 0.45,
    Ks: 0.2,
    Yxs: 0.5,
    Yps: 0.3,
    m: 0.005,
    kd: 0.01,
    kdp: 0.0,
    Kdo: 10,
    Topt: 30,
    Twidth: 7,
    pHopt: 4.5,
    pHwidth: 1.2,
    X0: 1.0,
    S0: 20,
    P0: 0,
    V0: 2.0,
    DO0: 60,
    T: 30,
    pH: 4.5,
  },
  "Lactic bacteria (L. plantarum)": {
    umax: 0.35,
    Ks: 0.4,
    Yxs: 0.4,
    Yps: 0.9,
    m: 0.004,
    kd: 0.01,
    kdp: 0.0,
    Kdo: 5,
    Topt: 37,
    Twidth: 6,
    pHopt: 6.0,
    pHwidth: 0.8,
    X0: 0.5,
    S0: 10,
    P0: 0,
    V0: 2.0,
    DO0: 30,
    T: 37,
    pH: 6.0,
  },
  "E. coli (aerobic)": {
    umax: 0.8,
    Ks: 0.1,
    Yxs: 0.5,
    Yps: 0.1,
    m: 0.01,
    kd: 0.02,
    kdp: 0.0,
    Kdo: 8,
    Topt: 37,
    Twidth: 5,
    pHopt: 7.0,
    pHwidth: 0.7,
    X0: 0.2,
    S0: 5,
    P0: 0,
    V0: 2.0,
    DO0: 80,
    T: 37,
    pH: 7.0,
  },
};

const DEFAULTS = {
  mode: "batch",
  tEnd: 48,
  dt: 0.1,
  F: 0.1,
  Sf: 100,
  kla: 5,
  DO_sat: 100,
};

/* -------------------------- UI -------------------------- */
export default function FermentationSimulatorApp() {
  const [preset, setPreset] = useState("Yeast (Saccharomyces)");
  const [mode, setMode] = useState(DEFAULTS.mode);
  const [params, setParams] = useState(() => ({
    ...DEFAULTS,
    ...PRESETS["Yeast (Saccharomyces)"],
  }));

  const update = (patch) => setParams((p) => ({ ...p, ...patch }));
  const loadPreset = (name) => {
    const p = PRESETS[name];
    setPreset(name);
    setParams((prev) => ({ ...prev, ...p }));
  };

  const simData = useMemo(() => simulate({ ...params, mode }), [params, mode]);

  const downloadCSV = () => {
    const headers = ["t", "X", "S", "P", "V", "DO", "mu"];
    const rows = simData.map((r) => headers.map((h) => r[h]).join(","));
    const csv = [headers.join(","), ...rows].join("\n");
    const blob = new Blob([csv], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = "fermentation_simulation.csv";
    a.click();
    URL.revokeObjectURL(url);
  };

  /* simple inline styles (works without Tailwind) */
  const page = {
    fontFamily: "system-ui, Arial, sans-serif",
    color: "#e5e7eb",
    background: "#0f172a",
    minHeight: "100vh",
  };
  const container = { maxWidth: 1100, margin: "0 auto", padding: "16px" };
  const card = {
    background: "#111827",
    border: "1px solid #1f2937",
    borderRadius: 16,
    boxShadow: "0 1px 8px rgba(0,0,0,0.2)",
  };
  const grid = { display: "grid", gridTemplateColumns: "1fr", gap: 16 };
  const twoCol = {
    display: "grid",
    gridTemplateColumns: "1fr",
    gap: 16,
  };

  return (
    <div style={page}>
      {/* Header */}
      <header style={{ position: "sticky", top: 0, zIndex: 10, borderBottom: "1px solid #1f2937", background: "#0f172aE6", backdropFilter: "blur(4px)" }}>
        <div style={{ ...container, display: "flex", alignItems: "center", justifyContent: "space-between", padding: "12px 16px" }}>
          <motion.h1
            initial={{ opacity: 0, y: -8 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.4 }}
            style={{ fontSize: 28, fontWeight: 700, letterSpacing: 0.3 }}
          >
            Fermentation Simulator
          </motion.h1>
          <div style={{ display: "flex", gap: 8 }}>
            <button
              type="button"
              onClick={downloadCSV}
              style={{
                borderRadius: 12,
                padding: "8px 12px",
                background: "#111827",
                color: "white",
                border: "1px solid #374151",
                cursor: "pointer",
              }}
              aria-label="Export results as CSV"
            >
              Export CSV
            </button>
            <a
              href="https://en.wikipedia.org/wiki/Monod_equation"
              target="_blank"
              rel="noreferrer"
              style={{
                padding: "8px 12px",
                borderRadius: 12,
                border: "1px solid #374151",
                color: "#93c5fd",
                textDecoration: "none",
              }}
            >
              Model
            </a>
          </div>
        </div>
      </header>

      <main style={{ ...container, display: "grid", gap: 16, gridTemplateColumns: "1fr", paddingTop: 24 }}>
        {/* Controls */}
        <section style={card}>
          <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", padding: 16, borderBottom: "1px solid #1f2937" }}>
            <div>
              <div style={{ fontSize: 12, color: "#9ca3af" }}>Preset</div>
              <div style={{ fontWeight: 600 }}>{preset}</div>
            </div>

            <select
              id="preset"
              name="preset"
              aria-label="Preset organism"
              value={preset}
              onChange={(e) => loadPreset(e.target.value)}
              style={{ padding: "6px 8px", borderRadius: 8, border: "1px solid #374151", background: "#0b1220", color: "#e5e7eb" }}
            >
              {Object.keys(PRESETS).map((k) => (
                <option key={k} value={k}>
                  {k}
                </option>
              ))}
            </select>
          </div>

          <div style={{ padding: 16, ...grid }}>
            <LabeledSelect
              label="Mode"
              id="mode"
              name="mode"
              value={mode}
              onChange={(v) => setMode(v)}
              options={[
                { value: "batch", label: "Batch" },
                { value: "fed-batch", label: "Fed-batch" },
                { value: "chemostat", label: "Chemostat" },
              ]}
            />

            <div style={twoCol}>
              <NumberInput label="Duration (h)" value={params.tEnd} onChange={(v) => update({ tEnd: v })} min={1} max={240} step={1} />
              <NumberInput label="Time step (h)" value={params.dt} onChange={(v) => update({ dt: v })} min={0.01} max={1} step={0.01} />
            </div>

            <h3 style={{ marginTop: 8 }}>Initial conditions</h3>
            <div style={twoCol}>
              <NumberInput label="Biomass X (g/L)" value={params.X0} onChange={(v) => update({ X0: v })} min={0} step={0.1} />
              <NumberInput label="Substrate S (g/L)" value={params.S0} onChange={(v) => update({ S0: v })} min={0} step={0.1} />
              <NumberInput label="Product P (g/L)" value={params.P0} onChange={(v) => update({ P0: v })} min={0} step={0.1} />
              <NumberInput label="Volume V (L)" value={params.V0} onChange={(v) => update({ V0: v })} min={0.01} step={0.1} />
              <NumberInput label="DO (% sat)" value={params.DO0} onChange={(v) => update({ DO0: v })} min={0} max={100} step={1} />
            </div>

            {mode !== "batch" && (
              <>
                <h3 style={{ marginTop: 8 }}>Feed</h3>
                <div style={twoCol}>
                  <NumberInput label="Feed rate F (L/h)" value={params.F} onChange={(v) => update({ F: v })} min={0} step={0.01} />
                  <NumberInput label="Feed substrate Sf (g/L)" value={params.Sf} onChange={(v) => update({ Sf: v })} min={0} step={1} />
                </div>
              </>
            )}

            <h3 style={{ marginTop: 8 }}>Kinetics</h3>
            <div style={twoCol}>
              <NumberInput label="μmax (1/h)" value={params.umax} onChange={(v) => update({ umax: v })} min={0} step={0.01} />
              <NumberInput label="Ks (g/L)" value={params.Ks} onChange={(v) => update({ Ks: v })} min={0} step={0.01} />
              <NumberInput label="Yx/s (g/g)" value={params.Yxs} onChange={(v) => update({ Yxs: v })} min={0.01} step={0.01} />
              <NumberInput label="Yp/x (g/g)" value={params.Yps} onChange={(v) => update({ Yps: v })} min={0} step={0.01} />
              <NumberInput label="Maintenance m (g/g/h)" value={params.m} onChange={(v) => update({ m: v })} min={0} step={0.001} />
              <NumberInput label="Decay kd (1/h)" value={params.kd} onChange={(v) => update({ kd: v })} min={0} step={0.001} />
              <NumberInput label="Prod decay kdp (1/h)" value={params.kdp} onChange={(v) => update({ kdp: v })} min={0} step={0.001} />
            </div>

            <h3 style={{ marginTop: 8 }}>Environment</h3>
            <div style={twoCol}>
              <NumberInput label="Temp T (°C)" value={params.T} onChange={(v) => update({ T: v })} min={0} max={90} step={0.5} />
              <NumberInput label="pH" value={params.pH} onChange={(v) => update({ pH: v })} min={0} max={14} step={0.1} />
              <NumberInput label="T opt (°C)" value={params.Topt} onChange={(v) => update({ Topt: v })} step={0.5} />
              <NumberInput label="T width (°C)" value={params.Twidth} onChange={(v) => update({ Twidth: v })} step={0.5} />
              <NumberInput label="pH opt" value={params.pHopt} onChange={(v) => update({ pHopt: v })} step={0.1} />
              <NumberInput label="pH width" value={params.pHwidth} onChange={(v) => update({ pHwidth: v })} step={0.1} />
              <NumberInput label="Kdo (%sat)" value={params.Kdo} onChange={(v) => update({ Kdo: v })} step={0.5} />
            </div>

            <h3 style={{ marginTop: 8 }}>Aeration</h3>
            <div style={twoCol}>
              <NumberInput label="kLa (1/h)" value={params.kla} onChange={(v) => update({ kla: v })} min={0} step={0.1} />
              <NumberInput label="DO sat (%)" value={params.DO_sat} onChange={(v) => update({ DO_sat: v })} min={0} max={100} step={1} />
            </div>

            <div style={{ background: "#0b1220", border: "1px solid #1f2937", borderRadius: 12, padding: 16, color: "#94a3b8" }}>
              <p style={{ fontWeight: 600, marginBottom: 8 }}>Notes</p>
              <ul>
                <li>Model: Monod kinetics with environmental penalties (T, pH, DO).</li>
                <li>Modes: Batch, Fed-batch (increasing volume), Chemostat (constant feed dilution).</li>
                <li>Export: CSV includes time and all state variables.</li>
              </ul>
            </div>
          </div>
        </section>

        {/* Charts */}
        <section style={{ ...card, padding: 16 }}>
          <h2 style={{ fontSize: 18, fontWeight: 700, marginBottom: 12 }}>Profiles</h2>
          <div style={{ display: "grid", gap: 16 }}>
            <Chart title="Biomass X (g/L)" data={simData} lines={[{ dataKey: "X" }]} />
            <Chart title="Substrate S (g/L)" data={simData} lines={[{ dataKey: "S" }]} />
            <Chart title="Product P (g/L)" data={simData} lines={[{ dataKey: "P" }]} />
            <Chart title="Dissolved Oxygen (% sat)" data={simData} lines={[{ dataKey: "DO" }]} />
            <Chart title="Volume (L)" data={simData} lines={[{ dataKey: "V" }]} />
            <Chart title="Growth rate μ (1/h)" data={simData} lines={[{ dataKey: "mu" }]} />
          </div>
        </section>

        <footer style={{ fontSize: 12, color: "#94a3b8", paddingBottom: 24 }}>
          Built with Monod-style kinetics; for research &amp; teaching use only.
        </footer>
      </main>
    </div>
  );
}

/* --------------------- Small UI helpers --------------------- */
function Labeled({ label, id, children }) {
  return (
    <label htmlFor={id} style={{ display: "flex", flexDirection: "column", gap: 6, fontSize: 14 }}>
      <span style={{ color: "#94a3b8" }}>{label}</span>
      {children}
    </label>
  );
}

function NumberInput({ label, value, onChange, min, max, step = 0.1, id, name }) {
  const autoId = useId();
  const inputId = id || autoId;
  const inputName = name || inputId;

  return (
    <Labeled label={label} id={inputId}>
      <input
        id={inputId}
        name={inputName}
        type="number"
        value={value}
        onChange={(e) => onChange(Number(e.target.value))}
        min={min}
        max={max}
        step={step}
        aria-label={label}
        style={{
          padding: "6px 8px",
          borderRadius: 8,
          border: "1px solid #374151",
          background: "#0b1220",
          color: "#e5e7eb",
        }}
      />
    </Labeled>
  );
}

function LabeledSelect({ label, id, name, value, onChange, options }) {
  const autoId = useId();
  const selectId = id || autoId;
  const selectName = name || selectId;

  return (
    <Labeled label={label} id={selectId}>
      <select
        id={selectId}
        name={selectName}
        aria-label={label}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        style={{ padding: "6px 8px", borderRadius: 8, border: "1px solid #374151", background: "#0b1220", color: "#e5e7eb" }}
      >
        {options.map((opt) => (
          <option key={opt.value} value={opt.value}>
            {opt.label}
          </option>
        ))}
      </select>
    </Labeled>
  );
}

function Chart({ title, data, lines }) {
  return (
    <div style={{ height: 260, width: "100%" }}>
      <div style={{ marginBottom: 8, fontSize: 14, fontWeight: 600 }}>{title}</div>
      <ResponsiveContainer width="100%" height="100%">
        <LineChart data={data} margin={{ top: 5, right: 20, left: 0, bottom: 5 }}>
          <CartesianGrid strokeDasharray="3 3" />
          <XAxis dataKey="t" label={{ value: "Time (h)", position: "insideBottomRight", offset: -5 }} />
          <YAxis />
          <Tooltip />
          <Legend />
          {lines.map((ln, idx) => (
            <Line key={idx} type="monotone" dataKey={ln.dataKey} dot={false} strokeWidth={2} />
          ))}
        </LineChart>
      </ResponsiveContainer>
    </div>
  );
}
