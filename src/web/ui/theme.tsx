/** Light / dark / auto (follows the device). Saved on this device. */
import { useEffect, useState } from "react";
import { Icon } from "./icons";
import { Segmented } from "./kit";

export type ThemeChoice = "auto" | "light" | "dark";
const KEY = "toothful:theme";

export function getTheme(): ThemeChoice {
  const v = localStorage.getItem(KEY);
  return v === "light" || v === "dark" ? v : "auto";
}

function isDark(choice: ThemeChoice) {
  return choice === "dark" || (choice === "auto" && window.matchMedia("(prefers-color-scheme: dark)").matches);
}

export function applyTheme(choice: ThemeChoice) {
  const root = document.documentElement;
  if (choice === "auto") root.removeAttribute("data-theme");
  else root.setAttribute("data-theme", choice);
  // Phone status bar / browser bar color.
  const color = isDark(choice) ? "#0b1213" : "#f4f7f7";
  document.querySelectorAll('meta[name="theme-color"]').forEach((m) => m.setAttribute("content", color));
}

let current: ThemeChoice = typeof window !== "undefined" ? getTheme() : "auto";
const subs = new Set<(c: ThemeChoice) => void>();
const mq = typeof window !== "undefined" ? window.matchMedia("(prefers-color-scheme: dark)") : null;
mq?.addEventListener("change", () => { if (current === "auto") applyTheme("auto"); });

export function setTheme(choice: ThemeChoice) {
  current = choice;
  if (choice === "auto") localStorage.removeItem(KEY);
  else localStorage.setItem(KEY, choice);
  applyTheme(choice);
  subs.forEach((f) => f(choice));
}

/** Shared state: every switch on screen shows the same choice. */
export function useTheme() {
  const [choice, setChoice] = useState<ThemeChoice>(current);
  useEffect(() => {
    subs.add(setChoice);
    return () => { subs.delete(setChoice); };
  }, []);
  return [choice, setTheme] as const;
}

const ORDER: ThemeChoice[] = ["auto", "light", "dark"];
const LABEL: Record<ThemeChoice, string> = { auto: "Auto", light: "Light", dark: "Dark" };
const ICON: Record<ThemeChoice, string> = { auto: "auto", light: "sun", dark: "moon" };

/** Three-way switch: Auto, Light, Dark. */
export function ThemeSwitch({ full }: { full?: boolean }) {
  const [choice, setChoice] = useTheme();
  return (
    <Segmented
      full={full}
      value={choice}
      onChange={setChoice}
      options={ORDER.map((t) => ({ value: t, label: LABEL[t], icon: ICON[t] }))}
    />
  );
}

/** One button that steps Auto → Light → Dark (desktop sidebar). */
export function ThemeCycle({ className }: { className?: string }) {
  const [choice, setChoice] = useTheme();
  const next = ORDER[(ORDER.indexOf(choice) + 1) % ORDER.length];
  return (
    <button className={className} title={`Theme: ${LABEL[choice]}`} onClick={() => setChoice(next)}>
      <Icon name={ICON[choice]} className="nav-ico" />
      <span className="nav-label">{LABEL[choice]}</span>
    </button>
  );
}
