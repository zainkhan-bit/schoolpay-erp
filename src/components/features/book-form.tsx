import { Card, CardHeader } from "@/components/ui/card";
import { FormField, Input } from "@/components/ui/form";
import { SubmitButton } from "@/components/ui/submit";
import type { Book } from "@/lib/queries/library";

export function BookForm({ action, book }: { action: (f: FormData) => Promise<void>; book?: Book }) {
  return (
    <Card className="p-6">
      <CardHeader title={book ? "Edit record" : "New catalog item"} />
      <form action={action} className="mt-4 grid gap-4 sm:grid-cols-2">
        <FormField label="Title" name="title" className="sm:col-span-2"><Input id="title" name="title" defaultValue={book?.title} required /></FormField>
        <FormField label="Author" name="author"><Input id="author" name="author" defaultValue={book?.author} required /></FormField>
        <FormField label="ISBN" name="isbn"><Input id="isbn" name="isbn" defaultValue={book?.isbn} /></FormField>
        <FormField label="Category" name="category"><Input id="category" name="category" defaultValue={book?.category ?? "Fiction"} list="cats" required /><datalist id="cats">{["Fiction", "Textbook", "Reference", "Science", "History", "Islamic Studies", "Urdu Adab"].map((c) => <option key={c} value={c} />)}</datalist></FormField>
        <FormField label="Shelf" name="shelf"><Input id="shelf" name="shelf" defaultValue={book?.shelf} placeholder="FIC-A-08" /></FormField>
        <FormField label="Copies" name="copies"><Input id="copies" name="copies" type="number" min={1} defaultValue={book?.copies ?? 1} required /></FormField>
        <div className="sm:col-span-2"><SubmitButton pendingText="Saving…">Save record</SubmitButton></div>
      </form>
    </Card>
  );
}
