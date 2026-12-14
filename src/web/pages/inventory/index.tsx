import { useEffect, useState } from "react";
import { Link, Route, Routes, useNavigate, useParams, useSearchParams } from "react-router-dom";
import { api } from "../../api";
import { fmtDate, fmtDateTime, fmtPeso, manilaToday } from "../../format";
import { Alert, BackLink, Badge, Button, Card, Cell, CellList, Empty, Fab, Field, Icon, Input, Meter, Modal, PageHeader, Segmented, Select, useApi, useIsPhone, useToast } from "../../ui";

/** Inventory area. Owned by build session C. */
export default function InventoryArea() {
  return (
    <Routes>
      <Route index element={<ItemList />} />
      <Route path=":id" element={<ItemDetail />} />
    </Routes>
  );
}

type Category = "consumable" | "anesthetic" | "instrument" | "lab_material";
const CATEGORY_OPTIONS: { value: Category; label: string }[] = [
  { value: "consumable", label: "Consumable" },
  { value: "anesthetic", label: "Anesthetic" },
  { value: "instrument", label: "Instrument" },
  { value: "lab_material", label: "Lab material" },
];
const categoryLabel = (c: string) => CATEGORY_OPTIONS.find((o) => o.value === c)?.label ?? c;

interface Item {
  id: number; name: string; category: Category; unit: string; quantity: number; reorder_level: number;
  supplier: string | null; cost_per_unit: number | null; expiry_date: string | null; archived: number;
  low: boolean; expiring: boolean; expired: boolean; days_to_expiry: number | null;
}
interface ListData { items: Item[]; totals: { items: number; low: number; expiring: number; alerts: number; value: number }; today: string }
interface Movement { id: number; direction: "in" | "out"; quantity: number; reason: string | null; moved_date: string; created_at: string }

const qty = (n: number) => String(Math.round(n * 1000) / 1000);

function StatusBadges({ item }: { item: Item }) {
  return (
    <span className="row" style={{ gap: 6, flexWrap: "wrap" }}>
      {item.archived ? <Badge>Archived</Badge> : null}
      {item.low && <Badge tone="red">{item.quantity <= 0 ? "Out" : "Low"}</Badge>}
      {item.expired && <Badge tone="red">Expired</Badge>}
      {item.expiring && !item.expired && <Badge tone="amber">{item.days_to_expiry} d left</Badge>}
      {!item.archived && !item.low && !item.expiring && !item.expired && <Badge tone="green">OK</Badge>}
    </span>
  );
}

const CATEGORY_LOOK: Record<string, { icon: string; color: string }> = {
  consumable: { icon: "inventory", color: "var(--teal)" },
  anesthetic: { icon: "plus", color: "var(--blue)" },
  instrument: { icon: "tooth", color: "var(--green)" },
  lab_material: { icon: "addBox", color: "var(--amber)" },
};

function CategoryIcon({ category, size = 40 }: { category: string; size?: number }) {
  const look = CATEGORY_LOOK[category] ?? CATEGORY_LOOK.consumable;
  return (
    <span aria-label={categoryLabel(category)} style={{
      width: size, height: size, borderRadius: 11, display: "flex", alignItems: "center", justifyContent: "center",
      background: `color-mix(in srgb, ${look.color} 15%, transparent)`, color: look.color, flex: "none",
    }}>
      <Icon name={look.icon} size={size * 0.5} />
    </span>
  );
}

/** Red = low or expired. Amber = expires soon. */
function StatusDot({ item }: { item: Item }) {
  if (item.low || item.expired) return <span className="dot red" aria-label={item.expired ? "Expired" : "Low"} />;
  if (item.expiring) return <span className="dot amber" aria-label="Expires soon" />;
  return null;
}

const meterMax = (i: Item) => Math.max(i.reorder_level * 2, i.quantity);

// ---------- list ----------
type Filter = "all" | "low" | "expiring" | "archived";

