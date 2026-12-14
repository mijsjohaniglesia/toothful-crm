import { Hono } from "hono";
import type { AppEnv, Env } from "../env";
import { sendEmail } from "../adapters/resend";
import { badRequest, notFound, num, readJson, str } from "../lib/http";
import { getSetting } from "../lib/settings";
import { addDays, manilaToday, MANILA_OFFSET_MIN } from "../lib/time";

/**
 * Inventory items, stock movements, low-stock/expiry alerts. Session C.
 *
 * Contract (see docs/ARCHITECTURE.md):
 * - Low stock = quantity <= reorder_level. Expiring = expiry_date <= today + 30 days (Manila).
 * - Daily digest: once per Manila day at/after 08:00 to `alert_email`, logged in email_log with
 *   automation 'low_stock_digest' and dedupe_key 'low_stock_digest:<YYYY-MM-DD>'.
 */
export const routes = new Hono<AppEnv>();
export const publicRoutes = new Hono<AppEnv>();

export const CATEGORIES = ["consumable", "anesthetic", "instrument", "lab_material"] as const;
export type Category = (typeof CATEGORIES)[number];
const CATEGORY_LABEL: Record<Category, string> = {
  consumable: "Consumable", anesthetic: "Anesthetic", instrument: "Instrument", lab_material: "Lab material",
};

export interface ItemRow {
  id: number; name: string; category: Category; unit: string; quantity: number; reorder_level: number;
  supplier: string | null; cost_per_unit: number | null; expiry_date: string | null; archived: number;
  created_at: string; updated_at: string;
}
export interface Item extends ItemRow { low: boolean; expiring: boolean; expired: boolean; days_to_expiry: number | null }

const EXPIRY_WINDOW_DAYS = 30;
const DIGEST_HOUR = 8;

function daysBetween(from: string, to: string): number {
  return Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000);
}

function decorate(row: ItemRow, today: string): Item {
  const days = row.expiry_date ? daysBetween(today, row.expiry_date) : null;
  return {
    ...row,
    low: row.quantity <= row.reorder_level,
    expired: days !== null && days < 0,
    expiring: days !== null && days <= EXPIRY_WINDOW_DAYS,
    days_to_expiry: days,
  };
}

/** Round to 3 decimals so 0.1 + 0.2 style float noise never shows in quantities. */
const q3 = (n: number) => Math.round(n * 1000) / 1000;

function isDate(v: string | null): boolean {
  return v === null || (/^\d{4}-\d{2}-\d{2}$/.test(v) && !Number.isNaN(Date.parse(`${v}T00:00:00Z`)));
}

interface ItemInput {
  name: string; category: Category; unit: string; reorder_level: number;
  supplier: string | null; cost_per_unit: number | null; expiry_date: string | null;
}

function parseItem(b: Record<string, unknown>): ItemInput {
  const name = str(b.name);
  if (!name) badRequest("Enter the item name.");
  const category = str(b.category) as Category | null;
  if (!category || !CATEGORIES.includes(category)) badRequest("Pick a category.");
  const unit = str(b.unit) ?? "pc";
  const reorder = num(b.reorder_level) ?? 0;
  if (reorder < 0) badRequest("Reorder level cannot be below zero.");
  const cost = num(b.cost_per_unit);
  if (cost !== null && cost < 0) badRequest("Cost cannot be below zero.");
  const expiry = str(b.expiry_date);
  if (!isDate(expiry)) badRequest("Expiry date must be a date.");
  return { name, category, unit, reorder_level: q3(reorder), supplier: str(b.supplier), cost_per_unit: cost, expiry_date: expiry };
}

async function getItem(env: Env, id: number): Promise<ItemRow> {
  const row = await env.DB.prepare("SELECT * FROM inventory_items WHERE id = ?").bind(id).first<ItemRow>();
  if (!row) notFound("Item not found");
  return row;
}

function idParam(v: string): number {
  const id = Number(v);
  if (!Number.isInteger(id) || id <= 0) notFound("Item not found");
  return id;
}

