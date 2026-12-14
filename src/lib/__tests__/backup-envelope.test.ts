import { randomBytes } from "node:crypto";
import { expect, it } from "vitest";
import { sealBackup, openBackup } from "../backup-envelope";

it("authenticates the snapshot contents, encryption key, and owning school", () => {
  const key = randomBytes(32);
  const source = Buffer.from('{"schools":[{"id":2}]}');
  const artifact = sealBackup(source, key, "2:17");
  expect(artifact.includes(source)).toBe(false);
  expect(openBackup(artifact, key, "2:17")).toEqual(source);
  expect(() => openBackup(artifact, key, "3:17")).toThrow();
  expect(() => openBackup(artifact, randomBytes(32), "2:17")).toThrow();
  artifact[artifact.length - 1] ^= 1;
  expect(() => openBackup(artifact, key, "2:17")).toThrow();
});
