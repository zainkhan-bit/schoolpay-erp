# Move from Excel

For a school that joins at the start of a term or in the middle of a year. Open **Move from Excel** in the menu.

## Who does what

| Step | Who | What happens |
| --- | --- | --- |
| Upload and columns | School administrator | The file is read and every line is checked. Nothing is added to the school yet. |
| Classes | School administrator | Each way the file writes a class ("5A", "Class Five - A") goes to a section. Missing classes and sections can be created. |
| Lines | School administrator | Every line is Ready, Needs correction, Needs a decision or Left out. **Download the lines to correct** gives an Excel file with the school's own columns and the reason. |
| Cutover | Accountant with the fee collection permission | Enters the cutover date and the total receivable from the school's own books. It has to agree with the file to the paisa. A school without an accountant account leaves this to its administrator. |
| Import | Accountant or administrator with the fee collection permission | Lines are saved one by one. If it stops, open the import and choose **Continue**. |

## The file

`.xlsx` or `.csv`, up to 4 MB, 5,000 lines and 60 columns a sheet. Our template has the sheets Students, Fees, Balances and Instructions, but a school's own list works too: columns are recognised by their heading and can be changed. Old `.xls` files and files with a password have to be saved as `.xlsx` first. Formulas are not run: the result Excel saved is used. A formula without a saved result needs correction.

- Dates are read day first: 03/04/2015 is 3 April 2015. A day that doesn't exist needs correction.
- Children with the same guardian phone (last ten digits) get the same guardian, also when the guardian is already in SchoolPay.
- A student without an admission number gets the next one.
- A line with an admission number or a name and date of birth that is already in SchoolPay needs a decision: the same student (only the balance is added), a new student, or leave out.
- The "Monthly fee" column is only compared with the class's fee structure. Concessions are not created: add them after the import.
- A negative balance (paid in advance) is refused, because SchoolPay doesn't hold advances.

## Opening balances

An opening balance becomes an invoice of its own kind (`invoices.kind = 'opening'`, number `OB-…`), due on the cutover date. It is collected, refunded and reported by the same rules as any invoice. No late fee is added. The invoice and `opening_balances` keep the file, the line, the school's own reference, the cutover date and who approved it. One student can have one opening balance.

The cutover date can't be in the future or before the current academic year.

## Stopping and repeating

Each line is one database transaction and has a stable key (admission number, or name, birth date and phone). A line that fails is undone completely, shows the reason, and can be tried again or left out. Two windows can run the same import. If the same file is uploaded again, lines that were imported are left out. A changed balance for a student who was already imported is refused.

Before the import starts, the accountant can withdraw the approval. After it has started, imported lines stay: correct a student on the student's page.

Cancelling an import deletes the lines of the file. Deleting a student's personal data also clears that student's import lines.

Code: `src/lib/spreadsheet.ts` (files), `src/lib/import-core.ts` (rules), `src/lib/import.ts` (database), `src/app/(app)/(common)/move-from-excel`. Tests: `src/lib/import-core.test.ts`, `e2e/move-from-excel.spec.ts`.
