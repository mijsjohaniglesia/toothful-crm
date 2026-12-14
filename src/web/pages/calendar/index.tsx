import { useEffect, useMemo, useRef, useState, type MouseEvent as ReactMouseEvent, type PointerEvent as ReactPointerEvent } from "react";
import { Route, Routes, useSearchParams } from "react-router-dom";
import { Alert, Button, Fab, Icon, PageHeader, Segmented, haptic, spring, useApi, useIsPhone } from "../../ui";
import { project, VelocityTracker } from "../../ui/motion";
import { manilaToday } from "../../format";
import AppointmentModal from "./AppointmentModal";
import {
  addDays, dayHours, dayLabel, dayStartIso, hourLabel, isoDate, isoHhmm, toMin, weekStart,
  STATUS_LABEL, type Appt, type CalConfig, type Status,
} from "./model";
import "./calendar.css";

/** Calendar area. Owned by build session B. */
export default function CalendarArea() {
  return (
    <Routes>
      <Route index element={<CalendarPage />} />
    </Routes>
  );
}

type View = "day" | "week";
const PX_PER_MIN = 1.5; // 90 px per hour
const SLOT_MIN = 30;

type Modal = { kind: "new"; date: string; time: string } | { kind: "edit"; id: number } | null;

const LEGEND: { s: Status; color: string }[] = [
  { s: "booked", color: "var(--blue)" },
  { s: "confirmed", color: "var(--teal)" },
  { s: "done", color: "var(--green)" },
  { s: "no_show", color: "var(--red)" },
  { s: "cancelled", color: "var(--muted)" },
];

function CalendarPage() {
  const phone = useIsPhone();
  const [params, setParams] = useSearchParams();
  // Phone: one day only. Desktop: week by default.
  const view: View = phone || params.get("view") === "day" ? "day" : "week";
  const anchor = /^\d{4}-\d{2}-\d{2}$/.test(params.get("date") ?? "") ? params.get("date")! : manilaToday();
  const [showCancelled, setShowCancelled] = useState(false);
  const [modal, setModal] = useState<Modal>(() => {
    const open = Number(params.get("open"));
    return open ? { kind: "edit", id: open } : null;
  });

  const days = useMemo(() => {
    if (view === "day") return [anchor];
    const start = weekStart(anchor);
    return Array.from({ length: 7 }, (_, i) => addDays(start, i));
  }, [view, anchor]);

  const cfg = useApi<CalConfig>("/appointments/config");
  const from = dayStartIso(days[0]);
  const to = dayStartIso(addDays(days[days.length - 1], 1));
  const list = useApi<{ appointments: Appt[] }>(`/appointments?from=${encodeURIComponent(from)}&to=${encodeURIComponent(to)}`);

  // Keep a live copy of the params so the swipe callback never uses old values.
  const paramsRef = useRef(params);
  paramsRef.current = params;
  const go = (patch: Record<string, string>) => {
    const next = new URLSearchParams(paramsRef.current);
    next.delete("open");
    for (const [k, v] of Object.entries(patch)) next.set(k, v);
    setParams(next, { replace: true });
  };
  const step = view === "day" ? 1 : 7;
  const anchorRef = useRef(anchor);
  anchorRef.current = anchor;
  const swipe = useDaySwipe(phone, (dir) => go({ date: addDays(anchorRef.current, dir) }));

  const title = view === "day"
    ? dayLabel(anchor, phone ? { weekday: "short", month: "short", day: "numeric" } : { weekday: "long", month: "long", day: "numeric", year: "numeric" })
    : `${dayLabel(days[0], { month: "short", day: "numeric" })} – ${dayLabel(days[6], { month: "short", day: "numeric", year: "numeric" })}`;
  const isToday = days.includes(manilaToday());

  const visible = (list.data?.appointments ?? []).filter((a) => showCancelled || a.status !== "cancelled");
  const cancelledCount = (list.data?.appointments ?? []).filter((a) => a.status === "cancelled").length;
  const book = () => setModal({ kind: "new", date: anchor, time: "" });

  return (
    <>
      <PageHeader
        title="Calendar"
        actions={<Button variant="primary" className="hide-phone" onClick={book}><Icon name="plus" size={18} strokeWidth={2.2} />Book</Button>}
      />
      <div className="cal-toolbar">
        <div className="cal-nav">
          <button type="button" className="cal-arrow" aria-label="Previous" onClick={() => go({ date: addDays(anchor, -step) })}>
            <Icon name="back" size={20} strokeWidth={2.2} />
          </button>
          <h2 className="num">{title}</h2>
          <button type="button" className="cal-arrow" aria-label="Next" onClick={() => go({ date: addDays(anchor, step) })}>
            <Icon name="chevron" size={20} strokeWidth={2.2} />
          </button>
        </div>
        <div className="row" style={{ gap: 10 }}>
          <Button size="sm" disabled={isToday} onClick={() => go({ date: manilaToday() })}>Today</Button>
          {!phone && (
            <Segmented<View>
              value={view}
              onChange={(v) => go({ view: v })}
              options={[{ value: "day", label: "Day" }, { value: "week", label: "Week" }]}
            />
          )}
        </div>
      </div>

      {(cfg.error || list.error) && <Alert tone="error">{cfg.error ?? list.error}</Alert>}
      {cfg.data && (
        <div className="cal-swipe">
          <div ref={swipe.ref} {...swipe.handlers}>
            <Grid
              days={days}
              cfg={cfg.data}
              appts={visible}
              onSlot={(date, time) => setModal({ kind: "new", date, time })}
              onAppt={(id) => setModal({ kind: "edit", id })}
            />
          </div>
        </div>
      )}
      <div className="cal-legend">
        {LEGEND.map(({ s, color }) => (
          <span key={s}><span className="dot" style={{ background: color }} />{STATUS_LABEL[s]}</span>
        ))}
        <span><span className="dot amber" />Lunch</span>
        {cancelledCount > 0 && (
          <label className="check small cal-show-cancelled">
            <input type="checkbox" checked={showCancelled} onChange={(e) => setShowCancelled(e.target.checked)} />
            <span>Show cancelled ({cancelledCount})</span>
          </label>
        )}
      </div>

      <Fab label="Book appointment" onClick={book} />

      {modal && cfg.data && (
        <AppointmentModal
          key={modal.kind === "edit" ? `e${modal.id}` : `n${modal.date}${modal.time}`}
          id={modal.kind === "edit" ? modal.id : null}
          initialDate={modal.kind === "new" ? modal.date : undefined}
          initialTime={modal.kind === "new" ? modal.time : undefined}
          config={cfg.data}
          onClose={() => setModal(null)}
          onSaved={() => { setModal(null); list.reload(); }}
        />
      )}
    </>
  );
}