// ---------- list ----------
routes.get("/", async (c) => {
  const q = (c.req.query("q") ?? "").trim();
  const category = c.req.query("category") ?? "";
  const show = c.req.query("show") ?? "active"; // active | alerts | archived
  const today = manilaToday();
  const where: string[] = [show === "archived" ? "archived = 1" : "archived = 0"];
  const binds: unknown[] = [];
  if (q) {
    where.push("(name LIKE ? OR supplier LIKE ?)");
    binds.push(`%${q}%`, `%${q}%`);
  }
  if (category && (CATEGORIES as readonly string[]).includes(category)) {
    where.push("category = ?");
    binds.push(category);
  }
  if (show === "alerts") {
    where.push("(quantity <= reorder_level OR (expiry_date IS NOT NULL AND expiry_date <= ?))");
    binds.push(addDays(today, EXPIRY_WINDOW_DAYS));
  }
  const rows = await c.env.DB.prepare(`SELECT * FROM inventory_items WHERE ${where.join(" AND ")} ORDER BY name COLLATE NOCASE`)
    .bind(...binds).all<ItemRow>();
  const items = rows.results.map((r) => decorate(r, today));

  // Totals are for all active items, not just the filtered list.
  const all = await c.env.DB.prepare("SELECT * FROM inventory_items WHERE archived = 0").all<ItemRow>();
  const active = all.results.map((r) => decorate(r, today));
  const totals = {
    items: active.length,
    low: active.filter((i) => i.low).length,
    expiring: active.filter((i) => i.expiring).length,
    alerts: active.filter((i) => i.low || i.expiring).length,
    value: Math.round(active.reduce((s, i) => s + (i.cost_per_unit ?? 0) * Math.max(i.quantity, 0), 0) * 100) / 100,
  };
  return c.json({ items, totals, today });
});

// ---------- one item + history ----------
routes.get("/:id", async (c) => {
  const id = idParam(c.req.param("id"));
  const item = decorate(await getItem(c.env, id), manilaToday());
  const moves = await c.env.DB.prepare("SELECT * FROM stock_movements WHERE item_id = ? ORDER BY id DESC LIMIT 200").bind(id).all();
  return c.json({ item, movements: moves.results });
});

// ---------- create ----------
routes.post("/", async (c) => {
  const b = await readJson(c.req);
  const it = parseItem(b);
  const start = q3(num(b.quantity) ?? 0);
  if (start < 0) badRequest("Quantity cannot be below zero.");
  const r = await c.env.DB.prepare(
    "INSERT INTO inventory_items (name, category, unit, quantity, reorder_level, supplier, cost_per_unit, expiry_date) " +
      "VALUES (?, ?, ?, ?, ?, ?, ?, ?) RETURNING id",
  ).bind(it.name, it.category, it.unit, start, it.reorder_level, it.supplier, it.cost_per_unit, it.expiry_date).first<{ id: number }>();
  const id = r!.id;
  if (start > 0) {
    await c.env.DB.prepare("INSERT INTO stock_movements (item_id, direction, quantity, reason, moved_date) VALUES (?, 'in', ?, ?, ?)")
      .bind(id, start, "Starting stock", manilaToday()).run();
  }
  return c.json({ item: decorate(await getItem(c.env, id), manilaToday()) });
});

// ---------- edit (quantity changes only through stock in/out) ----------
routes.put("/:id", async (c) => {
  const id = idParam(c.req.param("id"));
  await getItem(c.env, id);
  const it = parseItem(await readJson(c.req));
  await c.env.DB.prepare(
    "UPDATE inventory_items SET name = ?, category = ?, unit = ?, reorder_level = ?, supplier = ?, cost_per_unit = ?, " +
      "expiry_date = ?, updated_at = strftime('%Y-%m-%dT%H:%M:%fZ','now') WHERE id = ?",
  ).bind(it.name, it.category, it.unit, it.reorder_level, it.supplier, it.cost_per_unit, it.expiry_date, id).run();
  return c.json({ item: decorate(await getItem(c.env, id), manilaToday()) });
});

// ---------- archive / restore ----------
routes.post("/:id/archive", async (c) => {
  const id = idParam(c.req.param("id"));
  await getItem(c.env, id);
  const b = await readJson<{ archived?: boolean }>(c.req);
  const archived = b.archived === false ? 0 : 1;
  await c.env.DB.prepare("UPDATE inventory_items SET archived = ?, updated_at = strftime('%Y-%m-%dT%H:%M:%fZ','now') WHERE id = ?")
    .bind(archived, id).run();
  return c.json({ item: decorate(await getItem(c.env, id), manilaToday()) });
});

