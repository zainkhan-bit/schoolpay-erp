import { createServer, type AddressInfo, type Server } from "node:net";
import type postgres from "postgres";
import { afterAll, beforeAll, beforeEach, expect, it } from "vitest";
import { databaseQueue, MAX_ATTEMPTS, readAnswer, scanBytes, scanDue, scannerFromEnv, type InQuarantine, type Scanner } from "../../src/lib/scan-core";
import { migrate } from "../../scripts/migrations";
import { dropDatabases, freshDatabase } from "./database";

/** Quarantine and retries, against a scanner whose answers the test chooses. */
let sql: postgres.Sql, server: Server, scanner: Scanner, answer: string | null = "stream: OK", asked = 0;
const PDF = Buffer.from("%PDF-1.4 test"), school = 1;
const as = <T>(enter: string, work: (tx: postgres.TransactionSql) => Promise<T>) => sql.begin(async (tx) => { await tx.unsafe("set local role schoolpay_app"); await tx.unsafe(`select ${enter}`); return work(tx); }) as Promise<T>;
const quarantine: InQuarantine = (work) => as("app_enter_scope('worker')", work);
const queue = databaseQueue(quarantine);
const inSchool = <T>(work: (tx: postgres.TransactionSql) => Promise<T>, id = school) => as(`app_enter_school(${id})`, work);
const upload = async (data = PDF) => (await inSchool((tx) => tx<{ upload_id: string; data: Buffer | null }[]>`insert into application_files (application_id, name, mime, size, data) values (1, 'birth.pdf', 'application/pdf', ${data.length}, ${data}) returning upload_id, data`))[0];
const state = async (id: string) => (await sql<{ status: string; attempts: number; finding: string; wait: number }[]>`select status, attempts, finding, extract(epoch from next_try_at - now())::int as wait from uploads where id = ${id}`)[0];

