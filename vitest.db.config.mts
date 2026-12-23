import { defineConfig } from "vitest/config";
import base from "./vitest.config.mjs";

/** Tests that create and drop their own databases on TEST_DATABASE_URL: a local or CI PostgreSQL where the login may create databases. */
export default defineConfig({ ...base, test: { include: ["test/db/**/*.test.ts"], testTimeout: 90_000, hookTimeout: 90_000 } });
