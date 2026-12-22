export const ROLES = [
  "super_admin",
  "school_admin",
  "teacher",
  "accountant",
  "hr_officer",
  "librarian",
  "transport_manager",
  "parent",
  "student",
  "coordinator",
] as const;
export type Role = (typeof ROLES)[number];

export type NavItem = { label: string; href: string };
export type NavGroup = { heading: string; items: NavItem[] };

type RoleConfig = {
  label: string;
  home: string;
  /** URL prefix this role's workspace lives under */
  base: string;
  breadcrumb: string;
  nav: NavGroup[];
};

export const roleConfig: Record<Role, RoleConfig> = {
  super_admin: {
    label: "Super Admin",
    home: "/platform",
    base: "/platform",
    breadcrumb: "Super admin",
    nav: [
      {
        heading: "Main",
        items: [
          { label: "Platform overview", href: "/platform" },
        ],
      },
      {
        heading: "People Management",
        items: [
          { label: "Schools", href: "/platform/schools" },
        ],
      },
      {
        heading: "System & Configuration",
        items: [
          { label: "Signup requests", href: "/platform/signup-requests" },
          { label: "Demo requests", href: "/platform/demo-requests" },
          { label: "Subscription plans", href: "/platform/plans" },
          { label: "Subscriptions & billing", href: "/platform/billing" },
        ],
      },
      {
        heading: "Reports & Analytics",
        items: [
          { label: "Audit & health", href: "/platform/audit" },
          { label: "Backups & recovery", href: "/platform/backups" },
        ],
      },
      {
        heading: "Communication",
        items: [
          { label: "Support tickets", href: "/support" },
        ],
      },
    ],
  },
  school_admin: {
    label: "School administrator",
    home: "/admin",
    base: "/admin",
    breadcrumb: "Administration",
    nav: [
      {
        heading: "Main",
        items: [
          { label: "Overview", href: "/admin" },
        ],
      },
      {
        heading: "People Management",
        items: [
          { label: "Students", href: "/admin/students" },
          { label: "Admissions", href: "/admin/admissions" },
          { label: "Student transfers", href: "/admin/transfers" },
        ],
      },
      {
        heading: "Academics",
        items: [
          { label: "Academics", href: "/admin/academics" },
          { label: "Promotions", href: "/admin/promotions" },
          { label: "Library", href: "/admin/library" },
        ],
      },
      {
        heading: "School Operations",
        items: [
          { label: "Timetable", href: "/admin/timetable" },
          { label: "Academic calendar", href: "/calendar" },
          { label: "Cover & substitutes", href: "/cover" },
          { label: "Teacher assignments", href: "/cover/assignments" },
          { label: "Attendance", href: "/admin/attendance" },
          { label: "Documents", href: "/admin/documents" },
        ],
      },
      {
        heading: "Finance & Accounts",
        items: [
          { label: "Fees & accounts", href: "/admin/fees" },
          { label: "Fee records", href: "/accountant/fees" },
          { label: "Reconciliation", href: "/accountant/reconciliation" },
          { label: "Month-end close", href: "/accountant/month-end" },
          { label: "Payment gateways", href: "/accountant/gateways" },
          { label: "Move from Excel", href: "/move-from-excel" },
          { label: "Staff & payroll", href: "/admin/payroll" },
        ],
      },
      {
        heading: "Reports & Analytics",
        items: [
          { label: "Exams & results", href: "/admin/exams" },
          { label: "Reports", href: "/admin/reports" },
        ],
      },
      {
        heading: "System & Configuration",
        items: [
          { label: "Bulk printing", href: "/print" },
          { label: "Settings & security", href: "/admin/settings" },
          { label: "Users & invitations", href: "/admin/users" },
          { label: "Roles & permissions", href: "/admin/roles" },
          { label: "Biometric devices", href: "/admin/devices" },
          { label: "Upload safety", href: "/admin/uploads" },
        ],
      },
      {
        heading: "Communication",
        items: [
          { label: "Announcements", href: "/admin/announcements" },
          { label: "Notifications", href: "/admin/notifications" },
          { label: "Complaints", href: "/admin/complaints" },
        ],
      },
    ],
  },
  teacher: {
    label: "Teacher",
    home: "/teacher",
    base: "/teacher",
    breadcrumb: "Teacher",
    nav: [
      {
        heading: "Main",
        items: [
          { label: "My dashboard", href: "/teacher" },
        ],
      },
      {
        heading: "School Operations",
        items: [
          { label: "Attendance", href: "/teacher/attendance" },
          { label: "Timetable", href: "/teacher/timetable" },
          { label: "Course content", href: "/teacher/content" },
          { label: "Gradebook", href: "/teacher/gradebook" },
          { label: "Homework", href: "/teacher/homework" },
          { label: "Print sheets", href: "/print" },
          { label: "Academic calendar", href: "/calendar" },
          { label: "My attendance", href: "/my-attendance" },
        ],
      },
      {
        heading: "Communication",
        items: [
          { label: "Messages", href: "/inbox" },
          { label: "Complaints", href: "/complaints" },
          { label: "Support", href: "/support" },
        ],
      },
    ],
  },
  accountant: {
    label: "Accountant",
    home: "/accountant",
    base: "/accountant",
    breadcrumb: "Finance",
    nav: [
      {
        heading: "Finance & Accounts",
        items: [
          { label: "Finance dashboard", href: "/accountant" },
          { label: "Receive payment", href: "/accountant/collect" },
          { label: "Cash book", href: "/accountant/cash-book" },
          { label: "Invoices", href: "/accountant/invoices" },
          { label: "Fee records", href: "/accountant/fees" },
          { label: "Fee structure", href: "/accountant/fee-structure" },
          { label: "Concessions", href: "/accountant/concessions" },
          { label: "Print fee vouchers", href: "/print" },
          { label: "Expenses", href: "/accountant/expenses" },
          { label: "Reconciliation", href: "/accountant/reconciliation" },
          { label: "Month-end close", href: "/accountant/month-end" },
          { label: "Refunds", href: "/accountant/refunds" },
          { label: "Payment gateways", href: "/accountant/gateways" },
          { label: "Move from Excel", href: "/move-from-excel" },
        ],
      },
      {
        heading: "Communication",
        items: [
          { label: "Academic calendar", href: "/calendar" },
          { label: "My attendance", href: "/my-attendance" },
          { label: "Complaints", href: "/complaints" },
          { label: "Support", href: "/support" },
        ],
      },
    ],
  },
  hr_officer: {
    label: "HR officer",
    home: "/hr",
    base: "/hr",
    breadcrumb: "Human resources",
    nav: [
      {
        heading: "School Operations",
        items: [
          { label: "HR dashboard", href: "/hr" },
          { label: "Staff attendance", href: "/hr/attendance" },
          { label: "Leave & payroll", href: "/hr/leave" },
          { label: "Offer & appointment letters", href: "/hr/letters" },
          { label: "Academic calendar", href: "/calendar" },
        ],
      },
      {
        heading: "People Management",
        items: [
          { label: "Employees", href: "/hr/employees" },
        ],
      },
      {
        heading: "Communication",
        items: [
          { label: "My attendance", href: "/my-attendance" },
          { label: "Complaints", href: "/complaints" },
          { label: "Support", href: "/support" },
        ],
      },
    ],
  },
  librarian: {
    label: "Librarian",
    home: "/library",
    base: "/library",
    breadcrumb: "Library",
    nav: [
      {
        heading: "School Operations",
        items: [
          { label: "Library dashboard", href: "/library" },
          { label: "Academic calendar", href: "/calendar" },
        ],
      },
      {
        heading: "People Management",
        items: [
          { label: "Catalog", href: "/library/catalog" },
          { label: "Issue & return", href: "/library/issue" },
        ],
      },
      {
        heading: "Communication",
        items: [
          { label: "My attendance", href: "/my-attendance" },
          { label: "Complaints", href: "/complaints" },
          { label: "Support", href: "/support" },
        ],
      },
    ],
  },
  transport_manager: {
    label: "Transport manager",
    home: "/transport",
    base: "/transport",
    breadcrumb: "Transport",
    nav: [
      {
        heading: "School Operations",
        items: [
          { label: "Routes & stops", href: "/transport/routes" },
          { label: "Vehicles & drivers", href: "/transport/vehicles" },
          { label: "Student assignments", href: "/transport/assignments" },
          { label: "GPS live tracking", href: "/transport/tracking" },
          { label: "Trip attendance", href: "/transport/trips" },
          { label: "Academic calendar", href: "/calendar" },
        ],
      },
      {
        heading: "Communication",
        items: [
          { label: "My attendance", href: "/my-attendance" },
          { label: "Complaints", href: "/complaints" },
          { label: "Support", href: "/support" },
        ],
      },
    ],
  },
  parent: {
    label: "Parent",
    home: "/parent",
    base: "/parent",
    breadcrumb: "Parent portal",
    nav: [
      {
        heading: "Main",
        items: [
          { label: "Home", href: "/parent" },
        ],
      },
      {
        heading: "Finance & Accounts",
        items: [
          { label: "Fees & receipts", href: "/parent/fees" },
        ],
      },
      {
        heading: "School Operations",
        items: [
          { label: "Child overview", href: "/parent/child" },
          { label: "Attendance", href: "/parent/attendance" },
          { label: "Bus tracking", href: "/parent/transport" },
          { label: "Academic calendar", href: "/calendar" },
        ],
      },
      {
        heading: "Communication",
        items: [
          { label: "Results & messages", href: "/parent/results" },
          { label: "Messages", href: "/inbox" },
          { label: "Complaints", href: "/complaints" },
          { label: "Support", href: "/support" },
        ],
      },
    ],
  },
  student: {
    label: "Student",
    home: "/student",
    base: "/student",
    breadcrumb: "Student portal",
    nav: [
      {
        heading: "School Operations",
        items: [
          { label: "Home", href: "/student" },
          { label: "Homework", href: "/student/homework" },
          { label: "Timetable", href: "/student/timetable" },
          { label: "Results", href: "/student/results" },
          { label: "Fees & receipts", href: "/student/fees" },
          { label: "Learning resources", href: "/student/resources" },
          { label: "Documents & notices", href: "/student/documents" },
          { label: "Academic calendar", href: "/calendar" },
        ],
      },
      {
        heading: "Communication",
        items: [
          { label: "Complaints", href: "/complaints" },
          { label: "Support", href: "/support" },
        ],
      },
    ],
  },
  coordinator: {
    label: "Coordinator",
    home: "/coordinator",
    base: "/coordinator",
    breadcrumb: "Coordinator",
    nav: [
      {
        heading: "People Management",
        items: [
          { label: "Students", href: "/coordinator/students" },
          { label: "Staff attendance & QR", href: "/coordinator/qr" },
        ],
      },
      {
        heading: "School Operations",
        items: [
          { label: "Cover & substitutes", href: "/cover" },
          { label: "Teacher assignments", href: "/cover/assignments" },
          { label: "Academic calendar", href: "/calendar" },
        ],
      },
      {
        heading: "Communication",
        items: [
          { label: "Complaints", href: "/coordinator/complaints" },
          { label: "Messages", href: "/inbox" },
          { label: "Support", href: "/support" },
        ],
      },
    ],
  },
};

/** Workspace prefixes and the roles allowed in each. */
export const areaRoles: Record<string, Role[]> = {
  "/platform": ["super_admin"],
  "/admin": ["school_admin"],
  "/teacher": ["teacher"],
  "/accountant": ["accountant", "school_admin"],
  "/hr": ["hr_officer", "school_admin"],
  "/library": ["librarian", "school_admin"],
  "/transport": ["transport_manager", "school_admin"],
  "/parent": ["parent"],
  "/student": ["student"],
  "/coordinator": ["coordinator"],
};