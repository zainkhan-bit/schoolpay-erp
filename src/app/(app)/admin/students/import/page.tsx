import { redirect } from "next/navigation";

/** The old CSV import. Kept so saved links still work. */
export default function ImportPage() { redirect("/move-from-excel"); }
