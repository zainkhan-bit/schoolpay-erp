import { BuilderLayout } from "@/components/features/builder";
import { ButtonLink } from "@/components/ui/button";
import { Card, CardHeader } from "@/components/ui/card";
import { FormField, Input, Notice, Select } from "@/components/ui/form";
import { SubmitButton } from "@/components/ui/submit";
import { sql } from "@/lib/db";
import { roleConfig } from "@/lib/roles";

export const STAFF_ROLES = ["teacher", "accountant", "hr_officer", "librarian", "transport_manager", "coordinator", "school_admin"] as const;
const ERR: Record<string, string> = {
  name: "Enter the person’s full name.", email: "Enter a valid email address.", email_taken: "An account with that email already exists.", role: "Choose a role.",
  limit: "Your plan's staff limit is reached. Upgrade the plan in Billing to add more people.",
  access_expires_on: "Access expiry must be a future date.", password: "Password is too short or missing letters and numbers.",
};

/** Shared form for “Invite user” and “Create user” (Figma workflow frames). */
export async function UserForm({ schoolId, mode, action, error, min }: { schoolId: number; mode: "invite" | "create"; action: (f: FormData) => Promise<void>; error?: string; min?: string }) {
  const campuses = await sql<{ id: number; name: string }[]>`select id, name from campuses where school_id = ${schoolId} and status = 'active' order by is_main desc, name`;
  const [c] = await sql<{ invited: number; staff: number }[]>`select count(*) filter (where status = 'invited')::int as invited, count(*) filter (where role not in ('parent','student'))::int as staff from users where school_id = ${schoolId}`;
  return (
    <form action={action}>
      {error && <div className="mb-4"><Notice tone="coral">{ERR[error] ?? "Please check the form."}{error === "password" && min ? ` Use at least ${min} characters.` : ""}</Notice></div>}
      <BuilderLayout
        summary={[["Staff accounts", c.staff], ["Pending invitations", c.invited], ["Link valid for", "7 days"]]}
        steps={mode === "invite"
          ? [{ label: "Person and role", done: false }, { label: "Review role permissions", done: false }, { label: "Send invitation", done: false }]
          : [{ label: "Account details", done: false }, { label: "Require password setup", done: false }, { label: "Review permissions", done: false }]}
        actions={<><SubmitButton>{mode === "invite" ? "Send invitation" : "Create account"}</SubmitButton><ButtonLink href="/admin/roles" variant="secondary">Review role permissions</ButtonLink><ButtonLink href="/admin/users" variant="ghost">Cancel</ButtonLink></>}
      >
        <Card className="p-6">
          <CardHeader title={mode === "invite" ? "Send a secure invitation to a staff member" : "Create an authorized school account"} subtitle={mode === "invite" ? "They set their own password from the link. Nobody else sees it." : "Choose pending activation to let the person set their password, or set one now."} />
          <div className="mt-4 grid gap-4 sm:grid-cols-2">
            <FormField label="Full name" name="name"><Input id="name" name="name" required placeholder="Enter full name" /></FormField>
            <FormField label="Email" name="email"><Input id="email" name="email" type="email" required placeholder="Work email" /></FormField>
            <FormField label="Role" name="role"><Select id="role" name="role" required defaultValue=""><option value="" disabled>Select role</option>{STAFF_ROLES.map((r) => <option key={r} value={r}>{roleConfig[r].label}</option>)}</Select></FormField>
            <FormField label="Campus" name="campus_id"><Select id="campus_id" name="campus_id" defaultValue="0"><option value="0">All campuses</option>{campuses.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}</Select></FormField>
            <FormField label="Access expiry" name="access_expires_on" hint="(optional, for temporary staff)"><Input id="access_expires_on" name="access_expires_on" type="date" /></FormField>
            {mode === "create" && (
              <>
                <FormField label="Account status" name="status"><Select id="status" name="status" defaultValue="pending"><option value="pending">Pending activation (person sets password)</option><option value="active">Active now (I set a temporary password)</option></Select></FormField>
                <FormField label="Temporary password" name="password" hint="(only for active accounts)" className="sm:col-span-2"><Input id="password" name="password" type="password" autoComplete="new-password" /></FormField>
              </>
            )}
          </div>
        </Card>
      </BuilderLayout>
    </form>
  );
}
