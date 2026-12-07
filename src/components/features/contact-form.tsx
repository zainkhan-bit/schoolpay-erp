import { FormField, Input, Notice, Select, Textarea } from "@/components/ui/form";
import { SubmitButton } from "@/components/ui/submit";
import { sendContact } from "@/app/(site)/actions";
import { DEMO_SLOTS } from "@/lib/demo-requests";
import { todayISO } from "@/lib/format";

const ERRORS: Record<string, string> = {
  name: "Enter your name.",
  email: "Enter a valid email address.",
  phone: "Enter a phone number we can call, e.g. 0300 1234567.",
  city: "Enter your city.",
  preferred_date: "Pick a day from today onwards.",
  preferred_slot: "Pick a time from the list.",
  message: "Write a message of at least 10 characters.",
  school_name: "Enter your school’s name.",
  rate: "You’ve sent several requests already. We’ll reply soon.",
  website: "Please try again.",
};

export function ContactForm({ kind, sent, error }: { kind: "contact" | "demo"; sent: boolean; error?: string }) {
  const demo = kind === "demo";
  if (sent)
    return (
      <Notice>
        {demo
          ? "Thank you. Your demo is booked as a request. We’ll call or email you within one working day to confirm the time."
          : "Thank you. We’ve received your message and will reply by email within one working day."}
      </Notice>
    );
  return (
    <form action={sendContact.bind(null, kind)} className="grid gap-4 md:grid-cols-2">
      {error && <div className="md:col-span-2"><Notice tone="coral">{ERRORS[error] ?? "Check the form and try again."}</Notice></div>}
      <FormField label="Your name" name="name"><Input id="name" name="name" required minLength={2} maxLength={80} autoComplete="name" /></FormField>
      <FormField label={demo ? "School name" : "School (optional)"} name="school_name"><Input id="school_name" name="school_name" required={demo} maxLength={120} autoComplete="organization" /></FormField>
      {demo && <FormField label="City" name="city"><Input id="city" name="city" required minLength={2} maxLength={60} autoComplete="address-level2" placeholder="e.g. Islamabad" /></FormField>}
      <FormField label={demo ? "Phone" : "Phone (optional)"} name="phone"><Input id="phone" name="phone" type="tel" required={demo} maxLength={30} autoComplete="tel" placeholder="0300 1234567" /></FormField>
      <FormField label="Email" name="email" className={demo ? "md:col-span-2" : ""}><Input id="email" name="email" type="email" required autoComplete="email" /></FormField>
      {demo && (
        <>
          <FormField label="Preferred day" name="preferred_date" hint="(optional)"><Input id="preferred_date" name="preferred_date" type="date" min={todayISO()} /></FormField>
          <FormField label="Preferred time" name="preferred_slot" hint="(Pakistan time)">
            <Select id="preferred_slot" name="preferred_slot" defaultValue="">
              <option value="">Any time</option>
              {DEMO_SLOTS.map((s) => <option key={s} value={s}>{s}</option>)}
            </Select>
          </FormField>
        </>
      )}
      <FormField label={demo ? "What would you like to see? (optional)" : "Message"} name="message" className="md:col-span-2">
        <Textarea id="message" name="message" rows={demo ? 3 : 5} required={!demo} minLength={demo ? undefined : 10} maxLength={2000} placeholder={demo ? "e.g. 900 students, two campuses, we want online fee payments and transport tracking" : ""} />
      </FormField>
      <div aria-hidden className="hidden"><label>Leave empty<input name="website" tabIndex={-1} autoComplete="off" /></label></div>
      <div className="md:col-span-2"><SubmitButton pendingText={demo ? "Booking…" : "Sending…"}>{demo ? "Book my demo" : "Send message"}</SubmitButton></div>
    </form>
  );
}
