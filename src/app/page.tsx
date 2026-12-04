import { redirect } from "next/navigation";
import { getUser } from "@/lib/auth";
import { roleConfig } from "@/lib/roles";

// Temporary: until the public site exists, send people to their workspace or sign-in.
export default async function Home() {
  const user = await getUser();
  redirect(user ? roleConfig[user.role].home : "/login");
}