// ---------------- day swipe (phone) ----------------

/**
 * Horizontal swipe on the day grid. Follows the finger 1:1 after a 10 px direction lock
 * (vertical moves stay page scroll). On release: commit when the projected distance passes
 * 30% of the width, else spring back. dir 1 = next day, -1 = previous day.
 */
function useDaySwipe(enabled: boolean, onCommit: (dir: 1 | -1) => void) {
  const ref = useRef<HTMLDivElement>(null);
  const commitRef = useRef(onCommit);
  commitRef.current = onCommit;
  const s = useRef({ id: -1, x0: 0, y0: 0, x: 0, lock: null as null | "x" | "y", dragged: false, stop: () => {} });
  const tracker = useRef(new VelocityTracker());

  const paint = (x: number) => {
    s.current.x = x;
    const el = ref.current;
    if (!el) return;
    el.style.transform = x ? `translate3d(${x}px, 0, 0)` : "";
    el.style.opacity = x ? String(Math.max(0.35, 1 - Math.abs(x) / (el.offsetWidth * 1.6))) : "";
  };
  const settle = (velocity: number) => {
    const st = s.current;
    st.stop = spring({ from: st.x, to: 0, velocity, response: 0.34, onUpdate: paint });
  };

  useEffect(() => () => s.current.stop(), []);
  useEffect(() => {
    if (!enabled) { s.current.stop(); paint(0); }
  }, [enabled]);

  const handlers = enabled ? {
    onPointerDown: (e: ReactPointerEvent<HTMLDivElement>) => {
      if (e.pointerType === "mouse" && e.button !== 0) return;
      const st = s.current;
      st.stop();
      st.id = e.pointerId;
      st.x0 = e.clientX - st.x;
      st.y0 = e.clientY;
      st.lock = st.x !== 0 ? "x" : null; // grab a moving grid: keep it horizontal
      st.dragged = st.x !== 0;
      tracker.current.reset();
      tracker.current.add(e.clientX);
    },
    onPointerMove: (e: ReactPointerEvent<HTMLDivElement>) => {
      const st = s.current;
      if (e.pointerId !== st.id) return;
      const dx = e.clientX - st.x0;
      if (!st.lock) {
        const dy = e.clientY - st.y0;
        if (Math.abs(dx) < 10 && Math.abs(dy) < 10) return;
        st.lock = Math.abs(dx) > Math.abs(dy) ? "x" : "y";
        if (st.lock === "x") {
          st.dragged = true;
          st.x0 = e.clientX; // start from the lock point: no jump
          try { ref.current?.setPointerCapture(e.pointerId); } catch { /* pointer gone */ }
          return;
        }
      }
      if (st.lock !== "x") return;
      tracker.current.add(e.clientX);
      paint(dx);
    },
    onPointerUp: (e: ReactPointerEvent<HTMLDivElement>) => {
      const st = s.current;
      if (e.pointerId !== st.id) return;
      st.id = -1;
      if (st.lock !== "x") return;
      const w = ref.current?.offsetWidth ?? window.innerWidth;
      const v = tracker.current.velocity();
      const end = st.x + project(v);
      if (Math.abs(end) > w * 0.3 && Math.sign(end) === Math.sign(st.x || end)) {
        const dir: 1 | -1 = end < 0 ? 1 : -1;
        st.stop = spring({
          from: st.x, to: -dir * w, velocity: v, response: 0.28, onUpdate: paint,
          onDone: () => {
            haptic();
            commitRef.current(dir);
            paint(dir * w * 0.6);
            st.stop = spring({ from: dir * w * 0.6, to: 0, response: 0.34, onUpdate: paint });
          },
        });
      } else {
        settle(v);
      }
    },
    onPointerCancel: (e: ReactPointerEvent<HTMLDivElement>) => {
      const st = s.current;
      if (e.pointerId !== st.id) return;
      st.id = -1;
      if (st.x !== 0) settle(0);
    },
    // A drag is not a tap: do not open the booking form after a swipe.
    onClickCapture: (e: ReactMouseEvent<HTMLDivElement>) => {
      if (s.current.dragged) {
        e.stopPropagation();
        e.preventDefault();
        s.current.dragged = false;
      }
    },
  } : {};

  return { ref, handlers };
}

