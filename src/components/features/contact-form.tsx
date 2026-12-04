import { FormField, Input, Notice, Textarea } from "@/components/ui/form";
import { SubmitButton } from "@/components/ui/submit";
import { sendContact } from "@/app/(site)/actions";

const ERRORS: Record<string, string> = { name: "Enter your name.", email: "Enter a valid email address.", message: "Write a message of at least 10 characters.", school_name: "Enter your school’s name.", rate: "You’ve sent several messages already. We’ll reply soon.", website: "Please try again." };

export function ContactForm({ kind, sent, error }: { kind: "contact" | "demo"; sent: boolean; error?: string }) {
  if (sent) return <Notice>Thank you. We’ve received your {kind === "demo" ? "demo request" : "message"} and will reply by email within one working day.</Notice>;
  return (
    <form action={sendContact.bind(null, kind)} className="grid gap-4 md:grid-cols-2">
      {error && <div className="md:col-span-2"><Notice tone="coral">{ERRORS[error] ?? "Check the form and try again."}</Notice></div>}
      <FormField label="Your name" name="name"><Input id="name" name="name" required autoComplete="name" /></FormField>
      <FormField label="Email" name="email"><Input id="email" name="email" type="email" required autoComplete="email" /></FormField>
      <FormField label="Phone (optional)" name="phone"><Input id="phone" name="phone" autoComplete="tel" /></FormField>
      <FormField label={kind === "demo" ? "School name" : "School (optional)"} name="school_name"><Input id="school_name" name="school_name" required={kind === "demo"} /></FormField>
      <FormField label={kind === "demo" ? "What would you like to see?" : "Message"} name="message" className="md:col-span-2"><Textarea id="message" name="message" rows={5} required minLength={10} maxLength={2000} placeholder={kind === "demo" ? "e.g. 900 students, two campuses, we want online fee payments and transport tracking" : ""} /></FormField>
      <div aria-hidden className="hidden"><label>Leave empty<input name="website" tabIndex={-1} autoComplete="off" /></label></div>
      <div className="md:col-span-2"><SubmitButton pendingText="Sending…">{kind === "demo" ? "Request demo" : "Send message"}</SubmitButton></div>
    </form>
  );
}
