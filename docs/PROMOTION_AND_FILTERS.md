# Report filters and student promotion

## Filters

`FilterBar` (`src/components/ui/filter-bar.tsx`) is shared by fee records, students, transfers and reports. Every filter is
a URL parameter, read on the server (`src/lib/school-filters.ts`) and applied before counting and paging. Totals and CSV
exports use the same conditions as the list.

* Presets are calendar periods in the **school's time zone**. Weeks start on **Monday**. The last day of a range is included.
* Fees can be filtered by **due date**, by **payment date**, or as the **balance at the end of the range**. The last one
  replays payments and refunds up to that day. Reversed receipts don't count as collected.
* Students use `student_enrollments` for the chosen year. Class history starts with the year that was current when
  migration 0031 ran. Earlier years have no stored classes, and the page says so.
* Transfers are applied as soon as they are recorded. "Pending" means the effective date is still to come.

## Enrollment years (migration 0031)

`student_enrollments` has one row per student and academic year (unique in the database). `students` stays the live record
and a trigger keeps the current year's row in step with it. Exams belong to a year, and one exam per year can be the
**final exam** (Exams & results → "Use as final exam"). Mark sheets, result sheets and report cards read the `exam_roster`
view, so an old result keeps the class the student was in.

## Promotion (migration 0032)

Publishing the final exam runs `reevaluateExam` → `evaluateYear` (`src/lib/promotion.ts`); the rules are pure functions in
`src/lib/promotion-core.ts`.

| Situation | What happens |
| --- | --- |
| Passed, place available | Place in the next year, held as `upcoming` until that year is made current |
| Did not pass | Waits for staff: confirm repeat, or force |
| Passed overall, below the pass mark in a subject | Staff decide. A school can choose "not passed" or "ignore" under Configure grading |
| Marks missing, result withheld or supplementary exam | Waits; checked again when marks are entered or the hold is released |
| Highest class, passed | Staff confirm "Complete school" (status `graduated`) |
| Transferred out, withdrawn or archived | Not included; the recorded reason is shown |
| No next year, no next class, section full, already enrolled | Blocked with that reason; fix it and choose "Check again" |
| Result corrected or withdrawn after the decision | Flagged. Nobody is moved until staff choose |

* **Pass mark**: the lowest band of the school's grading scale that isn't a fail (40% by default). Absent counts as 0.
* **Next class**: one grade up, same section name, or that class's first section. Places go in roll number order.
* **Force promotion** (school admin only) needs a class and a reason of 10+ characters. It can override a failing,
  undecided or pending result. It can't override a full section, a missing year, an existing enrollment or a student who left.
* **Safe to repeat**: a run holds one lock per school, each class is one transaction, and the unique key allows one
  enrollment per student and year. Bulk actions use one transaction per student.
* **Corrections** show the attendance, invoices, marks and homework recorded in the new class. They stay with the student.
  Invoices already issued are not recalculated.
* **Starting a year** closes the finished year's rows, makes held places live and keeps undecided students in their class
  (`carried_over`) until someone decides.
* `promotion_events` (who decided what, and why) and `exam_mark_history` (marks changed after publishing) are append-only.