// ---------------- grid ----------------

function Grid({ days, cfg, appts, onSlot, onAppt }: {
  days: string[]; cfg: CalConfig; appts: Appt[];
  onSlot: (date: string, time: string) => void; onAppt: (id: number) => void;
}) {
  const { hours } = cfg;
  // Visible range: earliest open to latest close across shown days, widened to hold any appointment.
  let lo = Infinity;
  let hi = -Infinity;
  for (const d of days) {
    const h = dayHours(hours, d);
    if (!h.closed) { lo = Math.min(lo, toMin(h.open)); hi = Math.max(hi, toMin(h.close)); }
  }
  if (!Number.isFinite(lo)) { lo = 9 * 60; hi = 17 * 60; }
  for (const a of appts) {
    const s = toMin(isoHhmm(a.starts_at));
    lo = Math.min(lo, s);
    hi = Math.max(hi, Math.min(24 * 60, s + a.duration_min));
  }
  lo = Math.floor(lo / 60) * 60;
  hi = Math.ceil(hi / 60) * 60;
  const height = (hi - lo) * PX_PER_MIN;
  const cols = `var(--cal-gutter) repeat(${days.length}, minmax(0, 1fr))`;
  const today = manilaToday();

  const [nowMin, setNowMin] = useState(() => toMin(isoHhmm(new Date().toISOString())));
  useEffect(() => {
    const t = setInterval(() => setNowMin(toMin(isoHhmm(new Date().toISOString()))), 60_000);
    return () => clearInterval(t);
  }, []);

  const byDay = new Map<string, Appt[]>();
  for (const a of appts) {
    const d = isoDate(a.starts_at);
    byDay.set(d, [...(byDay.get(d) ?? []), a]);
  }

  const marks: number[] = [];
  for (let m = lo; m <= hi; m += 60) marks.push(m);

  return (
    <div className="cal">
      <div className="cal-head" style={{ gridTemplateColumns: cols }}>
        <div />
        {days.map((d) => {
          const h = dayHours(hours, d);
          return (
            <div key={d} className={d === today ? "today" : ""}>
              {dayLabel(d, { weekday: "short" })} <span className="num">{dayLabel(d, { day: "numeric" })}</span>
              <span className="closed-tag">{h.closed ? "Closed" : `${hourLabel(toMin(h.open))} – ${hourLabel(toMin(h.close))}`}</span>
            </div>
          );
        })}
      </div>
      <div className="cal-body" style={{ gridTemplateColumns: cols }}>
        <div className="cal-times" style={{ height }}>
          {marks.map((m) => m < hi && (
            <div key={m} className="t" style={{ top: (m - lo) * PX_PER_MIN, transform: m === lo ? "translateY(4px)" : undefined }}>{hourLabel(m)}</div>
          ))}
        </div>
        {days.map((d) => (
          <DayColumn
            key={d} date={d} cfg={cfg} lo={lo} hi={hi} height={height}
            appts={byDay.get(d) ?? []} nowMin={d === today ? nowMin : null}
            onSlot={onSlot} onAppt={onAppt}
          />
        ))}
      </div>
    </div>
  );
}

