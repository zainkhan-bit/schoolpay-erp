/** Logins that can be created together with an employee record. HR can't open an account that handles money or staff records: that takes the school admin. */
const EVERYDAY = [["teacher", "Teacher"], ["librarian", "Librarian"], ["transport_manager", "Transport manager"]] as const;
const SENSITIVE = [["accountant", "Accountant"], ["hr_officer", "HR officer"]] as const;

export const loginRoleOptions = (creator: string): (readonly [role: string, label: string])[] => (creator === "school_admin" ? [...EVERYDAY, ...SENSITIVE] : [...EVERYDAY]);
export const loginRolesFor = (creator: string) => loginRoleOptions(creator).map(([role]) => role);
