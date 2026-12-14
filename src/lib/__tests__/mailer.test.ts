import { afterEach, describe, expect, it, vi } from "vitest";

const { requestHeaders } = vi.hoisted(() => ({ requestHeaders: { value: new Headers() } }));

vi.mock("next/headers", () => ({
  headers: async () => requestHeaders.value,
}));

import { appUrl } from "../mailer";

describe("email link base URL", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    requestHeaders.value = new Headers();
  });

  it("uses request headers instead of Vercel deployment variables", async () => {
    vi.stubEnv("APP_URL", "");
    vi.stubEnv("VERCEL_ENV", "production");
    vi.stubEnv("VERCEL_PROJECT_PRODUCTION_URL", "schoolpay.vercel.app");
    requestHeaders.value = new Headers({
      host: "localhost:3000",
      "x-forwarded-proto": "http",
    });

    await expect(appUrl()).resolves.toBe("http://localhost:3000");
  });
});
