# Fee billing and payroll

## What an invoice run bills

Accounts office, **Invoices, Generate invoices**. Preview shows the totals for each kind of fee and writes nothing. A run bills every active student for what is still missing in the chosen month, on one invoice.

| Fee head | Billed | Missed? |
| --- | --- | --- |
| Monthly | once a month | choose that month again |
| Per term | once a term | the next run in the same term adds it |
| Yearly | once an academic year | the next run in the same year adds it |
| One time | once, for students who joined in the current academic year and weren't imported | the next run in that year adds it |
| Transport | each month, the monthly fee of the student's bus route | choose that month again |

- A year's months are shared evenly between its terms, for example three terms of four months. A month belongs to the academic year that began last. Without an academic year, term and yearly heads are not billed and the preview says so.
- Approved concessions reduce the monthly heads. Term, yearly and one-time heads and transport are billed in full.
- Approving an admission makes the first invoice by the same rules.
- `invoice_lines.covers` records the month, term or year of a line. Lines from before this column count for the month, term or year in which their invoice was issued.

## Payroll

- A run is made for one month, up to the current one. Each month has one run.
- Absences are the days marked absent in that month in the staff register, at a thirtieth of the basic salary each, never more than the salary.
- **Payroll rules** (school admin) hold the percentage taken from the basic salary and its name on the payslip. It is 0 until the school sets it. The app doesn't work out income tax: brackets depend on the person and the year.
- People who joined after the month are left out. Someone who joined during the month gets the full month.
- **Recalculate draft** works a draft out again after attendance, salaries or rules changed. Held payslips stay held.
- A payslip on hold is left out when the run is paid. Release it later and press **Pay**: it gets its own expense and cash-book entry.
- HR can't hold, release or pay their own payslip, or change their own salary.

## Approval limits

**Expenses, Approval limits** (school admin): the largest own expense an accountant may approve alone (PKR 50,000 at first) and the largest concession approved without the school admin (25% at first). 0 means every request needs a second person.