// ---------- stock in / out ----------
routes.post("/:id/stock", async (c) => {
  const id = idParam(c.req.param("id"));
  const item = await getItem(c.env, id);
  if (item.archived) badRequest("This item is archived. Restore it first.");
  const b = await readJson(c.req);
  const direction = str(b.direction);
  if (direction !== "in" && direction !== "out") badRequest("Pick stock in or stock out.");
  const qty = q3(num(b.quantity) ?? 0);
  if (qty <= 0) badRequest("Enter a quantity above zero.");
  const reason = str(b.reason);
  if (!reason) badRequest("Enter a reason.");
  const date = str(b.date) ?? manilaToday();
  if (!isDate(date)) badRequest("Date must be a date.");

  const db = c.env.DB;
  if (direction === "out") {
    // Guarded update: never lets quantity go below zero, even with two clicks at once.
    const r = await db.prepare(
      "UPDATE inventory_items SET quantity = ROUND(quantity - ?, 3), updated_at = strftime('%Y-%m-%dT%H:%M:%fZ','now') " +
        "WHERE id = ? AND quantity >= ?",
    ).bind(qty, id, qty).run();
    if (!r.meta.changes) badRequest(`Only ${q3(item.quantity)} ${item.unit} left. You cannot take out more than that.`);
  } else {
    await db.prepare(
      "UPDATE inventory_items SET quantity = ROUND(quantity + ?, 3), updated_at = strftime('%Y-%m-%dT%H:%M:%fZ','now') WHERE id = ?",
    ).bind(qty, id).run();
  }
  await db.prepare("INSERT INTO stock_movements (item_id, direction, quantity, reason, moved_date) VALUES (?, ?, ?, ?, ?)")
    .bind(id, direction, qty, reason, date).run();
  return c.json({ item: decorate(await getItem(c.env, id), manilaToday()) });
});

// ---------- daily digest ----------
function manilaHour(now: Date): number {
  return new Date(now.getTime() + MANILA_OFFSET_MIN * 60_000).getUTCHours();
}

export function digestText(items: Item[], clinic: string, today: string): { subject: string; text: string } {
  const low = items.filter((i) => i.low);
  const expired = items.filter((i) => i.expired);
  const soon = items.filter((i) => i.expiring && !i.expired);
  const lines: string[] = [`Stock check for ${clinic || "your clinic"}, ${today}.`, ""];
  if (low.length) {
    lines.push("Low stock (at or below reorder level):");
    for (const i of low) lines.push(`- ${i.name}: ${q3(i.quantity)} ${i.unit} left (reorder at ${q3(i.reorder_level)})${i.supplier ? `. Supplier: ${i.supplier}` : ""}`);
    lines.push("");
  }
  if (expired.length) {
    lines.push("Expired:");
    for (const i of expired) lines.push(`- ${i.name}: expired on ${i.expiry_date}`);
    lines.push("");
  }
  if (soon.length) {
    lines.push("Expiring within 30 days:");
    for (const i of soon) lines.push(`- ${i.name}: expires on ${i.expiry_date} (${i.days_to_expiry} days)`);
    lines.push("");
  }
  lines.push("Open Inventory in Toothful to restock or update.");
  const n = items.length;
  return { subject: `Stock alert: ${n} item${n === 1 ? "" : "s"} need${n === 1 ? "s" : ""} attention`, text: lines.join("\n") };
}

/** Sends today's digest if due. Returns what happened, for logs and tests. */
export async function runDigest(env: Env, now: Date): Promise<"not_yet" | "already_sent" | "nothing_to_send" | "no_recipient" | "sent" | "mocked" | "failed"> {
  if (manilaHour(now) < DIGEST_HOUR) return "not_yet";
  const today = manilaToday(now);
  const key = `low_stock_digest:${today}`;
  const done = await env.DB.prepare("SELECT 1 FROM email_log WHERE dedupe_key = ?").bind(key).first();
  if (done) return "already_sent";

  const rows = await env.DB.prepare(
    "SELECT * FROM inventory_items WHERE archived = 0 AND (quantity <= reorder_level OR (expiry_date IS NOT NULL AND expiry_date <= ?)) " +
      "ORDER BY name COLLATE NOCASE",
  ).bind(addDays(today, EXPIRY_WINDOW_DAYS)).all<ItemRow>();
  if (rows.results.length === 0) return "nothing_to_send";
  const to = (await getSetting(env, "alert_email")).trim();
  if (!to) return "no_recipient";

  const items = rows.results.map((r) => decorate(r, today));
  const { subject, text } = digestText(items, await getSetting(env, "clinic_name"), today);
  // Claim the day's key first so a second overlapping run cannot send twice.
  const claim = await env.DB.prepare(
    "INSERT OR IGNORE INTO email_log (automation, dedupe_key, to_email, subject, status, error) VALUES ('low_stock_digest', ?, ?, ?, 'failed', 'sending')",
  ).bind(key, to, subject).run();
  if (!claim.meta.changes) return "already_sent";
  const res = await sendEmail(env, { to, subject, text });
  await env.DB.prepare("UPDATE email_log SET status = ?, error = ?, provider_id = ? WHERE dedupe_key = ?")
    .bind(res.status, res.error ?? null, res.providerId ?? null, key).run();
  if (res.status === "mocked") console.log(`[inventory] mocked digest to ${to}: ${subject}\n${text}`);
  return res.status;
}

export async function cron(env: Env, now: Date): Promise<void> {
  const result = await runDigest(env, now);
  if (result !== "not_yet" && result !== "already_sent") console.log(`[inventory] digest: ${result}`);
}

export { CATEGORY_LABEL };
