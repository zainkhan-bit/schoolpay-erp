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
        heading: "Workspace",
        items: [
          { label: "Platform overview", href: "/platform" },
          { label: "Schools", href: "/platform/schools" },
          { label: "Signup requests", href: "/platform/signup-requests" },
          { label: "Demo requests", href: "/platform/demo-requests" },
          { label: "Subscription plans", href: "/platform/plans" },
          { label: "Subscriptions & billing", href: "/platform/billing" },
          { label: "Audit & health", href: "/platform/audit" },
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
        heading: "Main workspace",
        items: [
          { label: "Overview", href: "/admin" },
          { label: "Students", href: "/admin/students" },
          { label: "Admissions", href: "/admin/admissions" },
          { label: "Academics", href: "/admin/academics" },
          { label: "Timetable", href: "/admin/timetable" },
          { label: "Academic calendar", href: "/calendar" },
          { label: "Cover & substitutes", href: "/cover" },
          { label: "Attendance", href: "/admin/attendance" },
          { label: "Fees & accounts", href: "/admin/fees" },
          { label: "Staff & payroll", href: "/admin/payroll" },
          { label: "Exams & results", href: "/admin/exams" },
          { label: "Documents", href: "/admin/documents" },
          { label: "Library", href: "/admin/library" },
          { label: "Announcements", href: "/admin/announcements" },
          { label: "Complaints", href: "/admin/complaints" },
          { label: "Reports", href: "/admin/reports" },
          { label: "Bulk printing", href: "/print" },
        ],
      },
      {
        heading: "Configure",
        items: [
          { label: "School setup", href: "/admin/setup" },
          { label: "Campuses & branches", href: "/admin/campuses" },
          { label: "Users & invitations", href: "/admin/users" },
          { label: "Coordinators", href: "/admin/coordinators" },
          { label: "Subscription", href: "/admin/billing" },
          { label: "AI assistant", href: "/admin/assistant" },
          { label: "Biometric devices", href: "/admin/devices" },
          { label: "Roles & permissions", href: "/admin/roles" },
          { label: "Notifications", href: "/admin/notifications" },
          { label: "Settings & security", href: "/admin/settings" },
          { label: "Support", href: "/support" },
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
        heading: "My workspace",
        items: [
          { label: "My dashboard", href: "/teacher" },
          { label: "Attendance", href: "/teacher/attendance" },
          { label: "Gradebook", href: "/teacher/gradebook" },
          { label: "Homework", href: "/teacher/homework" },
          { label: "Timetable", href: "/teacher/timetable" },
          { label: "Course content", href: "/teacher/content" },
          { label: "Print sheets", href: "/print" },
          { label: "Academic calendar", href: "/calendar" },
          { label: "Messages", href: "/inbox" },
        ],
      },
      {
        heading: "Me",
        items: [
          { label: "My attendance", href: "/my-attendance" },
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
        heading: "My workspace",
        items: [
          { label: "Finance dashboard", href: "/accountant" },
          { label: "Receive payment", href: "/accountant/collect" },
          { label: "Cash book", href: "/accountant/cash-book" },
          { label: "Invoices", href: "/accountant/invoices" },
          { label: "Print fee vouchers", href: "/print" },
          { label: "Expenses", href: "/accountant/expenses" },
          { label: "Reconciliation", href: "/accountant/reconciliation" },
          { label: "Refunds", href: "/accountant/refunds" },
          { label: "Payment gateways", href: "/accountant/gateways" },
          { label: "Academic calendar", href: "/calendar" },
        ],
      },
      {
        heading: "Me",
        items: [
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
        heading: "My workspace",
        items: [
          { label: "HR dashboard", href: "/hr" },
          { label: "Employees", href: "/hr/employees" },
          { label: "Staff attendance", href: "/hr/attendance" },
          { label: "Leave & payroll", href: "/hr/leave" },
          { label: "Offer & appointment letters", href: "/hr/letters" },
          { label: "Academic calendar", href: "/calendar" },
        ],
      },
      {
        heading: "Me",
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
        heading: "My workspace",
        items: [
          { label: "Library dashboard", href: "/library" },
          { label: "Catalog", href: "/library/catalog" },
          { label: "Issue & return", href: "/library/issue" },
          { label: "Academic calendar", href: "/calendar" },
        ],
      },
      {
        heading: "Me",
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
        heading: "My workspace",
        items: [
          { label: "Dashboard", href: "/transport" },
          { label: "Routes & stops", href: "/transport/routes" },
          { label: "Vehicles & drivers", href: "/transport/vehicles" },
          { label: "Student assignments", href: "/transport/assignments" },
          { label: "GPS live tracking", href: "/transport/tracking" },
          { label: "Trip attendance", href: "/transport/trips" },
          { label: "Academic calendar", href: "/calendar" },
        ],
      },
      {
        heading: "Me",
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
        heading: "Family",
        items: [
          { label: "Home", href: "/parent" },
          { label: "Child overview", href: "/parent/child" },
          { label: "Fees & receipts", href: "/parent/fees" },
          { label: "Attendance", href: "/parent/attendance" },
          { label: "Results & messages", href: "/parent/results" },
          { label: "Bus tracking", href: "/parent/transport" },
          { label: "Academic calendar", href: "/calendar" },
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
        heading: "My school",
        items: [
          { label: "Home", href: "/student" },
          { label: "Homework", href: "/student/homework" },
          { label: "Timetable", href: "/student/timetable" },
          { label: "Results", href: "/student/results" },
          { label: "Learning resources", href: "/student/resources" },
          { label: "Documents & notices", href: "/student/documents" },
          { label: "Academic calendar", href: "/calendar" },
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
        heading: "Workspace",
        items: [
          { label: "Overview", href: "/coordinator" },
          { label: "Students", href: "/coordinator/students" },
          { label: "Staff attendance & QR", href: "/coordinator/qr" },
          { label: "Cover & substitutes", href: "/cover" },
          { label: "Academic calendar", href: "/calendar" },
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
