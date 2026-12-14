/**
 * FDI odontogram. Each tooth is a 5-part square: O (centre), B/L (top/bottom), M/D (sides).
 * Upper teeth: buccal on top. Lower teeth: buccal at the bottom. Mesial faces the midline.
 */
import { useMemo, useState } from "react";
import { Button, Icon, Input, Segmented, useIsPhone } from "../../ui";
import type { Condition, Surface, ToothChange, ToothRecord } from "./types";

export const ADULT_ROWS: number[][] = [
  [18, 17, 16, 15, 14, 13, 12, 11, 21, 22, 23, 24, 25, 26, 27, 28],
  [48, 47, 46, 45, 44, 43, 42, 41, 31, 32, 33, 34, 35, 36, 37, 38],
];
export const CHILD_ROWS: number[][] = [
  [55, 54, 53, 52, 51, 61, 62, 63, 64, 65],
  [85, 84, 83, 82, 81, 71, 72, 73, 74, 75],
];

export const CONDITION_INFO: Record<Condition, { label: string; color: string; code: string; surface: boolean }> = {
  caries: { label: "Caries", color: "#e0453a", code: "C", surface: true },
  filled: { label: "Filled", color: "#2f6fdb", code: "F", surface: true },
  sealant: { label: "Sealant", color: "#2fa36b", code: "S", surface: true },
  crown: { label: "Crown", color: "#d69400", code: "Cr", surface: false },
  root_canal: { label: "Root canal", color: "#8a4fd8", code: "RC", surface: false },
  missing: { label: "Missing", color: "#9aa8aa", code: "M", surface: false },
  for_extraction: { label: "For extraction", color: "#e0453a", code: "X", surface: false },
  extracted: { label: "Extracted", color: "#7f8f91", code: "Ex", surface: false },
  implant: { label: "Implant", color: "#0f9488", code: "Imp", surface: false },
  bridge: { label: "Bridge", color: "#b26a00", code: "Br", surface: false },
  healthy: { label: "Healthy", color: "var(--surface)", code: "", surface: true },
};
export const CONDITION_ORDER: Condition[] = [
  "caries", "filled", "sealant", "crown", "root_canal", "missing", "for_extraction", "extracted", "implant", "bridge", "healthy",
];
export const SURFACE_LABEL: Record<Surface, string> = { M: "Mesial", O: "Occlusal", D: "Distal", B: "Buccal", L: "Lingual" };

export function conditionLabel(c: string): string {
  return CONDITION_INFO[c as Condition]?.label ?? c;
}

export function isChildTooth(t: number) {
  return Math.floor(t / 10) >= 5;
}

/** Map key: "16:O" or "16:W" (whole tooth). Only non-healthy conditions are kept. */
export type ChartState = Map<string, Condition>;

export function buildState(records: Pick<ToothRecord, "tooth" | "surface" | "condition">[], pending: ToothChange[] = []): ChartState {
  const m: ChartState = new Map();
  for (const r of records) if (r.condition !== "healthy") m.set(`${r.tooth}:${r.surface ?? "W"}`, r.condition);
  for (const c of pending) {
    if (c.surface === null && c.condition === "healthy") {
      for (const k of [...m.keys()]) if (k.startsWith(`${c.tooth}:`)) m.delete(k);
      continue;
    }
    const key = `${c.tooth}:${c.surface ?? "W"}`;
    if (c.condition === "healthy") m.delete(key); else m.set(key, c.condition);
  }
  return m;
}

const S = 40; // tooth size
const GAP = 6;
const MID = 18; // extra gap at the midline
const LABEL = 18;
const CODE = 16;
const ARCH_GAP = 14; // between upper and lower arch
const SIDE = 18; // side label row above each half (split view)
const HALF_GAP = 16; // between the two halves (split view)

function regionPolys(x: number, y: number) {
  const i = S * 0.3;
  const a = [x, y], b = [x + S, y], c = [x + S, y + S], d = [x, y + S];
  const ia = [x + i, y + i], ib = [x + S - i, y + i], ic = [x + S - i, y + S - i], id = [x + i, y + S - i];
  const pts = (...p: number[][]) => p.map((q) => q.join(",")).join(" ");
  return {
    top: pts(a, b, ib, ia),
    right: pts(b, c, ic, ib),
    bottom: pts(c, d, id, ic),
    left: pts(d, a, ia, id),
    center: pts(ia, ib, ic, id),
  };
}

