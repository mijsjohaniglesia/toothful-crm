import { Hono } from "hono";
import { HTTPException } from "hono/http-exception";
import type { AppEnv, Env } from "./env";
import { requireAuth } from "./lib/auth";
import { getSetting } from "./lib/settings";
import { core } from "./modules/core";
import { invite, staff } from "./modules/staff";
import * as patients from "./modules/patients";
import * as odontogram from "./modules/odontogram";
import * as appointments from "./modules/appointments";
import * as inventory from "./modules/inventory";
import * as emails from "./modules/emails";
import * as chatbot from "./modules/chatbot";
import * as leads from "./modules/leads";

/** Feature modules. Each owns its own file; this registry does not change when a module grows. */
const MODULES = { patients, odontogram, appointments, inventory, emails, chatbot, leads } as const;

const app = new Hono<AppEnv>();

// Static pages get the same headers from src/web/public/_headers.
app.use("*", async (c, next) => {
  await next();
  c.header("X-Frame-Options", "SAMEORIGIN");
  c.header("Content-Security-Policy", "frame-ancestors 'self'");
  c.header("X-Content-Type-Options", "nosniff");
  c.header("Referrer-Policy", "same-origin");
});

app.onError((err, c) => {
  if (err instanceof HTTPException) return c.json({ error: err.message }, err.status);
  console.error(err);
  return c.json({ error: "Something went wrong. Please try again." }, 500);
});

app.route("/api", core);
app.route("/api/staff", staff);
app.route("/api/auth/invite", invite);

for (const [name, mod] of Object.entries(MODULES)) {
  const guarded = new Hono<AppEnv>();
  guarded.use("*", requireAuth);
  guarded.route("/", mod.routes);
  app.route(`/api/${name}`, guarded);
  app.route("/", mod.publicRoutes);
}

app.all("/api/*", (c) => c.json({ error: "Not found" }, 404));

// PWA manifest. The name under the home-screen icon is the clinic name (falls back to "Toothful").
app.get("/manifest.webmanifest", async (c) => {
  let clinic = "";
  try { clinic = (await getSetting(c.env, "clinic_name")).trim(); } catch { /* no DB yet: use the default */ }
  const name = clinic || "Toothful";
  const short = name.length > 14 ? name.slice(0, 13).trimEnd() + "…" : name;
  const manifest = {
    id: "/",
    name,
    short_name: short,
    description: "Dental clinic CRM",
    start_url: "/",
    scope: "/",
    display: "standalone",
    orientation: "any",
    background_color: "#0b1213",
    theme_color: "#0f9488",
    icons: [
      { src: "/icons/icon-192.png", sizes: "192x192", type: "image/png", purpose: "any" },
      { src: "/icons/icon-512.png", sizes: "512x512", type: "image/png", purpose: "any" },
      { src: "/icons/icon-512.png", sizes: "512x512", type: "image/png", purpose: "maskable" },
      { src: "/icons/icon.svg", sizes: "any", type: "image/svg+xml", purpose: "any" },
    ],
  };
  return c.body(JSON.stringify(manifest), 200, {
    "Content-Type": "application/manifest+json",
    "Cache-Control": "no-cache",
  });
});

// Anything else is the SPA (assets binding handles not-found with index.html).
app.all("*", (c) => c.env.ASSETS.fetch(c.req.raw));

export default {
  fetch: app.fetch,
  async scheduled(controller: ScheduledController, env: Env, ctx: ExecutionContext) {
    const now = new Date(controller.scheduledTime);
    // Each cron trigger is its own invocation with its own D1 query budget (50 on the free plan).
    // "*/5" runs the email sender alone; "2-59/5" runs every other module. Unknown cron = run all.
    const groups: Record<string, (keyof typeof MODULES)[]> = {
      "*/5 * * * *": ["emails"],
      "2-59/5 * * * *": ["patients", "odontogram", "appointments", "inventory", "chatbot", "leads"],
    };
    const names = groups[controller.cron] ?? (Object.keys(MODULES) as (keyof typeof MODULES)[]);
    for (const [name, mod] of Object.entries(MODULES).filter(([n]) => names.includes(n as keyof typeof MODULES))) {
      ctx.waitUntil(
        mod.cron(env, now).catch((e: unknown) => console.error(`cron ${name} failed`, e)),
      );
    }
  },
} satisfies ExportedHandler<Env>;
