import { Route, Routes, useLocation, useNavigate } from "react-router-dom";
import { Alert, PageHeader, Tabs, useApi } from "../../ui";
import Automations from "./Automations";
import Promo from "./Promo";
import Log from "./Log";
import type { Summary } from "./shared";

/** Emails area. Owned by build session D. */
export default function EmailsArea() {
  const loc = useLocation();
  const nav = useNavigate();
  const { data: summary } = useApi<Summary>("/emails/summary");
  const tab = loc.pathname.startsWith("/emails/promo") ? "promo" : loc.pathname.startsWith("/emails/log") ? "log" : "auto";
  return (
    <>
      <PageHeader title="Emails" />
      {summary?.mode === "mock" && (
        <div style={{ marginBottom: 16 }}>
          <Alert tone="warn">
            Test mode. Emails go to the log only. To send real emails, add the Resend key and sender in Settings → Email sender.
          </Alert>
        </div>
      )}
      <Tabs
        value={tab}
        onChange={(v) => nav(v === "auto" ? "/emails" : `/emails/${v}`)}
        tabs={[
          { value: "auto", label: "Automatic" },
          { value: "promo", label: "Promo" },
          { value: "log", label: "Sent" },
        ]}
      />
      <Routes>
        <Route index element={<Automations />} />
        <Route path="promo" element={<Promo />} />
        <Route path="log" element={<Log />} />
      </Routes>
    </>
  );
}
