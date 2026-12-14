import { useState } from "react";
import { useCan } from "../access";
import { Card, PageHeader, Tabs } from "../ui";
import Staff from "./Staff";
import { ClinicForm, EmailForm, MetaForm, OpenAIForm, PasswordForm, SmsForm, useSettings } from "./forms";

type Tab = "clinic" | "staff" | "openai" | "meta" | "sms" | "email" | "account";

export default function Settings({ onChange }: { onChange: () => void }) {
  if (useCan()("owner")) return <OwnerSettings onChange={onChange} />;
  return (
    <>
      <PageHeader title="Settings" />
      <Card title="Change password"><PasswordForm /></Card>
    </>
  );
}

function OwnerSettings({ onChange }: { onChange: () => void }) {
  const { data, reload } = useSettings();
  const [tab, setTab] = useState<Tab>("clinic");
  const saved = () => { reload(); onChange(); };
  return (
    <>
      <PageHeader title="Settings" />
      <Tabs<Tab>
        value={tab}
        onChange={setTab}
        tabs={[
          { value: "clinic", label: "Clinic" },
          { value: "staff", label: "Staff" },
          { value: "openai", label: "OpenAI" },
          { value: "meta", label: "Messenger" },
          { value: "sms", label: "SMS" },
          { value: "email", label: "Email" },
          { value: "account", label: "Login" },
        ]}
      />
      {!data ? <div className="muted"><span className="spinner" style={{ color: "var(--teal)" }} aria-label="Loading" /></div> : (
        <Card>
          {tab === "clinic" && <ClinicForm key="c" data={data} onSaved={saved} />}
          {tab === "staff" && <Staff />}
          {tab === "openai" && <OpenAIForm key="o" data={data} onSaved={saved} />}
          {tab === "meta" && <MetaForm key="m" data={data} onSaved={saved} />}
          {tab === "sms" && <SmsForm key="s" data={data} onSaved={saved} />}
          {tab === "email" && <EmailForm key="e" data={data} onSaved={saved} />}
          {tab === "account" && <PasswordForm />}
        </Card>
      )}
    </>
  );
}
