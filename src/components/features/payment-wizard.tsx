import Link from "next/link";

export const WIZARD = [["method", "Choose a method"], ["details", "Account details"], ["verify", "Verify setup"], ["preview", "Preview checkout"], ["enable", "Enable and order"]] as const;
export type WizardStep = (typeof WIZARD)[number][0];

/** The five setup steps. Steps up to `reached` can be opened again. */
export function WizardSteps({ current, id, reached }: { current: WizardStep; id?: number; reached?: number }) {
  return (
    <nav aria-label="Setup steps" className="mb-6">
      <ol className="flex flex-wrap gap-x-6 gap-y-3">
        {WIZARD.map(([key, label], i) => {
          const here = key === current, open = id !== undefined && i > 0 && i <= (reached ?? 0) && !here;
          const body = <><span className={`flex size-6 items-center justify-center rounded-full text-[11px] font-bold ${here ? "bg-brand text-paper" : "bg-mint text-brand"}`}>{i + 1}</span><span className={here ? "text-ink" : "text-muted"}>{label}</span></>;
          return <li key={key} aria-current={here ? "step" : undefined} className="text-[12px] font-bold">{open ? <Link href={`/accountant/gateways/${id}?step=${key}`} className="flex items-center gap-2 hover:underline">{body}</Link> : <span className="flex items-center gap-2">{body}</span>}</li>;
        })}
      </ol>
    </nav>
  );
}
