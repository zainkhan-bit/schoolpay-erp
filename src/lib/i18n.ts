import type { NavGroup } from "./roles";

/** Urdu labels for the workspace navigation. Anything not listed stays in English. */
const UR: Record<string, string> = {
  "Workspace": "ورک اسپیس", "Main workspace": "مرکزی ورک اسپیس", "Configure": "ترتیبات", "My workspace": "میری ورک اسپیس", "Me": "میں",
  "Family": "خاندان", "My school": "میرا اسکول", "Overview": "جائزہ", "Students": "طلبہ", "Admissions": "داخلے", "Academics": "تعلیمی امور",
  "Timetable": "ٹائم ٹیبل", "Attendance": "حاضری", "Fees & accounts": "فیس اور حسابات", "Staff & payroll": "عملہ اور تنخواہ",
  "Exams & results": "امتحانات اور نتائج", "Documents": "دستاویزات", "Library": "لائبریری", "Announcements": "اعلانات", "Complaints": "شکایات",
  "Reports": "رپورٹس", "School setup": "اسکول سیٹ اپ", "Campuses & branches": "کیمپس اور شاخیں", "Users & invitations": "صارفین اور دعوت نامے",
  "Coordinators": "کوآرڈینیٹرز", "Subscription": "سبسکرپشن", "AI assistant": "اے آئی معاون", "Biometric devices": "بایومیٹرک آلات",
  "Roles & permissions": "کردار اور اجازتیں", "Notifications": "اطلاعات", "Settings & security": "ترتیبات اور سیکیورٹی", "Support": "معاونت",
  "My dashboard": "میرا ڈیش بورڈ", "Gradebook": "گریڈ بک", "Homework": "ہوم ورک", "Course content": "نصابی مواد", "Messages": "پیغامات",
  "My attendance": "میری حاضری", "Home": "ہوم", "Child overview": "بچے کا جائزہ", "Fees & receipts": "فیس اور رسیدیں",
  "Results & messages": "نتائج اور پیغامات", "Bus tracking": "بس ٹریکنگ", "Results": "نتائج", "Learning resources": "تعلیمی وسائل",
  "Documents & notices": "دستاویزات اور نوٹس", "Finance dashboard": "مالیاتی ڈیش بورڈ", "Receive payment": "ادائیگی وصول کریں",
  "Cash book": "کیش بک", "Invoices": "انوائسز", "Expenses": "اخراجات", "Reconciliation": "مطابقت", "Refunds": "رقم کی واپسی",
  "Payment gateways": "ادائیگی گیٹ وے", "HR dashboard": "ایچ آر ڈیش بورڈ", "Employees": "ملازمین", "Staff attendance": "عملے کی حاضری",
  "Leave & payroll": "چھٹی اور تنخواہ", "Offer & appointment letters": "آفر اور تقرری خطوط", "Library dashboard": "لائبریری ڈیش بورڈ",
  "Catalog": "کیٹلاگ", "Issue & return": "اجرا اور واپسی", "Dashboard": "ڈیش بورڈ", "Routes & stops": "روٹس اور اسٹاپس",
  "Vehicles & drivers": "گاڑیاں اور ڈرائیور", "Student assignments": "طلبہ کی تفویض", "GPS live tracking": "جی پی ایس ٹریکنگ",
  "Trip attendance": "سفر کی حاضری", "Staff attendance & QR": "عملے کی حاضری اور کیو آر",
};

export function translateNav(groups: NavGroup[], locale: string): NavGroup[] {
  if (locale !== "ur") return groups;
  return groups.map((g) => ({ heading: UR[g.heading] ?? g.heading, items: g.items.map((i) => ({ ...i, label: UR[i.label] ?? i.label })) }));
}
