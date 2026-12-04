import { redirect } from "next/navigation";
import { listApplications } from "@/lib/data/admissions";

// The admissions queue isn't designed yet, so open the first pending application.
export default function AdmissionsIndex() {
  const [first] = listApplications();
  redirect(`/admissions/${first.id}`);
}
