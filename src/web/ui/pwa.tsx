/** PWA pieces: service worker, signal state, install prompt. */
import { useEffect, useState } from "react";
import { clearOfflineData, isOffline, onOfflineChange } from "../api";
import { Icon } from "./icons";
import { Sheet } from "./Sheet";

export function registerServiceWorker() {
  if (!("serviceWorker" in navigator)) return;
  window.addEventListener("load", () => {
    navigator.serviceWorker.register("/sw.js").catch((e) => console.warn("Service worker not registered", e));
  });
}

/** Removes saved data from the device (log out). */
export async function forgetDeviceData() {
  await clearOfflineData();
  navigator.serviceWorker?.controller?.postMessage({ type: "clear-data" });
}

export function useOffline() {
  const [off, setOff] = useState(isOffline());
  useEffect(() => onOfflineChange(setOff), []);
  return off;
}

export function OfflineBar() {
  const off = useOffline();
  useEffect(() => { document.documentElement.classList.toggle("is-offline", off); }, [off]);
  if (!off) return null;
  return (
    <div className="offline-bar" role="status">
      <Icon name="wifiOff" size={18} /> No signal · View only
    </div>
  );
}

// ---------- install ----------
interface BeforeInstallPromptEvent extends Event { prompt: () => Promise<void>; userChoice: Promise<{ outcome: string }> }

const DISMISS_KEY = "toothful:install-dismissed";
const standalone = () =>
  window.matchMedia("(display-mode: standalone)").matches || (navigator as Navigator & { standalone?: boolean }).standalone === true;
const isIOS = () => /iphone|ipad|ipod/i.test(navigator.userAgent) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
const isPhoneSize = () => window.matchMedia("(max-width: 1100px)").matches;

/** Card on Today: "Add to Home Screen". Android/Chrome uses the system prompt; iPhone gets 2 steps. */
export function InstallCard() {
  const [evt, setEvt] = useState<BeforeInstallPromptEvent | null>(null);
  const [show, setShow] = useState(false);
  const [steps, setSteps] = useState(false);
  useEffect(() => {
    if (standalone() || localStorage.getItem(DISMISS_KEY)) return;
    const h = (e: Event) => { e.preventDefault(); setEvt(e as BeforeInstallPromptEvent); setShow(true); };
    window.addEventListener("beforeinstallprompt", h);
    if (isIOS() && isPhoneSize()) setShow(true);
    const done = () => setShow(false);
    window.addEventListener("appinstalled", done);
    return () => { window.removeEventListener("beforeinstallprompt", h); window.removeEventListener("appinstalled", done); };
  }, []);
  if (!show) return null;
  const dismiss = () => { localStorage.setItem(DISMISS_KEY, "1"); setShow(false); };
  const install = async () => {
    if (evt) {
      await evt.prompt();
      const r = await evt.userChoice;
      if (r.outcome === "accepted") setShow(false);
      setEvt(null);
    } else setSteps(true);
  };
  return (
    <>
      <div className="install-card">
        <img src="/icons/icon-192.png" alt="" />
        <div style={{ flex: 1, minWidth: 0 }}>
          <strong>Add to Home Screen</strong>
          <div className="muted small">Open Toothful like an app.</div>
        </div>
        <button className="btn primary sm" onClick={install}>Add</button>
        <button className="icon-btn" aria-label="Close" onClick={dismiss}><Icon name="close" size={14} strokeWidth={2.6} /></button>
      </div>
      {steps && (
        <Sheet title="Add to Home Screen" onClose={() => setSteps(false)}>
          <div className="install-steps">
            <div className="install-step"><span className="n">1</span> Tap <Icon name="share" /> Share</div>
            <div className="install-step"><span className="n">2</span> Tap <Icon name="addBox" /> Add to Home Screen</div>
            <div className="install-step"><span className="n">3</span> Tap Add</div>
          </div>
        </Sheet>
      )}
    </>
  );
}
