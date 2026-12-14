import { expect, test } from "@playwright/test";
import postgres from "postgres";
import { signIn } from "./helpers";

test("signup rejection previews the decision and queues one applicant email", async ({ page }) => {
  const sql = postgres(process.env.DATABASE_URL ?? "postgres://schoolpay:schoolpay@localhost/schoolpay", { max: 1 });
  const email = `signup-test-${Date.now()}@example.com`;
  const [request] = await sql<{ id: number }[]>`
    insert into signup_requests (school_name, contact_name, email, city)
    values ('Signup tests school', 'Test Applicant', ${email}, 'Lahore') returning id`;
  try {
    await signIn(page, "super@schoolpay.pk");
    await page.goto(`/platform/signup-requests?open=${request.id}`);
    await expect(page.getByRole("button", { name: "Approve & provision" })).toBeDisabled();
    await page.locator("summary").filter({ hasText: "Reject request" }).click();
    const submit = page.getByRole("button", { name: "Reject request" });
    await expect(submit).toBeDisabled();
    await page.locator("details[open]").getByLabel("Reason").fill("Registration documents could not be verified.");
    await expect(page.getByText("Dear Test Applicant, Registration documents could not be verified.")).toBeVisible();
    await submit.click();
    await expect(page.getByText("Applicant email queued.")).toBeVisible();
    const [decision] = await sql`select status from signup_requests where id = ${request.id}`;
    expect(decision.status).toBe("rejected");
    const queued = await sql`select id from notification_deliveries where category = 'signup' and recipient = ${email}`;
    expect(queued).toHaveLength(1);
  } finally {
    await sql`delete from notification_deliveries where category = 'signup' and recipient = ${email}`;
    await sql`delete from signup_requests where id = ${request.id}`;
    await sql.end();
  }
});
