/** Shown to everyone alike, so it says nothing about the account that was asked for. */
export function RecoveryOptions() {
  return (
    <section aria-labelledby="other-ways" className="mt-6 rounded-12 bg-canvas p-4 text-[12px] text-muted">
      <h2 id="other-ways" className="font-bold text-ink">No email, or no verified personal email on your account?</h2>
      <ul className="mt-2 flex list-disc flex-col gap-1 ps-5">
        <li><b className="text-ink">Students:</b> ask your parent or guardian to sign in, open your page and choose “Help reset password”. Or ask your school office.</li>
        <li><b className="text-ink">Parents and staff:</b> ask your school office for a new password link.</li>
        <li><b className="text-ink">School administrators:</b> ask another administrator of your school, or contact School Pay support.</li>
      </ul>
      <p className="mt-2">A school login ID is only for signing in. Emails sent to it don’t arrive anywhere, so a link never goes there.</p>
    </section>
  );
}
