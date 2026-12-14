import { describe, expect, it } from "vitest";
import { STAFF_ROLES, canCall } from "../src/shared/roles";

const allowed = (method: string, path: string) => STAFF_ROLES.filter((r) => canCall(r, method, path));

describe("staff API access", () => {
  it("keeps owner work closed to all staff", () => {
    const ownerOnly: [string, string][] = [
      ["GET", "/api/settings"], ["PUT", "/api/settings"], ["PUT", "/api/settings/secret"], ["POST", "/api/settings/test"],
      ["POST", "/api/setup/complete"], ["GET", "/api/staff"], ["POST", "/api/staff"], ["PATCH", "/api/staff/2"],
      ["POST", "/api/staff/2/invite"], ["DELETE", "/api/staff/2"],
      ["GET", "/api/chatbot/config"], ["PUT", "/api/chatbot/config"], ["POST", "/api/chatbot/test"],
      ["GET", "/api/emails/log"], ["POST", "/api/emails/promo"],
      ["POST", "/api/patients/import"], ["GET", "/api/patients/1/export"], ["DELETE", "/api/patients/1"],
      ["DELETE", "/api/patients/attachments/1"], ["GET", "/api/some/new/route"],
    ];
    for (const [m, p] of ownerOnly) {
      expect(allowed(m, p), `${m} ${p}`).toEqual([]);
      expect(canCall("owner", m, p)).toBe(true);
    }
  });

  it("gives each role its own areas", () => {
    expect(allowed("GET", "/api/appointments")).toEqual(["associate", "assistant", "secretary"]);
    expect(allowed("GET", "/api/patients/1")).toEqual(["associate", "assistant", "secretary"]);
    expect(allowed("GET", "/api/odontogram/patients/1/chart")).toEqual(["associate", "assistant"]);
    expect(allowed("GET", "/api/patients/attachments/1/file")).toEqual(["associate", "assistant"]);
    expect(allowed("GET", "/api/chatbot/conversations")).toEqual(["associate", "secretary"]);
    expect(allowed("PATCH", "/api/leads/1")).toEqual(["associate", "secretary"]);
  });

  it("does not match close paths or unknown roles", () => {
    expect(allowed("GET", "/api/patients/1/")).toEqual([]);
    expect(allowed("GET", "/api/patients/1/export/x")).toEqual([]);
    expect(canCall("nobody" as never, "GET", "/api/patients")).toBe(false);
  });
});
