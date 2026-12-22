# Passing percentage, student placement and teacher assignments

Migrations 0033, 0034 and 0035. They build on [PROMOTION_AND_FILTERS.md](PROMOTION_AND_FILTERS.md).

## Passing percentage

- **Where**: Exams, Configure grading, "Passing percentage". One percentage per school and academic year (`passing_policies`); each change is kept in `passing_policy_changes`.
- **Rule**: a student passes when total marks / total maximum is equal to or above the percentage. The comparison uses the exact marks, not the rounded percentage on screen.
- **Which rule applies**: the year's percentage first, else the lowest non-fail band of a grading scale the school saved itself. The app's built-in scale is not a school rule: with neither, staff see "Setup needed" and the final exam can't be published.
- The subject rule (what happens when one subject is below the mark) still applies and is shown beside the percentage.
- **Preview**: the Exams page shows the percentage, where it comes from, and pass, fail and pending counts. `judgeResults` in `src/lib/passing.ts` does the preview, the publication and the report card.
- **Published results** keep the percentage they were published with (`exams.pass_percent`). A later change to the setting doesn't touch them. Withdraw and publish again to apply a new percentage.

## One student's placement

- **Next year**: Promotions, open the student, "Change this placement". The recommended, current and selected class and section are shown. Going against the result needs the override tick, the Force Promotion permission and a reason.
- **During the year**: student page, "Change section". Same class only, from today or an earlier date in the current section, with a reason. Future dates are not supported.
- `enrollment_sections` holds the dated sections of each enrollment. Registers, attendance reports and exam rosters use the section on that date, so old attendance and results stay with the old section. Fees belong to the student and don't move.
- Capacity, class and year are checked under a lock. A retry changes nothing, and a second editor is told the student has moved.
- Records dated after the effective date are listed and must be acknowledged first.

## Teacher assignments

- **Where**: "Teacher assignments" in the menu (school admins, and coordinators with staff access), the section page, and both timetables.

| Kind | Meaning | Takes timetable periods |
| --- | --- | --- |
| Class teacher | Standing role for a class; optionally all its sections | Only with "Also teaches every timetabled period" |
| Section teacher | Standing role for one section, with or without a last day | Same |
| Full-day coverage | Every timetabled period of a class or section; every school day or chosen weekdays | Yes |
| Substitute | Stands in for everyone in a class or section, or for one teacher | Yes |

- **Who is responsible on a day** (`section_teacher_on`): substitute, then full-day teacher, then the section teacher, then the class teacher of all sections. When coverage ends, the standing teacher is responsible again.
- **Days**: Sundays and calendar holidays are left out. Timetable or holiday changes update the reserved lessons from today on.
- **Clashes** are shown with date, period and the existing assignment. They are never double-booked: staff choose another teacher or leave those periods as they are. The database also refuses two covers for one teacher in the same period.
- Reserved lessons are ordinary `cover_assignments` rows, so the daily cover planner and timetables show them.
- A covering teacher sees the section while the coverage is active and can save its register only for the days covered.
- **History**: rows in `teacher_assignments` are ended or cancelled, never deleted. "Who is responsible" answers for any day. Class teachers set before this feature count from the start of the current academic year.
- `sections.class_teacher_id` is no longer read by the app. A trigger still turns a write to it into a section teacher assignment.

## Setup for a school

1. Set the passing percentage for the current academic year.
2. Create the next academic year, and mark the final exam, before promoting.
3. Add timetables, and mark holidays in the calendar. Without a timetable, coverage records only who is responsible.

## Tests

`e2e/passing.spec.ts`, `e2e/placement.spec.ts`, `e2e/teacher-assignments.spec.ts`, and the unit tests beside `promotion-core.ts` and `assignments-core.ts`. Each e2e file creates its own school.
