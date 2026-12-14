/**
 * Small spring engine (Apple style: damping ratio + response), velocity-aware and interruptible.
 * No library. Animate transform/opacity only.
 */
import { useEffect, useState } from "react";

export const prefersReducedMotion = () =>
  typeof window !== "undefined" && window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;

export interface SpringOpts {
  from: number;
  to: number;
  /** Start velocity in units per second (hand off the finger's speed here). */
  velocity?: number;
  /** 1 = no bounce. 0.8 = small bounce (use only after a flick). */
  damping?: number;
  /** Seconds. Lower = faster. Not a duration. */
  response?: number;
  onUpdate: (v: number) => void;
  onDone?: () => void;
}

/** Runs a spring. Returns a stop function. */
export function spring({ from, to, velocity = 0, damping = 1, response = 0.35, onUpdate, onDone }: SpringOpts): () => void {
  if (prefersReducedMotion()) {
    onUpdate(to);
    onDone?.();
    return () => {};
  }
  const k = Math.pow((2 * Math.PI) / response, 2);
  const c = (4 * Math.PI * damping) / response;
  let x = from - to;
  let v = velocity;
  let last = performance.now();
  let raf = 0;
  let stopped = false;
  const step = (now: number) => {
    if (stopped) return;
    let dt = Math.min(0.064, (now - last) / 1000);
    last = now;
    while (dt > 0) {
      const h = Math.min(dt, 1 / 240);
      const a = -k * x - c * v;
      v += a * h;
      x += v * h;
      dt -= h;
    }
    if (Math.abs(x) < 0.25 && Math.abs(v) < 2) {
      onUpdate(to);
      onDone?.();
      return;
    }
    onUpdate(to + x);
    raf = requestAnimationFrame(step);
  };
  raf = requestAnimationFrame(step);
  return () => {
    stopped = true;
    cancelAnimationFrame(raf);
  };
}

/** Apple's momentum projection: where a flick would come to rest. Velocity in px/s. */
export function project(velocity: number, decelerationRate = 0.998) {
  return ((velocity / 1000) * decelerationRate) / (1 - decelerationRate);
}

/** Soft resistance past a boundary. */
export function rubberband(overshoot: number, dimension: number, constant = 0.55) {
  return (overshoot * dimension * constant) / (dimension + constant * Math.abs(overshoot));
}

/** Tracks pointer samples and gives release velocity (px/s). */
export class VelocityTracker {
  private s: { t: number; y: number }[] = [];
  add(y: number) {
    const t = performance.now();
    this.s.push({ t, y });
    while (this.s.length > 1 && t - this.s[0].t > 100) this.s.shift();
  }
  velocity() {
    if (this.s.length < 2) return 0;
    const a = this.s[0], b = this.s[this.s.length - 1];
    const dt = (b.t - a.t) / 1000;
    return dt > 0 ? (b.y - a.y) / dt : 0;
  }
  reset() { this.s = []; }
}

export const PHONE_QUERY = "(max-width: 760px)";

/** True on phone-width screens. Updates on resize/rotate. */
export function useIsPhone() {
  const get = () => typeof window !== "undefined" && window.matchMedia(PHONE_QUERY).matches;
  const [phone, setPhone] = useState(get);
  useEffect(() => {
    const mq = window.matchMedia(PHONE_QUERY);
    const h = () => setPhone(mq.matches);
    mq.addEventListener("change", h);
    return () => mq.removeEventListener("change", h);
  }, []);
  return phone;
}

/** Short tap on supported Android phones. iPhone Safari has no vibration API: no-op there. */
export function haptic(ms = 8) {
  try { navigator.vibrate?.(ms); } catch { /* not supported */ }
}
