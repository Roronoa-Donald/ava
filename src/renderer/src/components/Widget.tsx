import { useCallback, useEffect, useRef, useState, type PointerEvent } from "react";
import type { HealthIssue, Presence } from "@shared/types";
import Hologram from "@/components/Hologram";

/** Held this long without moving: push-to-talk instead of a click. */
const HOLD_MS = 320;
/** Moved this far (px) while pressed: a drag. */
const DRAG_PX = 5;

type Press = { x: number; y: number; mode: "press" | "hold" | "drag"; timer: number };

/**
 * Ava on the desktop: only her hologram, on a transparent window. Tap opens the
 * main window, press and hold talks to her, drag moves her, right-click shows
 * a small menu. What she's doing comes from the main window.
 */
export default function Widget() {
  const [presence, setPresence] = useState<Presence>({ mood: "idle", speaking: false });
  const [issues, setIssues] = useState<HealthIssue[]>([]);
  useEffect(() => window.ava.health.onChange(setIssues), []);
  const worst = issues.some((i) => i.level === "down") ? "down" : issues.length ? "slow" : null;
  const [held, setHeld] = useState(false);
  const level = useRef(-1);
  const press = useRef<Press | null>(null);
  const through = useRef(false);
  const dragFrame = useRef(0);

  useEffect(() => window.ava.widget.onPresence(setPresence), []);
  useEffect(
    () =>
      window.ava.widget.onLevel((v) => {
        level.current = v;
      }),
    [],
  );
  // Released by main (e.g. the recorder stopped): drop the local "held" look.
  useEffect(() => {
    if (presence.mood !== "listening" && !press.current) setHeld(false);
  }, [presence.mood]);

  const getLevel = useCallback(() => level.current, []);
  // She looks at the cursor wherever it is on screen.
  const cursor = useRef<{ x: number; y: number } | null>(null);
  useEffect(
    () =>
      window.ava.window.onCursor((p) => {
        cursor.current = p;
      }),
    [],
  );
  const getLook = useCallback(() => cursor.current, []);

  /** Clicks pass through to the desktop when the pointer isn't on her. */
  const passThrough = (on: boolean) => {
    if (through.current === on) return;
    through.current = on;
    window.ava.widget.passThrough(on);
  };
  const onHer = (e: PointerEvent<HTMLDivElement>) => {
    const r = e.currentTarget.getBoundingClientRect();
    const dx = (e.clientX - (r.left + r.width / 2)) / (r.width * 0.42);
    const dy = (e.clientY - (r.top + r.height * 0.47)) / (r.height * 0.5);
    return dx * dx + dy * dy <= 1;
  };

  const finish = (cancelled: boolean) => {
    const p = press.current;
    press.current = null;
    if (!p) return;
    window.clearTimeout(p.timer);
    cancelAnimationFrame(dragFrame.current);
    if (p.mode === "hold") {
      setHeld(false);
      window.ava.widget.hold(false);
    } else if (p.mode === "drag") window.ava.widget.dragEnd();
    else if (!cancelled) void window.ava.window.show();
  };

  const onPointerDown = (e: PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0) return;
    passThrough(false);
    e.currentTarget.setPointerCapture(e.pointerId);
    const timer = window.setTimeout(() => {
      if (press.current?.mode !== "press") return;
      press.current.mode = "hold";
      setHeld(true);
      window.ava.widget.hold(true);
    }, HOLD_MS);
    press.current = { x: e.screenX, y: e.screenY, mode: "press", timer };
  };

  const onPointerMove = (e: PointerEvent<HTMLDivElement>) => {
    const p = press.current;
    if (!p) return passThrough(!onHer(e));
    if (p.mode === "press" && Math.hypot(e.screenX - p.x, e.screenY - p.y) > DRAG_PX) {
      window.clearTimeout(p.timer);
      p.mode = "drag";
      window.ava.widget.dragStart(e.screenX - p.x, e.screenY - p.y);
    }
    if (p.mode === "drag") {
      cancelAnimationFrame(dragFrame.current);
      dragFrame.current = requestAnimationFrame(() => window.ava.widget.drag());
    }
  };

  const mood = held && presence.mood === "idle" ? "listening" : presence.mood;
  const state = mood === "listening" ? "listening" : mood === "thinking" || mood === "transcribing" ? "thinking" : mood === "speaking" ? "speaking" : "idle";

  return (
    <div
      className={`widget-stage relative h-full w-full touch-none ${state}`}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={() => finish(false)}
      onPointerCancel={() => finish(true)}
      onLostPointerCapture={() => press.current?.mode === "drag" && finish(true)}
      onPointerLeave={() => !press.current && passThrough(false)}
      onContextMenu={(e) => {
        e.preventDefault();
        finish(true);
        passThrough(false);
        window.ava.widget.menu();
      }}
      aria-label={`Ava: click to open, hold to talk, drag to move, right-click for a menu.${issues.map((i) => ` ${i.text}`).join("")}`}
    >
      {/* A soft shade behind her, so the light reads on any wallpaper; gone well before the corners. */}
      <div className="widget-shade pointer-events-none absolute inset-0" />
      <div className="widget-aura pointer-events-none absolute inset-0" />
      {/* Something is slow (amber) or broken (red): right-click says what. */}
      {worst && <div className={`health-dot ${worst} pointer-events-none absolute top-[9%] right-[17%] h-2.5 w-2.5 rounded-full`} />}
      <Hologram
        speaking={presence.speaking}
        getLevel={getLevel}
        getLook={getLook}
        fps={presence.speaking ? 60 : 30}
        exposure={1.7}
        framing="dock"
        className="holo-fade pointer-events-none absolute inset-x-0 top-0 h-[92%] w-full"
      />
      <div className="holo-cone pointer-events-none absolute bottom-[5%] left-1/2 h-[9%] w-[62%] -translate-x-1/2 opacity-70" />
      <div className="widget-emitter holo-emitter pointer-events-none absolute bottom-[4%] left-1/2 h-[3.5%] w-[50%] -translate-x-1/2 rounded-[50%]" />
    </div>
  );
}
