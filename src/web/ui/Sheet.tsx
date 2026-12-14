/**
 * Bottom sheet (phone). Slides up from the bottom, follows the finger 1:1 on the grabber/header,
 * closes on a downward flick (momentum projection) and springs back otherwise.
 * Scrim dims with the sheet position. Esc and scrim tap close it.
 */
import { useCallback, useEffect, useLayoutEffect, useRef, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { project, rubberband, spring, VelocityTracker } from "./motion";

export function Sheet({ title, onClose, children, footer, label }: {
  title?: ReactNode;
  onClose: () => void;
  children: ReactNode;
  footer?: ReactNode;
  /** Accessible name when title is not a string. */
  label?: string;
}) {
  const panel = useRef<HTMLDivElement>(null);
  const scrim = useRef<HTMLDivElement>(null);
  const y = useRef(0);
  const stop = useRef<() => void>(() => {});
  const closing = useRef(false);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  const height = () => panel.current?.offsetHeight ?? 600;
  const paint = (v: number) => {
    y.current = v;
    if (panel.current) panel.current.style.transform = `translate3d(0, ${v}px, 0)`;
    if (scrim.current) scrim.current.style.opacity = String(Math.max(0, 1 - v / height()));
  };

  const animateTo = useCallback((to: number, velocity = 0, done?: () => void, damping = 1) => {
    stop.current();
    stop.current = spring({ from: y.current, to, velocity, damping, response: 0.32, onUpdate: paint, onDone: done });
  }, []);

  const close = useCallback((velocity = 0) => {
    if (closing.current) return;
    closing.current = true;
    animateTo(height() + 20, Math.max(velocity, 0), () => onCloseRef.current());
  }, [animateTo]);

  // Enter: start below the screen, spring up.
  useLayoutEffect(() => {
    paint(height());
    animateTo(0);
    const prev = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => { stop.current(); document.body.style.overflow = prev; };
  }, [animateTo]);

  useEffect(() => {
    const h = (e: KeyboardEvent) => e.key === "Escape" && close();
    window.addEventListener("keydown", h);
    return () => window.removeEventListener("keydown", h);
  }, [close]);

  // Drag on the handle area only, so the content can scroll.
  const drag = useRef<{ startY: number; startOffset: number; vt: VelocityTracker; moved: boolean } | null>(null);
  const onDown = (e: React.PointerEvent) => {
    if ((e.target as HTMLElement).closest("button, a, input, select, textarea")) return;
    stop.current();
    closing.current = false;
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    drag.current = { startY: e.clientY, startOffset: y.current, vt: new VelocityTracker(), moved: false };
    drag.current.vt.add(e.clientY);
  };
  const onMove = (e: React.PointerEvent) => {
    const d = drag.current;
    if (!d) return;
    d.vt.add(e.clientY);
    const raw = d.startOffset + (e.clientY - d.startY);
    if (Math.abs(e.clientY - d.startY) > 4) d.moved = true;
    paint(raw < 0 ? rubberband(raw, height()) : raw);
  };
  const onUp = () => {
    const d = drag.current;
    if (!d) return;
    drag.current = null;
    const v = d.vt.velocity();
    const end = y.current + project(v);
    if (end > height() * 0.45 || v > 900) close(v);
    else animateTo(0, v, undefined, v < -300 ? 0.8 : 1);
  };

  return createPortal(
    <div className="sheet-root">
      <div ref={scrim} className="sheet-scrim" onClick={() => close()} />
      <div
        ref={panel}
        className="sheet"
        role="dialog"
        aria-modal="true"
        aria-label={label ?? (typeof title === "string" ? title : undefined)}
      >
        <div className="sheet-grab" onPointerDown={onDown} onPointerMove={onMove} onPointerUp={onUp} onPointerCancel={onUp}>
          <div className="sheet-handle" />
          {title && (
            <div className="sheet-head">
              {typeof title === "string" ? <h2>{title}</h2> : title}
              <button className="icon-btn" aria-label="Close" onClick={() => close()}>
                <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round"><path d="M6 6l12 12M18 6 6 18" /></svg>
              </button>
            </div>
          )}
        </div>
        <div className="sheet-body">{children}</div>
        {footer && <div className="sheet-foot">{footer}</div>}
      </div>
    </div>,
    document.body,
  );
}
