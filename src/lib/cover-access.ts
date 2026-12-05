import "server-only";
import { redirect } from "next/navigation";
import { getGrant } from "@/app/(app)/coordinator/grant";
import { requireSchoolUser } from "./auth";

/** School admins, and coordinators the admin has given staff operations. */
export async function requireCoverManager() {
  const user = await requireSchoolUser(["school_admin", "coordinator"]);
  if (user.role === "coordinator" && !(await getGrant(user.id)).staff) redirect("/coordinator?error=no_staff_access");
  return user;
}