function surfaceFor(tooth: number, region: "top" | "right" | "bottom" | "left" | "center"): Surface {
  const q = Math.floor(tooth / 10);
  const upper = q === 1 || q === 2 || q === 5 || q === 6;
  const viewerLeft = q === 1 || q === 4 || q === 5 || q === 8;
  if (region === "center") return "O";
  if (region === "top") return upper ? "B" : "L";
  if (region === "bottom") return upper ? "L" : "B";
  if (region === "right") return viewerLeft ? "M" : "D";
  return viewerLeft ? "D" : "M";
}

/**
 * Desktop: one block, both arches, full width. Phone: two blocks stacked (patient's right side, then left side),
 * so each tooth stays big enough to tap. The SVG scales to the container width.
 */
export function ToothChart({
  rows, state, selected, selectedSurfaces, pendingTeeth, onPick, compact,
}: {
  rows: number[][];
  state: ChartState;
  selected?: number | null;
  selectedSurfaces?: Set<Surface | "W">;
  pendingTeeth?: Set<number>;
  onPick?: (tooth: number, surface: Surface | null) => void;
  compact?: boolean;
}) {
  const phone = useIsPhone();
  const split = phone;
  const full = rows[0].length;
  const blocks = split ? [rows.map((r) => r.slice(0, full / 2)), rows.map((r) => r.slice(full / 2))] : [rows];
  const per = blocks[0][0].length;
  const width = per * (S + GAP) - GAP + (split ? 0 : MID);
  const rowH = LABEL + S + CODE;
  const top = split ? SIDE : 0;
  const blockH = top + rows.length * rowH + ARCH_GAP;
  const height = blocks.length * blockH + (blocks.length - 1) * HALF_GAP;
  const click = onPick !== undefined;
  const maxW = split ? Math.round((width + 8) * 1.25) : Math.min(width + 8, 900);
  const guide = { stroke: "var(--tooth-guide)" };
  return (
    <svg
      className="odonto"
      viewBox={`-4 -4 ${width + 8} ${height + 8}`}
      width="100%"
      style={compact ? undefined : { maxWidth: maxW }}
      role="img"
      aria-label="Tooth chart"
    >
      {blocks.map((block, bi) => {
        const oy = bi * (blockH + HALF_GAP);
        return (
          <g key={bi}>
            {split && <text x={0} y={oy + 12} className="tside">{bi === 0 ? "Right side" : "Left side"}</text>}
            {!split && <line x1={width / 2} x2={width / 2} y1={oy} y2={oy + blockH - ARCH_GAP} style={guide} strokeDasharray="3 4" />}
            <line x1={0} x2={width} y1={oy + top + rowH + ARCH_GAP / 2} y2={oy + top + rowH + ARCH_GAP / 2} style={guide} strokeDasharray="3 4" />
            {block.map((row, ri) =>
              row.map((tooth, ti) => {
                const x = ti * (S + GAP) + (!split && ti >= per / 2 ? MID : 0);
                const upper = ri === 0;
                const y = oy + top + ri * (rowH + ARCH_GAP) + (upper ? LABEL : CODE);
                const polys = regionPolys(x, y);
                const whole = state.get(`${tooth}:W`);
                const info = whole ? CONDITION_INFO[whole] : null;
                const isSel = selected === tooth;
                const gone = whole === "missing" || whole === "extracted";
                const fillFor = (region: keyof typeof polys) => {
                  const surf = surfaceFor(tooth, region);
                  const c = state.get(`${tooth}:${surf}`) ?? (whole && CONDITION_INFO[whole].surface ? whole : undefined);
                  if (c) return CONDITION_INFO[c].color;
                  return gone ? "var(--tooth-gone)" : "var(--tooth-fill)";
                };
                const surfSel = (region: keyof typeof polys) =>
                  isSel && selectedSurfaces?.has(surfaceFor(tooth, region));
                const numY = upper ? y - 5 : y + S + 13;
                const codeY = upper ? y + S + 13 : y - 5;
                return (
                  <g key={tooth} className={click ? "tooth click" : "tooth"} data-tooth={tooth}>
                    <text x={x + S / 2} y={numY} textAnchor="middle" className={`tnum${isSel ? " sel" : ""}`}>{tooth}</text>
                    {(["top", "right", "bottom", "left", "center"] as const).map((r) => (
                      <polygon
                        key={r}
                        points={polys[r]}
                        style={{ fill: fillFor(r), stroke: surfSel(r) ? "var(--teal-strong)" : "var(--tooth-line)" }}
                        strokeWidth={surfSel(r) ? 2.2 : 1}
                        opacity={gone ? 0.7 : 1}
                        onClick={click ? (e) => { e.stopPropagation(); onPick!(tooth, surfaceFor(tooth, r)); } : undefined}
                      >
                        <title>{`${tooth} ${SURFACE_LABEL[surfaceFor(tooth, r)]}${state.get(`${tooth}:${surfaceFor(tooth, r)}`) ? `: ${conditionLabel(state.get(`${tooth}:${surfaceFor(tooth, r)}`)!)}` : ""}`}</title>
                      </polygon>
                    ))}
                    {isSel && selectedSurfaces?.has("W") && (
                      <rect x={x - 3} y={y - 3} width={S + 6} height={S + 6} rx={4} fill="none" style={{ stroke: "var(--teal-strong)" }} strokeWidth={2.5} />
                    )}
                    {whole === "crown" && <circle cx={x + S / 2} cy={y + S / 2} r={S / 2 + 1} fill="none" stroke={info!.color} strokeWidth={3} pointerEvents="none" />}
                    {whole === "implant" && <rect x={x + 1} y={y + 1} width={S - 2} height={S - 2} fill="none" stroke={info!.color} strokeWidth={3} pointerEvents="none" />}
                    {whole === "bridge" && <line x1={x - GAP / 2} x2={x + S + GAP / 2} y1={upper ? y - 1 : y + S + 1} y2={upper ? y - 1 : y + S + 1} stroke={info!.color} strokeWidth={4} pointerEvents="none" />}
                    {whole === "root_canal" && (
                      <polygon points={`${x + S / 2 - 6},${y + S / 2 - 5} ${x + S / 2 + 6},${y + S / 2 - 5} ${x + S / 2},${y + S / 2 + 7}`} fill={info!.color} pointerEvents="none" />
                    )}
                    {(whole === "missing" || whole === "extracted" || whole === "for_extraction") && (
                      <g stroke={info!.color} strokeWidth={whole === "missing" ? 2 : 3} pointerEvents="none" strokeLinecap="round">
                        <line x1={x + 4} y1={y + 4} x2={x + S - 4} y2={y + S - 4} />
                        <line x1={x + S - 4} y1={y + 4} x2={x + 4} y2={y + S - 4} />
                      </g>
                    )}
                    {info && info.code && (
                      <text x={x + S / 2} y={codeY} textAnchor="middle" className="tcode" fill={info.color}>{info.code}</text>
                    )}
                    {pendingTeeth?.has(tooth) && <circle cx={x + S - 2} cy={upper ? y - 12 : y + S + 12} r={3.5} style={{ fill: "var(--teal)" }} />}
                    {click && (
                      <rect
                        x={x - 2} y={upper ? y - LABEL : y + S} width={S + 4} height={LABEL} fill="transparent"
                        onClick={() => onPick!(tooth, null)}
                      ><title>{`Whole tooth ${tooth}`}</title></rect>
                    )}
                  </g>
                );
              }),
            )}
          </g>
        );
      })}
    </svg>
  );
}

