/** Ids from a bulk selection: positive integers only, de-duplicated, at most 500. */
export function parseIds(values: unknown[]) {
  return [...new Set(values.flatMap((v) => String(v).split(",")).map((v) => Number(v.trim())).filter((n) => Number.isInteger(n) && n > 0))].slice(0, 500);
}


/** id of the hidden form that the student directory row checkboxes belong to */
export const STUDENT_BULK_FORM = "student-bulk";
