import { describe, expect, it } from "vitest";
import { parseInboundSms, toE164, toLocal } from "../src/worker/adapters/sms";
import { htmlToText, parseAddress, stripQuotedReply, verifyResendWebhook } from "../src/worker/adapters/resend";

describe("sms numbers", () => {
  it("normalizes PH mobiles", () => {
    expect(toE164("0917 123 4567")).toBe("639171234567");
    expect(toE164("+63 917-123-4567")).toBe("639171234567");
    expect(toE164("9171234567")).toBe("639171234567");
    expect(toE164("")).toBeNull();
    expect(toLocal("639171234567")).toBe("09171234567");
  });
});

describe("parseInboundSms", () => {
  it("reads common shapes", () => {
    expect(parseInboundSms({ from: "639171234567", text: "Hi", message_id: "a1" }))
      .toEqual([{ from: "639171234567", text: "Hi", id: "a1" }]);
    expect(parseInboundSms({ msisdn: "09171234567", message: "Hello" })[0].from).toBe("639171234567");
    expect(parseInboundSms([{ sender: "+639171234567", body: "x" }, { nothing: 1 }])).toHaveLength(1);
    expect(parseInboundSms({ data: { mobile: "09171234567", content: "y", id: 5 } })[0].id).toBe("5");
    expect(parseInboundSms(null)).toEqual([]);
  });
});

describe("email helpers", () => {
  it("parses addresses", () => {
    expect(parseAddress('"Ana Cruz" <Ana@Mail.com>')).toEqual({ name: "Ana Cruz", email: "ana@mail.com" });
    expect(parseAddress("bob@x.ph")).toEqual({ name: null, email: "bob@x.ph" });
  });
  it("strips quoted replies", () => {
    const t = "Yes po, Saturday is ok.\n\nOn Mon, Dec 8, 2026 at 9:00 AM Smile Dental <hi@x.ph> wrote:\n> Hello";
    expect(stripQuotedReply(t)).toBe("Yes po, Saturday is ok.");
  });
  it("turns html into text", () => {
    expect(htmlToText("<p>Hi&nbsp;there</p><p>Bye</p>")).toBe("Hi there\nBye");
  });
});

describe("verifyResendWebhook (svix)", () => {
  const secretBytes = new TextEncoder().encode("0123456789abcdef0123456789abcdef");
  const secret = `whsec_${btoa(String.fromCharCode(...secretBytes))}`;
  async function sign(id: string, ts: string, body: string) {
    const key = await crypto.subtle.importKey("raw", secretBytes, { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
    const mac = new Uint8Array(await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(`${id}.${ts}.${body}`)));
    return `v1,${btoa(String.fromCharCode(...mac))}`;
  }
  it("accepts a good signature and refuses a bad one", async () => {
    const ts = String(Math.floor(Date.now() / 1000));
    const body = '{"type":"email.received"}';
    const sig = await sign("msg_1", ts, body);
    expect(await verifyResendWebhook(secret, body, { id: "msg_1", timestamp: ts, signature: `v1,bogus ${sig}` })).toBe(true);
    expect(await verifyResendWebhook(secret, body + " ", { id: "msg_1", timestamp: ts, signature: sig })).toBe(false);
    expect(await verifyResendWebhook(secret, body, { id: "msg_1", timestamp: "1", signature: sig })).toBe(false);
    expect(await verifyResendWebhook(null, body, {})).toBe(false);
    expect(await verifyResendWebhook(null, body, {}, true)).toBe(true);
  });
});