function DayColumn({ date, cfg, lo, hi, height, appts, nowMin, onSlot, onAppt }: {
  date: string; cfg: CalConfig; lo: number; hi: number; height: number; appts: Appt[]; nowMin: number | null;
  onSlot: (date: string, time: string) => void; onAppt: (id: number) => void;
}) {
  const h = dayHours(cfg.hours, date);
  const lunch = cfg.hours.lunch;
  const slots: number[] = [];
  for (let m = lo; m < hi; m += SLOT_MIN) slots.push(m);
  const laid = layoutLanes(appts);

  return (
    <div className={`cal-col${h.closed ? " closed" : ""}`} style={{ height }}>
      {h.closed ? (
        <div className="closed-label">Closed</div>
      ) : (
        slots.map((m) => {
          const off = m < toMin(h.open) || m >= toMin(h.close);
          const hhmm = `${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`;
          return (
            <div
              key={m}
              className={`cal-slot${m % 60 ? " half" : ""}${off ? " off" : ""}`}
              style={{ top: (m - lo) * PX_PER_MIN, height: SLOT_MIN * PX_PER_MIN }}
              title={`Book ${hourLabel(m)}`}
              onClick={() => onSlot(date, hhmm)}
            />
          );
        })
      )}
      {!h.closed && lunch && toMin(lunch.end) > lo && toMin(lunch.start) < hi && (
        <div
          className="cal-lunch"
          style={{ top: (Math.max(lo, toMin(lunch.start)) - lo) * PX_PER_MIN, height: (Math.min(hi, toMin(lunch.end)) - Math.max(lo, toMin(lunch.start))) * PX_PER_MIN }}
        >
          Lunch
        </div>
      )}
      {nowMin !== null && nowMin >= lo && nowMin <= hi && <div className="cal-now" style={{ top: (nowMin - lo) * PX_PER_MIN }} />}
      {laid.map(({ a, lane, lanes }) => {
        const s = toMin(isoHhmm(a.starts_at));
        const w = 100 / lanes;
        const hpx = Math.max(a.duration_min * PX_PER_MIN, 24);
        return (
          <div
            key={a.id}
            className={`cal-appt ${a.status}`}
            style={{ top: (s - lo) * PX_PER_MIN + 1, height: hpx - 2, left: `calc(${lane * w}% + 3px)`, width: `calc(${w}% - 6px)` }}
            title={`${a.first_name} ${a.last_name} · ${hourLabel(s)} · ${a.duration_min} min${a.procedure ? ` · ${a.procedure}` : ""} · ${STATUS_LABEL[a.status]}`}
            onClick={(e) => { e.stopPropagation(); onAppt(a.id); }}
          >
            <div className="who">{a.first_name} {a.last_name}</div>
            {hpx >= 40 && <div className="what">{hourLabel(s)}{a.procedure ? ` · ${a.procedure}` : ""}</div>}
            {hpx >= 58 && a.status !== "booked" && <div className="what">{STATUS_LABEL[a.status]}</div>}
          </div>
        );
      })}
    </div>
  );
}

/** Side-by-side lanes for overlapping appointments within one day. */
function layoutLanes(appts: Appt[]): { a: Appt; lane: number; lanes: number }[] {
  const sorted = [...appts].sort((x, y) => x.starts_at.localeCompare(y.starts_at) || y.duration_min - x.duration_min);
  const out: { a: Appt; lane: number; lanes: number }[] = [];
  let group: { a: Appt; lane: number; lanes: number }[] = [];
  let groupEnd = -1;
  let laneEnds: number[] = [];
  const flush = () => { const n = laneEnds.length; for (const g of group) g.lanes = n; out.push(...group); group = []; laneEnds = []; };
  for (const a of sorted) {
    const s = Date.parse(a.starts_at);
    const e = s + a.duration_min * 60_000;
    if (group.length && s >= groupEnd) flush();
    let lane = laneEnds.findIndex((end) => end <= s);
    if (lane === -1) { lane = laneEnds.length; laneEnds.push(e); } else laneEnds[lane] = e;
    group.push({ a, lane, lanes: 1 });
    groupEnd = Math.max(group.length === 1 ? e : groupEnd, e);
  }
  flush();
  return out;
}