function ItemList() {
  const [params, setParams] = useSearchParams();
  const showParam = params.get("show") ?? "";
  // Old links use show=alerts. Treat them as "low".
  const filter: Filter = showParam === "archived" ? "archived" : showParam === "low" || showParam === "alerts" ? "low" : showParam === "expiring" ? "expiring" : "all";
  const category = params.get("category") ?? "";
  const [q, setQ] = useState(params.get("q") ?? "");
  const [debounced, setDebounced] = useState(q);
  useEffect(() => { const t = setTimeout(() => setDebounced(q), 250); return () => clearTimeout(t); }, [q]);
  const phone = useIsPhone();

  const serverShow = filter === "archived" ? "archived" : "active";
  const qs = new URLSearchParams({ show: serverShow, ...(category ? { category } : {}), ...(debounced.trim() ? { q: debounced.trim() } : {}) });
  const { data, error, reload } = useApi<ListData>(`/inventory?${qs}`);
  const [editing, setEditing] = useState<Item | "new" | null>(null);
  const [moving, setMoving] = useState<{ item: Item; direction: "in" | "out" } | null>(null);
  const nav = useNavigate();

  const setParam = (k: string, v: string) => {
    const next = new URLSearchParams(params);
    if (v) next.set(k, v); else next.delete(k);
    setParams(next, { replace: true });
  };

  const t = data?.totals;
  const items = (data?.items ?? []).filter((i) =>
    filter === "low" ? i.low : filter === "expiring" ? i.expiring || i.expired : true);
  const countLabel = (label: string, n: number | undefined, tone: string) => (
    <>{label}{n ? <span className="num" style={{ color: tone, fontWeight: 700 }}>{n}</span> : null}</>
  );

  return (
    <>
      <PageHeader
        title="Stock"
        sub={t ? `${t.items} item${t.items === 1 ? "" : "s"} · ${fmtPeso(t.value)}` : undefined}
        actions={<Button variant="primary" className="hide-phone" onClick={() => setEditing("new")}><Icon name="plus" size={18} /> Add item</Button>}
      />
      <div className="stack" style={{ gap: 10, marginBottom: 16 }}>
        <Segmented<Filter>
          full={phone}
          value={filter}
          onChange={(v) => setParam("show", v === "all" ? "" : v)}
          options={[
            { value: "all", label: "All" },
            { value: "low", label: countLabel("Low", t?.low, "var(--red)") },
            { value: "expiring", label: countLabel("Expiring", t?.expiring, "var(--amber)") },
            { value: "archived", label: "Archived" },
          ]}
        />
        <div className="row wrap" style={{ gap: 8 }}>
          <Input style={{ flex: "1 1 220px", width: "auto" }} type="search" placeholder="Search" aria-label="Search name or supplier" value={q}
            onChange={(e) => { setQ(e.target.value); setParam("q", e.target.value); }} />
          <Select
            style={{ flex: "0 1 190px", width: "auto" }}
            aria-label="Category"
            value={category}
            onChange={(e) => setParam("category", e.target.value)}
            options={[{ value: "", label: "All categories" }, ...CATEGORY_OPTIONS]}
          />
        </div>
      </div>
      {error && <div style={{ marginBottom: 16 }}><Alert tone="error">{error}</Alert></div>}
      {!data ? (
        <div className="muted"><span className="spinner" style={{ color: "var(--teal)" }} aria-label="Loading" /></div>
      ) : items.length === 0 ? (
        <Card>
          <Empty icon="inventory" title={filter === "low" ? "No low items" : filter === "expiring" ? "No expiring items" : filter === "archived" ? "No archived items" : q || category ? "No items match" : "No items"}>
            {filter === "all" && !q && !category && <Button variant="primary" onClick={() => setEditing("new")}>Add item</Button>}
          </Empty>
        </Card>
      ) : phone ? (
        <CellList>
          {items.map((i) => (
            <Cell
              key={i.id}
              to={`/inventory/${i.id}`}
              chevron={false}
              leading={<CategoryIcon category={i.category} />}
              title={<span className="row" style={{ gap: 7 }}><span style={{ overflow: "hidden", textOverflow: "ellipsis" }}>{i.name}</span><StatusDot item={i} /></span>}
              sub={
                <span style={{ display: "flex", flexDirection: "column", gap: 5, paddingTop: 4 }}>
                  <Meter value={i.quantity} max={meterMax(i)} warnAt={i.reorder_level} />
                  {(i.expiring || i.expired) && i.expiry_date && (
                    <span style={{ color: i.expired ? "var(--red)" : "var(--amber)", fontSize: 13, fontWeight: 600 }}>
                      {i.expired ? "Expired" : "Exp."} {fmtDate(i.expiry_date)}
                    </span>
                  )}
                </span>
              }
              trailing={
                <span style={{ display: "flex", flexDirection: "column", alignItems: "flex-end", lineHeight: 1.05, minWidth: 52 }}>
                  <span className="num" style={{ fontSize: 24, fontWeight: 750, letterSpacing: "-0.02em", color: i.low ? "var(--red)" : undefined }}>{qty(i.quantity)}</span>
                  <span className="muted" style={{ fontSize: 13 }}>{i.unit}</span>
                </span>
              }
            />
          ))}
        </CellList>
      ) : (
        <Card flush>
          <table className="table">
            <thead>
              <tr>
                <th>Item</th><th style={{ textAlign: "right" }}>On hand</th>
                <th style={{ width: 160 }}>Level</th><th>Expiry</th><th>Status</th><th />
              </tr>
            </thead>
            <tbody>
              {items.map((i) => (
                <tr key={i.id} className="click" onClick={() => nav(`/inventory/${i.id}`)}>
                  <td>
                    <span className="row" style={{ gap: 12 }}>
                      <CategoryIcon category={i.category} size={34} />
                      <span style={{ minWidth: 0 }}>
                        <strong>{i.name}</strong>
                        <div className="muted small">{[categoryLabel(i.category), i.supplier].filter(Boolean).join(" · ")}</div>
                      </span>
                    </span>
                  </td>
                  <td className="num" style={{ textAlign: "right", whiteSpace: "nowrap", color: i.low ? "var(--red)" : undefined, fontWeight: 650 }}>
                    {qty(i.quantity)} <span className="muted" style={{ fontWeight: 500 }}>{i.unit}</span>
                  </td>
                  <td title={`Reorder at ${qty(i.reorder_level)}`}><Meter value={i.quantity} max={meterMax(i)} warnAt={i.reorder_level} /></td>
                  <td style={{ whiteSpace: "nowrap", color: i.expired ? "var(--red)" : i.expiring ? "var(--amber)" : undefined }}>{i.expiry_date ? fmtDate(i.expiry_date) : <span className="muted">—</span>}</td>
                  <td><StatusBadges item={i} /></td>
                  <td style={{ textAlign: "right", whiteSpace: "nowrap" }} onClick={(e) => e.stopPropagation()}>
                    {!i.archived && (
                      <>
                        <Button size="sm" onClick={() => setMoving({ item: i, direction: "in" })}>+ In</Button>{" "}
                        <Button size="sm" onClick={() => setMoving({ item: i, direction: "out" })}>− Out</Button>
                      </>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </Card>
      )}
      {filter !== "archived" && <Fab label="Add item" onClick={() => setEditing("new")} />}
      {editing && (
        <ItemForm item={editing === "new" ? null : editing} onClose={() => setEditing(null)}
          onSaved={(it) => { setEditing(null); if (editing === "new") nav(`/inventory/${it.id}`); else reload(); }} />
      )}
      {moving && <StockForm item={moving.item} direction={moving.direction} onClose={() => setMoving(null)} onSaved={() => { setMoving(null); reload(); }} />}
    </>
  );
}

// ---------- detail ----------
function ItemDetail() {
  const { id } = useParams();
  const { data, error, reload } = useApi<{ item: Item; movements: Movement[] }>(`/inventory/${id}`);
  const [editing, setEditing] = useState(false);
  const [moving, setMoving] = useState<"in" | "out" | null>(null);
  const [busy, setBusy] = useState(false);
  const toast = useToast();

  if (error) return <><PageHeader title="Stock" /><Alert tone="error">{error}</Alert></>;
  if (!data) return <div className="muted"><span className="spinner" style={{ color: "var(--teal)" }} aria-label="Loading" /></div>;
  const { item, movements } = data;

  const archive = async (archived: boolean) => {
    setBusy(true);
    try {
      await api.post(`/inventory/${item.id}/archive`, { archived });
      toast(archived ? "Item archived" : "Item restored");
      reload();
    } catch (e) { toast((e as Error).message); } finally { setBusy(false); }
  };

  const value = item.cost_per_unit !== null ? item.cost_per_unit * Math.max(item.quantity, 0) : null;
  return (
    <>
      <BackLink to="/inventory" label="Stock" />
      <div className="small hide-phone" style={{ marginBottom: 8 }}><Link to="/inventory">← Stock</Link></div>
      <PageHeader
        title={item.name}
        sub={<StatusBadges item={item} />}
        actions={
          item.archived ? (
            <Button busy={busy} onClick={() => archive(false)}>Restore</Button>
          ) : (
            <>
              <Button variant="primary" onClick={() => setMoving("in")}><Icon name="plus" size={18} /> In</Button>
              <Button onClick={() => setMoving("out")} disabled={item.quantity <= 0}>− Out</Button>
              <Button onClick={() => setEditing(true)} aria-label="Edit"><Icon name="edit" size={18} /> Edit</Button>
              <Button variant="ghost" busy={busy} onClick={() => archive(true)}>Archive</Button>
            </>
          )
        }
      />
      <Card>
        <div className="row between" style={{ alignItems: "flex-end", gap: 16, flexWrap: "wrap" }}>
          <div className="fact">
            <span className="v" style={{ fontSize: 40, ...(item.low ? { color: "var(--red)" } : {}) }}>{qty(item.quantity)}</span>
            <span className="k">{item.unit} on hand</span>
          </div>
          <div className="facts">
            <div className="fact"><span className="v">{qty(item.reorder_level)}</span><span className="k">Reorder at</span></div>
            <div className="fact">
              <span className="v" style={{ color: item.expired ? "var(--red)" : item.expiring ? "var(--amber)" : undefined }}>{item.expiry_date ? fmtDate(item.expiry_date) : "—"}</span>
              <span className="k">{item.expired ? "Expired" : "Expiry"}</span>
            </div>
            <div className="fact"><span className="v">{fmtPeso(value)}</span><span className="k">Value</span></div>
          </div>
        </div>
        <div style={{ marginTop: 14 }}><Meter value={item.quantity} max={meterMax(item)} warnAt={item.reorder_level} /></div>
      </Card>
      <div style={{ height: 16 }} />
      <div className="grid-2" style={{ alignItems: "start" }}>
        <Card title="Stock history" flush>
          {movements.length === 0 ? (
            <Empty title="No stock moves" />
          ) : (
            <div className="table-wrap"><table className="table">
              <thead><tr><th>Date</th><th>Move</th><th>Reason</th></tr></thead>
              <tbody>
                {movements.map((m) => (
                  <tr key={m.id}>
                    <td title={`Logged ${fmtDateTime(m.created_at)}`}>{fmtDate(m.moved_date)}</td>
                    <td style={{ whiteSpace: "nowrap" }}>
                      <Badge tone={m.direction === "in" ? "green" : "blue"}>{m.direction === "in" ? "+" : "−"}{qty(m.quantity)} {item.unit}</Badge>
                    </td>
                    <td className="muted">{m.reason ?? ""}</td>
                  </tr>
                ))}
              </tbody>
            </table></div>
          )}
        </Card>
        <Card title="Details">
          <table className="table">
            <tbody>
              <tr><td className="muted">Category</td><td>{categoryLabel(item.category)}</td></tr>
              <tr><td className="muted">Unit</td><td>{item.unit}</td></tr>
              <tr><td className="muted">Supplier</td><td>{item.supplier ?? "—"}</td></tr>
              <tr><td className="muted">Cost per unit</td><td>{fmtPeso(item.cost_per_unit)}</td></tr>
            </tbody>
          </table>
        </Card>
      </div>
      {editing && <ItemForm item={item} onClose={() => setEditing(false)} onSaved={() => { setEditing(false); reload(); }} />}
      {moving && <StockForm item={item} direction={moving} onClose={() => setMoving(null)} onSaved={() => { setMoving(null); reload(); }} />}
    </>
  );
}

// ---------- add / edit item ----------
function ItemForm({ item, onClose, onSaved }: { item: Item | null; onClose: () => void; onSaved: (it: Item) => void }) {
  const [f, setF] = useState({
    name: item?.name ?? "",
    category: item?.category ?? "consumable",
    unit: item?.unit ?? "pc",
    quantity: "",
    reorder_level: item ? qty(item.reorder_level) : "",
    supplier: item?.supplier ?? "",
    cost_per_unit: item?.cost_per_unit != null ? String(item.cost_per_unit) : "",
    expiry_date: item?.expiry_date ?? "",
  });
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const toast = useToast();
  const set = (k: keyof typeof f) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) => setF({ ...f, [k]: e.target.value });

  const save = async () => {
    if (!f.name.trim()) { setError("Enter the item name."); return; }
    setBusy(true); setError(null);
    try {
      const body = { ...f, quantity: f.quantity || 0, reorder_level: f.reorder_level || 0 };
      const r = item ? await api.put<{ item: Item }>(`/inventory/${item.id}`, body) : await api.post<{ item: Item }>("/inventory", body);
      toast(item ? "Saved" : "Item added");
      onSaved(r.item);
    } catch (e) { setError((e as Error).message); setBusy(false); }
  };

  return (
    <Modal title={item ? "Edit item" : "Add item"} onClose={onClose}
      footer={<><Button onClick={onClose}>Cancel</Button><Button variant="primary" busy={busy} onClick={save}>{item ? "Save" : "Add item"}</Button></>}>
      <div className="stack">
        {error && <Alert tone="error">{error}</Alert>}
        <Field label="Item name"><Input autoFocus value={f.name} onChange={set("name")} placeholder="Lidocaine 2% cartridge" /></Field>
        <div className="grid-2">
          <Field label="Category"><Select value={f.category} onChange={set("category")} options={CATEGORY_OPTIONS} /></Field>
          <Field label="Unit" hint="pc, box, ml"><Input value={f.unit} onChange={set("unit")} /></Field>
          {!item && <Field label="Quantity on hand"><Input type="number" min="0" step="any" value={f.quantity} onChange={set("quantity")} placeholder="0" /></Field>}
          <Field label="Reorder level" hint="Alert shows at or below this quantity."><Input type="number" min="0" step="any" value={f.reorder_level} onChange={set("reorder_level")} placeholder="0" /></Field>
          <Field label="Supplier"><Input value={f.supplier} onChange={set("supplier")} /></Field>
          <Field label="Cost per unit (₱)"><Input type="number" min="0" step="any" value={f.cost_per_unit} onChange={set("cost_per_unit")} /></Field>
          <Field label="Expiry date" hint="Leave empty if no expiry."><Input type="date" value={f.expiry_date} onChange={set("expiry_date")} /></Field>
        </div>
        {item && <div className="muted small">To change the quantity, use In or Out.</div>}
      </div>
    </Modal>
  );
}

// ---------- stock in / out ----------
const REASONS = {
  in: ["Delivery received", "Returned to stock", "Count correction"],
  out: ["Used in treatment", "Expired, thrown away", "Damaged", "Count correction"],
};

function StockForm({ item, direction, onClose, onSaved }: { item: Item; direction: "in" | "out"; onClose: () => void; onSaved: () => void }) {
  const [amount, setAmount] = useState("");
  const [reason, setReason] = useState(REASONS[direction][0]);
  const [other, setOther] = useState("");
  const [date, setDate] = useState(manilaToday());
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const toast = useToast();

  const n = Number(amount);
  const after = Number.isFinite(n) ? item.quantity + (direction === "in" ? n : -n) : item.quantity;
  const save = async () => {
    if (!(n > 0)) { setError("Enter a quantity above zero."); return; }
    if (direction === "out" && n > item.quantity) { setError(`Only ${qty(item.quantity)} ${item.unit} left. Enter a lower quantity.`); return; }
    const why = reason === "Other" ? other.trim() : reason;
    if (!why) { setError("Enter a reason."); return; }
    setBusy(true); setError(null);
    try {
      await api.post(`/inventory/${item.id}/stock`, { direction, quantity: n, reason: why, date });
      toast(direction === "in" ? "Stock added" : "Stock taken out");
      onSaved();
    } catch (e) { setError((e as Error).message); setBusy(false); }
  };

  return (
    <Modal title={`${direction === "in" ? "Stock in" : "Stock out"}: ${item.name}`} onClose={onClose}
      footer={<><Button onClick={onClose}>Cancel</Button><Button variant="primary" busy={busy} onClick={save}>Save</Button></>}>
      <div className="stack">
        {error && <Alert tone="error">{error}</Alert>}
        <div className="grid-2">
          <Field label={`Quantity (${item.unit})`} hint={`Now ${qty(item.quantity)} → after ${qty(after)}`}>
            <Input autoFocus type="number" min="0" step="any" value={amount} onChange={(e) => setAmount(e.target.value)}
              onKeyDown={(e) => e.key === "Enter" && save()} />
          </Field>
          <Field label="Date"><Input type="date" value={date} max={manilaToday()} onChange={(e) => setDate(e.target.value)} /></Field>
        </div>
        <Field label="Reason">
          <Select value={reason} onChange={(e) => setReason(e.target.value)} options={[...REASONS[direction], "Other"].map((r) => ({ value: r, label: r }))} />
        </Field>
        {reason === "Other" && <Field label="Reason (other)"><Input value={other} onChange={(e) => setOther(e.target.value)} /></Field>}
      </div>
    </Modal>
  );
}