beforeAll(async () => {
  sql = (await freshDatabase()).db;
  await migrate(sql);
  await sql.unsafe(`insert into schools (id, name, slug) select x, 'School ' || x, 's' || x from generate_series(1, 2) x;
    insert into applications (id, school_id, ref_no, student_name, gender, date_of_birth, guardian_name, guardian_relationship) values (1, 1, 'ADM-1', 'A Child', 'male', '2018-01-01', 'A Parent', 'father');
    insert into users (id, school_id, name, email, password_hash, role) values (1, 1, 'Office', 'office@s1.test', 'x', 'school_admin')`);
  server = createServer((socket) => {
    socket.on("error", () => {});
    socket.on("data", (d) => {
      if (d.toString("latin1").startsWith("zVERSION")) return void socket.end("ClamAV test\0");
      if (d.subarray(-4).equals(Buffer.alloc(4))) { asked++; if (answer !== null) socket.end(answer + "\0"); }
    });
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  scanner = { host: "127.0.0.1", port: (server.address() as AddressInfo).port, timeoutMs: 300 };
});
afterAll(async () => { server.close(); await dropDatabases(); });
beforeEach(async () => { answer = "stream: OK"; asked = 0; await sql`delete from application_files`; await sql`delete from uploads`; await sql`delete from notifications`; });

it("keeps the bytes out of reach until the scan is clean, and for other schools after it", async () => {
  const f = await upload();
  expect(f.data).toBeNull();
  const read = (id = school) => inSchool((tx) => tx`select d.data from upload_files d`, id);
  expect(await read()).toHaveLength(0);
  await expect(inSchool((tx) => tx`update uploads set status = 'clean' where id = ${f.upload_id}`)).rejects.toMatchObject({ code: "42501" });
  expect(await scanDue(queue, scanner)).toEqual({ clean: 1, blocked: 0, retry: 0, failed: 0 });
  expect((await read())[0].data).toEqual(PDF);
  expect(await read(2)).toHaveLength(0);
  // Clean once: nothing is scanned again and the bytes can't be exchanged afterwards.
  expect(await scanDue(queue, scanner)).toMatchObject({ clean: 0 });
  await expect(inSchool((tx) => tx`update upload_files set data = 'x' where upload_id = ${f.upload_id} returning 1`)).resolves.toHaveLength(0);
  expect(asked).toBe(1);
});

it("blocks what the scanner finds, tells the office, and lets staff remove but not read it", async () => {
  const f = await upload();
  answer = "stream: Eicar-Test-Signature FOUND";
  expect(await scanDue(queue, scanner)).toMatchObject({ blocked: 1 });
  expect(await state(f.upload_id)).toMatchObject({ status: "blocked", finding: "Eicar-Test-Signature" });
  expect(await inSchool((tx) => tx`select 1 from upload_files`)).toHaveLength(0);
  expect(await sql`select title, link from notifications`).toEqual([{ title: "Upload blocked", link: "/admin/uploads" }]);
  await expect(inSchool((tx) => tx`update uploads set status = 'failed' where id = ${f.upload_id}`)).rejects.toMatchObject({ code: "42501" });
  expect((await inSchool((tx) => tx`select remove_upload(${f.upload_id}) as ok`, 2))[0].ok).toBe(false);
  expect((await inSchool((tx) => tx`select remove_upload(${f.upload_id}) as ok`))[0].ok).toBe(true);
  expect(await sql`select 1 from upload_files`).toHaveLength(0);
});

it("never takes silence, an error or a stopped scanner for clean, and gives up after a fixed number of tries", async () => {
  const f = await upload();
  for (let n = 1; n <= MAX_ATTEMPTS; n++) {
    answer = n % 2 ? null : "INSTREAM size limit exceeded. ERROR";
    await scanDue(queue, n === 3 ? { ...scanner, port: 1 } : scanner);
    const s = await state(f.upload_id);
    expect(s).toMatchObject({ status: n < MAX_ATTEMPTS ? "pending" : "failed", attempts: n });
    if (n < MAX_ATTEMPTS) expect(s.wait).toBeGreaterThan(40);
    expect(await scanDue(queue, scanner)).toEqual({ clean: 0, blocked: 0, retry: 0, failed: 0 });
    await sql`update uploads set next_try_at = now() where id = ${f.upload_id}`;
  }
  expect(await sql`select title from notifications`).toEqual([{ title: "Upload could not be checked" }]);
});

it("gives each file to one scanner at a time", async () => {
  for (let i = 0; i < 8; i++) await upload(Buffer.from(`%PDF ${i}`));
  const runs = await Promise.all([1, 2, 3].map(() => scanDue(queue, scanner)));
  expect(runs.reduce((n, r) => n + r.clean, 0)).toBe(8);
  expect(asked).toBe(8);
});

it("removes old bytes and documents without a record, and keeps the rest", async () => {
  const [old, fresh, orphan] = [await upload(), await upload(), await upload()];
  await sql`update uploads set status = 'blocked', scanned_at = now() - interval '31 days', created_at = now() - interval '31 days' where id = ${old.upload_id}`;
  await sql`update uploads set status = 'clean' where id = ${fresh.upload_id}`;
  await sql`update uploads set created_at = now() - interval '3 days' where id = ${orphan.upload_id}`;
  await sql`delete from application_files where upload_id = ${orphan.upload_id}`;
  await quarantine((tx) => tx`select clean_uploads()`);
  expect((await sql`select upload_id from upload_files`).map((r) => r.upload_id)).toEqual([fresh.upload_id]);
  expect((await sql`select id, removed_at is not null as gone from uploads order by id`)).toEqual([{ id: old.upload_id, gone: true }, { id: fresh.upload_id, gone: false }]);
});

it("reads only the scanner's exact answers", () => {
  expect(readAnswer("stream: OK")).toEqual({ clean: true });
  for (const odd of ["", "OK", "stream: OK extra", "stream: ERROR", "UNKNOWN COMMAND"]) expect(() => readAnswer(odd)).toThrow();
});

// With a real ClamAV: REAL_CLAMD_PORT=3310 npm run test:db -- scanning
it.runIf(process.env.REAL_CLAMD_PORT)("agrees with a real ClamAV", async () => {
  const real = { ...scannerFromEnv({ CLAMD_HOST: "127.0.0.1", CLAMD_PORT: process.env.REAL_CLAMD_PORT })! };
  const eicar = ["X5O!P%@AP[4\\PZX54(P^)7CC)7}$", "EICAR-STANDARD-ANTIVIRUS-TEST-FILE", "!$H+H*"].join("");
  expect(await scanBytes(real, PDF)).toEqual({ clean: true });
  expect(await scanBytes(real, Buffer.alloc(3_000_000, 7))).toEqual({ clean: true });
  expect(await scanBytes(real, Buffer.from(eicar))).toMatchObject({ clean: false });
});
