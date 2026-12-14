import { useEffect, useState, type ReactNode } from "react";
import { Link, NavLink, Navigate, Route, Routes, useLocation, useNavigate } from "react-router-dom";
import { api } from "./api";
import { Button, Empty, Icon, Sheet, ToastProvider, haptic } from "./ui";
import { OfflineBar, forgetDeviceData } from "./ui/pwa";
import { ThemeCycle, ThemeSwitch } from "./ui/theme";
import Login from "./pages/Login";
import Setup from "./pages/Setup";
import Invite from "./pages/Invite";
import { RoleContext, useCan } from "./access";
import type { Area, Role } from "../shared/roles";
import Dashboard from "./pages/Dashboard";
import Settings from "./pages/Settings";
// Feature areas. Each folder is owned by one build session and exports a default <Routes> component.
import PatientsArea from "./pages/patients";
import CalendarArea from "./pages/calendar";
import InventoryArea from "./pages/inventory";
import EmailsArea from "./pages/emails";
import InboxArea from "./pages/inbox";
import LeadsArea from "./pages/leads";
import ChatbotArea from "./pages/chatbot";

export interface AppState {
  hasUser: boolean;
  setupComplete: boolean;
  clinicName: string;
  me: { id: number; email: string; name: string; role: Role } | null;
}

export default function App() {
  const [state, setState] = useState<AppState | null>(null);
  const [failed, setFailed] = useState(false);
  const loc = useLocation();
  const nav = useNavigate();
  const load = () => api.get<AppState>("/state").then((s) => { setState(s); setFailed(false); }).catch(() => { setState(null); setFailed(true); });
  useEffect(() => {
    load();
    const h = () => { forgetDeviceData(); load(); };
    window.addEventListener("toothful:logged-out", h);
    return () => window.removeEventListener("toothful:logged-out", h);
  }, []);

  // Name under the iPhone home-screen icon = clinic name.
  useEffect(() => {
    const name = state?.clinicName?.trim();
    if (name) document.querySelector('meta[name="apple-mobile-web-app-title"]')?.setAttribute("content", name);
  }, [state?.clinicName]);

  if (loc.pathname === "/invite") return <Invite onDone={() => { nav("/", { replace: true }); load(); }} />;
  if (!state && failed) {
    return (
      <div className="auth-wrap">
        <Empty title="No signal" icon="wifiOff">
          <Button variant="primary" onClick={load} style={{ marginTop: 14 }}>Try again</Button>
        </Empty>
      </div>
    );
  }
  if (!state) return <div className="auth-wrap"><span className="spinner" style={{ color: "var(--teal)" }} aria-label="Loading" /></div>;

  return (
    <ToastProvider>
      {!state.hasUser ? (
        <Setup state={state} onChange={load} />
      ) : !state.me ? (
        <Login onLogin={load} />
      ) : !state.setupComplete ? (
        <Setup state={state} onChange={load} />
      ) : (
        <RoleContext.Provider value={state.me.role}>
        <Shell state={state} onLogout={load}>
          <Routes>
            <Route path="/" element={<Dashboard />} />
            <Route path="/patients/*" element={<PatientsArea />} />
            <Route path="/calendar/*" element={<CalendarArea />} />
            <Route path="/leads/*" element={<Only area="leads"><LeadsArea /></Only>} />
            <Route path="/inbox/*" element={<Only area="inbox"><InboxArea /></Only>} />
            <Route path="/inventory/*" element={<InventoryArea />} />
            <Route path="/emails/*" element={<Only area="owner"><EmailsArea /></Only>} />
            <Route path="/chatbot/*" element={<Only area="owner"><ChatbotArea /></Only>} />
            <Route path="/settings" element={<Settings onChange={load} />} />
            <Route path="*" element={<Navigate to="/" replace />} />
          </Routes>
        </Shell>
        </RoleContext.Provider>
      )}
    </ToastProvider>
  );
}

/** Screens a role cannot open go back to Today. */
function Only({ area, children }: { area: Area; children: ReactNode }) {
  return useCan()(area) ? <>{children}</> : <Navigate to="/" replace />;
}

interface Tab { to: string; label: string; icon: string; badge?: BadgeKey; area?: Area }
const MAIN_TABS: Tab[] = [
  { to: "/", label: "Today", icon: "today" },
  { to: "/calendar", label: "Calendar", icon: "calendar" },
  { to: "/inbox", label: "Inbox", icon: "inbox", badge: "inbox", area: "inbox" },
  { to: "/patients", label: "Patients", icon: "patients" },
];
const MORE_TABS: Tab[] = [
  { to: "/leads", label: "Leads", icon: "leads", badge: "leads", area: "leads" },
  { to: "/inventory", label: "Stock", icon: "inventory", badge: "inventory" },
  { to: "/emails", label: "Emails", icon: "emails", area: "owner" },
  { to: "/chatbot", label: "Chatbot", icon: "chatbot", area: "owner" },
  { to: "/settings", label: "Settings", icon: "settings" },
];
type BadgeKey = "inbox" | "leads" | "inventory";