export function Legend() {
  return (
    <div className="odonto-legend">
      {CONDITION_ORDER.filter((c) => c !== "healthy").map((c) => (
        <span key={c}>
          <i style={{ background: CONDITION_INFO[c].color }} />
          {CONDITION_INFO[c].label}
          {CONDITION_INFO[c].code && <b style={{ color: CONDITION_INFO[c].color }}> {CONDITION_INFO[c].code}</b>}
        </span>
      ))}
    </div>
  );
}

export function guessDentition(records: { tooth: number }[], birthday: string | null): "adult" | "child" {
  if (records.length) {
    const child = records.filter((r) => isChildTooth(r.tooth)).length;
    if (child > records.length / 2) return "child";
    if (child === 0) return "adult";
  }
  if (birthday) {
    const age = (Date.now() - new Date(`${birthday}T00:00:00+08:00`).getTime()) / (365.25 * 86_400_000);
    if (age < 7) return "child";
  }
  return "adult";
}

/**
 * Chart editor: pick a tooth, pick surfaces (or whole tooth), pick a condition. Changes are kept as `pending`
 * by the parent until it saves them.
 */
export function ChartEditor({
  records, pending, onChange, birthday,
}: {
  records: ToothRecord[];
  pending: ToothChange[];
  onChange: (next: ToothChange[]) => void;
  birthday: string | null;
}) {
  const [dentition, setDentition] = useState<"adult" | "child">(() => guessDentition(records, birthday));
  const [tooth, setTooth] = useState<number | null>(null);
  const [surfaces, setSurfaces] = useState<Set<Surface | "W">>(new Set());
  const [note, setNote] = useState("");
  const state = useMemo(() => buildState(records, pending), [records, pending]);
  const pendingTeeth = useMemo(() => new Set(pending.map((p) => p.tooth)), [pending]);

  const pick = (t: number, s: Surface | null) => {
    if (t !== tooth) {
      setTooth(t);
      setSurfaces(new Set([s ?? "W"]));
      return;
    }
    const next = new Set(surfaces);
    const key = s ?? "W";
    if (key === "W") { setSurfaces(new Set(["W"])); return; }
    next.delete("W");
    if (next.has(key)) next.delete(key); else next.add(key);
    setSurfaces(next.size ? next : new Set(["W"]));
  };

  const apply = (condition: Condition) => {
    if (tooth === null) return;
    const info = CONDITION_INFO[condition];
    let targets: (Surface | null)[] = [...surfaces].map((s) => (s === "W" ? null : s));
    // Conditions like crown or missing belong to the whole tooth.
    if (!info.surface) targets = [null];
    const add: ToothChange[] = targets.map((s) => ({ tooth, surface: s, condition, note: note.trim() || null }));
    // Replace an earlier pending change for the same spot.
    const keep = pending.filter((p) => !add.some((a) => a.tooth === p.tooth && a.surface === p.surface));
    onChange([...keep, ...add]);
    setNote("");
  };

  const rows = dentition === "adult" ? ADULT_ROWS : CHILD_ROWS;
  const current = tooth === null ? [] : [...state.entries()].filter(([k]) => k.startsWith(`${tooth}:`));
  return (
    <div className="chart-editor">
      <div className="row between" style={{ marginBottom: 10 }}>
        <Segmented<"adult" | "child">
          value={dentition}
          onChange={(v) => { setDentition(v); setTooth(null); }}
          options={[{ value: "adult", label: "Adult" }, { value: "child", label: "Child" }]}
        />
      </div>
      <div className="chart-wrap">
        <ToothChart rows={rows} state={state} selected={tooth} selectedSurfaces={surfaces} pendingTeeth={pendingTeeth} onPick={pick} />
      </div>
      <Legend />
      <div className="tooth-panel">
        {tooth === null ? (
          <p className="muted"><Icon name="tooth" size={18} style={{ verticalAlign: -3 }} /> Tap a tooth.</p>
        ) : (
          <div className="stack" style={{ gap: 12 }}>
            <div className="row wrap">
              <strong style={{ fontSize: 18 }}>Tooth {tooth}</strong>
              <div className="seg" role="group" aria-label="Surfaces">
                {(["M", "O", "D", "B", "L"] as Surface[]).map((s) => (
                  <button key={s} type="button" className={surfaces.has(s) ? "on" : ""} title={SURFACE_LABEL[s]} aria-pressed={surfaces.has(s)} onClick={() => pick(tooth, s)}>{s}</button>
                ))}
                <button type="button" className={surfaces.has("W") ? "on" : ""} aria-pressed={surfaces.has("W")} onClick={() => pick(tooth, null)}>Whole</button>
              </div>
              {current.length > 0 && (
                <span className="small muted">
                  Now: {current.map(([k, c]) => `${k.split(":")[1] === "W" ? "whole" : k.split(":")[1]} ${conditionLabel(c).toLowerCase()}`).join(", ")}
                </span>
              )}
            </div>
            <div className="cond-grid">
              {CONDITION_ORDER.map((c) => (
                <button key={c} type="button" className="cond-btn" onClick={() => apply(c)}>
                  <i style={{ background: CONDITION_INFO[c].color }} />
                  <span>{CONDITION_INFO[c].label}</span>
                  {!CONDITION_INFO[c].surface && <span className="cond-whole" title="Whole tooth">W</span>}
                </button>
              ))}
            </div>
            <Input placeholder="Note (optional)" value={note} onChange={(e) => setNote(e.target.value)} />
          </div>
        )}
      </div>
      {pending.length > 0 && (
        <div className="pending">
          <div className="row between">
            <strong>Not saved <span className="badge teal num">{pending.length}</span></strong>
            <Button size="sm" variant="ghost" onClick={() => onChange([])}>Clear all</Button>
          </div>
          <ul>
            {pending.map((p, i) => (
              <li key={`${p.tooth}-${p.surface}-${i}`}>
                <span>
                  <b>{p.tooth}</b> {p.surface ? SURFACE_LABEL[p.surface] : "whole tooth"}: {conditionLabel(p.condition)}
                  {p.note && <span className="muted"> — {p.note}</span>}
                </span>
                <button type="button" className="icon-btn" aria-label="Remove" onClick={() => onChange(pending.filter((_, j) => j !== i))}>
                  <Icon name="close" size={14} strokeWidth={2.4} />
                </button>
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}
