import { describe, expect, it } from "vitest";
import { clientNetwork } from "../src/worker/lib/login-limit";

describe("clientNetwork", () => {
  it("keeps IPv4 and groups IPv6 by /64", () => {
    expect(clientNetwork("203.0.113.7")).toBe("203.0.113.7");
    expect(clientNetwork("2001:db8:1:2:3:4:5:6")).toBe("2001:db8:1:2");
    expect(clientNetwork("2001:0db8:1:2::9")).toBe("2001:db8:1:2");
    expect(clientNetwork("2001:db8::1")).toBe("2001:db8:0:0");
    expect(clientNetwork("::1")).toBe("0:0:0:0");
  });
});
