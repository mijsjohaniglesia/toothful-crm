// Checks a deployed app from outside. Sends no messages and needs no login.
// Usage: npm run check -- https://toothful-crm.<your-name>.workers.dev
const input = process.argv[2];
if (!input) {
  console.error("Usage: npm run check -- https://your-app-address");
  process.exit(1);
}
const base = new URL(input).origin;
let failed = 0;

async function check(name, path, init, test) {
  try {
    const res = await fetch(base + path, { redirect: "manual", signal: AbortSignal.timeout(20_000), ...init });
    const note = await test(res);
    if (note === false) throw new Error(`unexpected answer (HTTP ${res.status})`);
    console.log(`OK    ${name}${typeof note === "string" ? `: ${note}` : ""}`);
  } catch (e) {
    failed++;
    console.log(`FAIL  ${name}: ${e.message}`);
  }
}

await check("App page loads", "/", {}, async (r) => r.status === 200 && (await r.text()).includes('id="root"'));
await check("Other sites cannot frame the app", "/", {}, (r) => r.headers.get("x-frame-options") === "SAMEORIGIN");
await check("Database answers", "/api/state", {}, async (r) => {
  if (r.status !== 200) return false;
  const s = await r.json();
  return !s.hasUser ? "no login yet, create it now" : s.setupComplete ? "login made, setup finished" : "login made, setup not finished";
});
await check("Settings need a login", "/api/settings", {}, (r) => r.status === 401);
await check("Messenger webhook refuses a wrong verify token", "/webhooks/messenger?hub.mode=subscribe&hub.verify_token=wrong&hub.challenge=1", {}, (r) => r.status === 403);
for (const [name, path] of [["Messenger", "/webhooks/messenger"], ["Email", "/webhooks/email"]]) {
  await check(`${name} webhook refuses unsigned posts`, path, { method: "POST", body: "{}" }, (r) => r.status === 401);
}
process.exit(failed ? 1 : 0);
