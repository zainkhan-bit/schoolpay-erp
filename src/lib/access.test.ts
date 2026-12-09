import { beforeEach, describe, expect, it, vi } from "vitest";
import type { SessionUser } from "./auth";

const db = vi.hoisted(() => ({ rows: [] as unknown[][] }));
vi.mock("./db", () => ({ sql: vi.fn(async () => db.rows.shift() ?? []) }));
import { canViewStudent } from "./access";

const user = (role: string, id = 10, schoolId = 1) => ({ role, id, schoolId }) as SessionUser;
const student = { school_id: 1, user_id: 20, guardian_user_id: 30 };

describe("student record access", () => {
  beforeEach(() => { db.rows = []; });
  it("denies a different school's user", async () => {
    db.rows = [[student]];
    expect(await canViewStudent(user("school_admin", 10, 2), 1)).toBe(false);
  });
  it("allows teachers only for an assigned section", async () => {
    db.rows = [[student], []];
    expect(await canViewStudent(user("teacher"), 1)).toBe(false);
    db.rows = [[student], [{ ok: 1 }]];
    expect(await canViewStudent(user("teacher"), 1)).toBe(true);
  });
  it("allows only the linked family member", async () => {
    db.rows = [[student], [student], [student]];
    expect(await canViewStudent(user("parent", 30), 1)).toBe(true);
    expect(await canViewStudent(user("parent", 31), 1)).toBe(false);
    expect(await canViewStudent(user("student", 20), 1)).toBe(true);
  });
});
