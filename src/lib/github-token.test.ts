import { generateKeyPairSync, sign } from "node:crypto";
import { describe, expect, it } from "vitest";
import { GITHUB, isOurWorkflow } from "./github-token";

const pair = generateKeyPairSync("rsa", { modulusLength: 2048 }), other = generateKeyPairSync("rsa", { modulusLength: 2048 });
const keys = [{ ...pair.publicKey.export({ format: "jwk" }), kid: "k1" }], now = new Date("2026-12-24T00:00:00Z"), seconds = now.getTime() / 1000;
const b64 = (v: object) => Buffer.from(JSON.stringify(v)).toString("base64url");
const claims = { iss: GITHUB.issuer, aud: "schoolpay", exp: seconds + 300, nbf: seconds - 60, repository: "o/r", repository_id: GITHUB.repositoryId, ref: GITHUB.ref, event_name: "schedule", workflow_ref: `o/r/.github/workflows/monitor.yml@${GITHUB.ref}`, job_workflow_ref: `o/r/.github/workflows/monitor.yml@${GITHUB.ref}` };
const token = (change: object = {}, head: object = { alg: "RS256", kid: "k1" }, key = pair.privateKey) => { const text = `${b64(head)}.${b64({ ...claims, ...change })}`; return `${text}.${sign("RSA-SHA256", Buffer.from(text), key).toString("base64url")}`; };
const ok = (t: string, workflow = "monitor.yml") => isOurWorkflow(t, keys, workflow, now);

describe("isOurWorkflow", () => {
  it("accepts this repository's workflow on the main branch", () => {
    expect(ok(token())).toBe(true);
    expect(ok(token({ event_name: "workflow_dispatch" }))).toBe(true);
  });
  it.each<[string, object]>([
    ["another repository", { repository_id: "1" }], ["another branch", { ref: "refs/heads/x" }], ["a pull request", { event_name: "pull_request" }], ["a push", { event_name: "push" }],
    ["another workflow file", { workflow_ref: `o/r/.github/workflows/ci.yml@${GITHUB.ref}` }], ["the file on another branch", { workflow_ref: "o/r/.github/workflows/monitor.yml@refs/heads/x" }],
    ["a job from somebody else's file", { job_workflow_ref: "x/y/.github/workflows/monitor.yml@refs/heads/main" }],
    ["another audience", { aud: "https://github.com/o" }], ["another issuer", { iss: "https://example.com" }], ["an expired token", { exp: seconds - 1 }], ["no end", { exp: undefined }], ["one from the future", { nbf: seconds + 600 }],
  ])("refuses %s", (_, change) => expect(ok(token(change))).toBe(false));
  it("refuses a wrong signature, key or algorithm, and nonsense", () => {
    expect(ok(token({}, undefined, other.privateKey))).toBe(false);
    expect(ok(token({}, { alg: "RS256", kid: "k2" }))).toBe(false);
    expect(ok(`${b64({ alg: "none", kid: "k1" })}.${b64(claims)}.`)).toBe(false);
    expect(ok(token({}, { alg: "HS256", kid: "k1" }))).toBe(false);
    expect(ok(token().replace(/\.[^.]+\./, `.${b64({ ...claims, exp: seconds + 9999 })}.`))).toBe(false);
    for (const t of ["", "a.b.c", "x", `${token()}.more`]) expect(ok(t)).toBe(false);
    expect(ok(token(), "scan-uploads.yml")).toBe(false);
  });
});
