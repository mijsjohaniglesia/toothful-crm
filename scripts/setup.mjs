// First install on your own Cloudflare account. Safe to run again: it keeps what already exists.
// Creates the D1 database and R2 bucket, applies the schema, sets the encryption key, and deploys.
import { spawnSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const bin = (...p) => join(root, "node_modules", ...p);
const wranglerBin = process.env.TOOTHFUL_WRANGLER ?? bin("wrangler", "bin", "wrangler.js");

function stop(message) {
  console.error(`\nSTOPPED: ${message}`);
  process.exit(1);
}

function node(script, args, { quiet = false } = {}) {
  const r = spawnSync(process.execPath, [script, ...args], {
    cwd: root, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], env: { ...process.env, CI: "1", NO_COLOR: "1" },
  });
  const out = `${r.stdout ?? ""}${r.stderr ?? ""}`;
  if (r.status !== 0 && !quiet) process.stdout.write(out);
  return { ok: r.status === 0, out, stdout: r.stdout ?? "" };
}
const wrangler = (args, opts) => node(wranglerBin, args, opts);

if (Number(process.versions.node.split(".")[0]) < 22) stop("Node.js 22 or newer is needed. Install it from https://nodejs.org");
if (!existsSync(bin("vite", "bin", "vite.js"))) stop("Run `npm install` first.");

const config = readFileSync(join(root, "wrangler.jsonc"), "utf8");
const read = (key) => config.match(new RegExp(`"${key}"\\s*:\\s*"([^"]+)"`))?.[1] ?? stop(`wrangler.jsonc has no ${key}.`);
const app = read("name");
const dbName = read("database_name");
const bucket = read("bucket_name");

console.log("1/6 Cloudflare login");
const who = wrangler(["whoami"]);
if (!who.ok || /not authenticated/i.test(who.out)) {
  stop("Not logged in to Cloudflare. Run `npx wrangler login`, approve it in the browser, then run this again.");
}

console.log(`2/6 Database ${dbName}`);
const list = wrangler(["d1", "list", "--json"]);
if (!list.ok) {
  stop("Could not list databases. If you have more than one Cloudflare account, set CLOUDFLARE_ACCOUNT_ID to the account you want.");
}
const dbExisted = JSON.parse(list.stdout.slice(list.stdout.indexOf("["))).some((d) => d.name === dbName);
if (!dbExisted && !wrangler(["d1", "create", dbName, "--update-config=false"]).ok) stop("Could not create the database.");

console.log(`3/6 File storage ${bucket}`);
const bucketExists = wrangler(["r2", "bucket", "info", bucket], { quiet: true }).ok;
if (!bucketExists && !wrangler(["r2", "bucket", "create", bucket, "--update-config=false"]).ok) {
  stop("Could not create the R2 bucket. Open R2 in the Cloudflare dashboard, turn it on, then run this again.");
}

console.log("4/6 Build");
if (!node(bin("vite", "bin", "vite.js"), ["build"]).ok) stop("The build failed.");

console.log("5/6 Database schema");
if (!wrangler(["d1", "migrations", "apply", "DB", "--remote"]).ok) stop("Could not apply the database schema.");

console.log("6/6 Deploy");
// A new key makes saved API keys unreadable, so set it only while the database holds no encrypted values.
const secrets = wrangler(["secret", "list", "--name", app], { quiet: true });
const hasKey = secrets.ok && secrets.out.includes("APP_ENCRYPTION_KEY");
let setKey = false;
if (!hasKey) {
  const q = wrangler(["d1", "execute", "DB", "--remote", "--json", "--command", "SELECT COUNT(*) AS n FROM settings WHERE is_secret = 1"]);
  if (!q.ok) stop("Could not read the database.");
  setKey = /"n":\s*0\b/.test(q.stdout);
}
let tmp;
let deploy;
try {
  const args = ["deploy"];
  if (setKey) {
    tmp = mkdtempSync(join(tmpdir(), "toothful-"));
    const file = join(tmp, "secrets.json");
    writeFileSync(file, JSON.stringify({ APP_ENCRYPTION_KEY: randomBytes(32).toString("base64") }), { mode: 0o600 });
    args.push("--secrets-file", file);
  }
  deploy = wrangler(args);
} finally {
  if (tmp) rmSync(tmp, { recursive: true, force: true });
}
if (!deploy.ok) {
  stop("The deploy failed. On a new Cloudflare account, open Workers & Pages in the dashboard once to pick your workers.dev name, then run this again.");
}
if (!hasKey && !setKey) console.warn("\nNote: APP_ENCRYPTION_KEY is not set. The app uses a key stored in its own database. See SECURITY.md.");

const url = deploy.out.match(/https:\/\/[^\s]+\.workers\.dev/)?.[0];
console.log(`\nDONE. Your app: ${url ?? "see the address in the Cloudflare dashboard"}`);
console.log("Open it now and create the dentist login. The first person to open the app creates the login.");