function Shell({ state, onLogout, children }: { state: AppState; onLogout: () => void; children: ReactNode }) {
  const nav = useNavigate();
  const loc = useLocation();
  const allowed = useCan();
  const mainTabs = MAIN_TABS.filter((t) => !t.area || allowed(t.area));
  const moreTabs = MORE_TABS.filter((t) => !t.area || allowed(t.area));
  const [more, setMore] = useState(false);
  const [badges, setBadges] = useState<Record<BadgeKey, number>>({ inbox: 0, leads: 0, inventory: 0 });
  useEffect(() => {
    const get = () => api.get<typeof badges>("/settings/badges").then(setBadges).catch(() => {});
    get();
    const t = setInterval(get, 60_000);
    return () => clearInterval(t);
  }, []);
  // New page: start at the top.
  useEffect(() => { window.scrollTo(0, 0); }, [loc.pathname]);
  const count = (k?: BadgeKey) => (k ? badges[k] : 0);
  const isActive = (to: string) => (to === "/" ? loc.pathname === "/" : loc.pathname.startsWith(to));
  const moreActive = moreTabs.some((t) => isActive(t.to));
  const moreCount = moreTabs.reduce((n, t) => n + count(t.badge), 0);
  const logout = async () => {
    await api.post("/auth/logout").catch(() => {});
    await forgetDeviceData();
    nav("/");
    onLogout();
  };
  const link = (t: Tab) => (
    <NavLink key={t.to} to={t.to} end={t.to === "/"} title={t.label} className={({ isActive }) => `nav-link${isActive ? " active" : ""}`}>
      <Icon name={t.icon} className="nav-ico" />
      <span className="nav-label">{t.label}</span>
      {count(t.badge) > 0 && <span className="count">{count(t.badge)}</span>}
    </NavLink>
  );
  return (
    <div className="shell">
      <aside className="sidebar">
        <div className="brand">
          <img src="/icons/icon-192.png" alt="" />
          <div>
            Toothful
            <small>{state.clinicName || "Your clinic"}</small>
          </div>
        </div>
        {mainTabs.map(link)}
        {moreTabs.slice(0, -1).map(link)}
        <div className="nav-spacer" />
        <ThemeCycle className="nav-link" />
        {link(moreTabs[moreTabs.length - 1])}
        <button className="nav-link" title="Log out" onClick={logout}>
          <Icon name="logout" className="nav-ico" />
          <span className="nav-label">Log out</span>
        </button>
      </aside>
      <div style={{ minWidth: 0 }}>
        <OfflineBar />
        <main className="main">{children}</main>
      </div>

      <nav className="tabbar" aria-label="Main">
        {mainTabs.map((t) => (
          <Link key={t.to} to={t.to} className={`tab-item${isActive(t.to) && !more ? " active" : ""}`} onClick={() => haptic()}>
            <Icon name={t.icon} size={25} />
            {t.label}
            {count(t.badge) > 0 && <span className="count">{count(t.badge)}</span>}
          </Link>
        ))}
        <button className={`tab-item${moreActive || more ? " active" : ""}`} onClick={() => { haptic(); setMore(true); }}>
          <Icon name="more" size={25} />
          More
          {moreCount > 0 && <span className="count">{moreCount}</span>}
        </button>
      </nav>
      {more && (
        <Sheet title={state.clinicName || "Toothful"} onClose={() => setMore(false)}>
          <div className="more-grid">
            {moreTabs.map((t) => (
              <Link key={t.to} to={t.to} className={`more-item${isActive(t.to) ? " active" : ""}`} onClick={() => setMore(false)}>
                <span className="more-ico"><Icon name={t.icon} size={24} /></span>
                {t.label}
                {count(t.badge) > 0 && <span className="count">{count(t.badge)}</span>}
              </Link>
            ))}
            <button className="more-item" onClick={() => { setMore(false); logout(); }}>
              <span className="more-ico" style={{ color: "var(--red)" }}><Icon name="logout" size={24} /></span>
              Log out
            </button>
          </div>
          <div style={{ marginTop: 18 }}><ThemeSwitch full /></div>
        </Sheet>
      )}
    </div>
  );
}
