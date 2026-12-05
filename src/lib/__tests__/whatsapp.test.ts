import { afterEach, describe, expect, it, vi } from "vitest";
import { sendWhatsApp, templateText, toWhatsAppNumber } from "../whatsapp";

describe("WhatsApp alerts", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
  });

  it("normalises Pakistani and international numbers", () => {
    expect(toWhatsAppNumber("0300-1234567")).toBe("923001234567");
    expect(toWhatsAppNumber("+92 300 1234567")).toBe("923001234567");
    expect(toWhatsAppNumber("0092 300 1234567")).toBe("923001234567");
    expect(toWhatsAppNumber("3001234567")).toBe("923001234567");
    expect(toWhatsAppNumber("+44 7700 900123")).toBe("447700900123");
    expect(toWhatsAppNumber("12345")).toBeNull();
    expect(toWhatsAppNumber("")).toBeNull();
    expect(toWhatsAppNumber("not a number")).toBeNull();
  });

  it("makes template values Meta will accept", () => {
    expect(templateText("Line one\nLine two\tend", 100)).toBe("Line one · Line two · end");
    expect(templateText("a     b", 100)).toBe("a b");
    expect(templateText("", 10)).toBe("-");
    expect(templateText("x".repeat(20), 10)).toHaveLength(10);
  });

  it("runs in demo mode without keys and rejects bad numbers for good", async () => {
    vi.stubEnv("WHATSAPP_TOKEN", "");
    const v = { school: "Cedar", title: "Absence alert", body: "Ali was absent", link: "https://x/parent" };
    expect(await sendWhatsApp("0300 1234567", v)).toEqual({ status: "demo" });
    expect(await sendWhatsApp("123", v)).toMatchObject({ status: "failed", permanent: true });
  });

  it("sends an approved template through the Cloud API", async () => {
    vi.stubEnv("WHATSAPP_TOKEN", "tok");
    vi.stubEnv("WHATSAPP_PHONE_NUMBER_ID", "555");
    const fetchMock = vi.fn(async () => new Response(JSON.stringify({ messages: [{ id: "wamid.1" }] }), { status: 200 }));
    vi.stubGlobal("fetch", fetchMock);
    const r = await sendWhatsApp("0300 1234567", { school: "Cedar", title: "Fee voucher issued", body: "PKR 5,000\ndue 10 Jan", link: "https://x/parent/fees" });
    expect(r).toEqual({ status: "sent", id: "wamid.1" });
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toMatch(/graph\.facebook\.com\/v\d+\.\d+\/555\/messages$/);
    const body = JSON.parse(String(init.body));
    expect(body.to).toBe("923001234567");
    expect(body.template.name).toBe("school_update");
    expect(body.template.components[0].parameters.map((p: { text: string }) => p.text)).toEqual(["Cedar", "Fee voucher issued", "PKR 5,000 · due 10 Jan", "https://x/parent/fees"]);
  });

  it("does not retry errors that cannot succeed", async () => {
    vi.stubEnv("WHATSAPP_TOKEN", "tok");
    vi.stubEnv("WHATSAPP_PHONE_NUMBER_ID", "555");
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ error: { message: "Template name does not exist" } }), { status: 400 })));
    expect(await sendWhatsApp("03001234567", { school: "", title: "t", body: "b", link: "l" })).toEqual({ status: "failed", error: "Template name does not exist", permanent: true });
    vi.stubGlobal("fetch", vi.fn(async () => new Response("{}", { status: 429 })));
    expect(await sendWhatsApp("03001234567", { school: "", title: "t", body: "b", link: "l" })).toMatchObject({ status: "failed", permanent: false });
  });
});
