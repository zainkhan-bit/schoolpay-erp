import { ago, date, dayMonth, dateTime, time, titleCase, TZ } from "./format";
import { translate } from "./i18n";

/**
 * Urdu for the family pages (home, child, attendance, results, transport, fees and payment). {name} marks a value.
 * Names, subjects, notices and everything else the school typed stay as they were written. src/lib/__tests__/family-language.test.ts
 * fails when a page uses a text that is missing here.
 */
export const FAMILY_UR: Record<string, string> = {
  // Shared parts of the pages
  "Verified school records": "اسکول کا تصدیق شدہ ریکارڈ", "Updates selected for you": "آپ کے لیے منتخب خبریں", "Nothing new.": "کوئی نئی بات نہیں۔",
  "Quick access": "فوری رسائی", "Common actions": "عام کام", "Choose child": "بچہ منتخب کریں", "No records yet.": "ابھی کوئی ریکارڈ نہیں۔",
  "Workflow checklist": "مراحل کی فہرست", "Required checks and next actions": "ضروری جانچ اور اگلے مراحل", "Review & validation": "جائزہ اور تصدیق",
  "Required fields must be completed. Changes are recorded in the audit log.": "ضروری خانے پُر کرنا لازم ہے۔ تبدیلیاں ریکارڈ میں محفوظ ہوتی ہیں۔",
  "Need help? Contact your school administrator.": "مدد چاہیے؟ اسکول کی انتظامیہ سے رابطہ کریں۔",
  "just now": "ابھی ابھی", "{n} min ago": "{n} منٹ پہلے", "{n} h ago": "{n} گھنٹے پہلے", "yesterday": "کل", "{n} days ago": "{n} دن پہلے",
  "Sunday": "اتوار", "Monday": "پیر", "Tuesday": "منگل", "Wednesday": "بدھ", "Thursday": "جمعرات", "Friday": "جمعہ", "Saturday": "ہفتہ",
  // States on badges
  "Paid": "ادا شدہ", "Unpaid": "غیر ادا شدہ", "Partial": "جزوی ادائیگی", "Overdue": "تاریخ گزر چکی", "Void": "منسوخ شدہ", "Voided": "منسوخ شدہ", "Pending": "زیرِ التوا", "Completed": "مکمل",
  "Failed": "ناکام", "Refunded": "رقم واپس", "Reversed": "واپس لی گئی", "Approved": "منظور", "Rejected": "نامنظور", "Cancelled": "منسوخ", "Present": "حاضر", "Absent": "غیر حاضر", "Late": "تاخیر سے", "Leave": "چھٹی",
  "Submitted": "جمع شدہ", "Graded": "نمبر لگ گئے", "Returned": "واپس کیا گیا", "Boarded": "سوار", "Dropped": "اتر گیا", "Open": "کھلا", "Draft": "مسودہ", "Issued": "جاری شدہ", "Partially refunded": "جزوی واپسی",
  // Parent home
  "My children": "میرے بچے", "No children linked yet": "ابھی کوئی بچہ منسلک نہیں", "Academic, attendance and fee summary for every linked child.": "ہر منسلک بچے کی تعلیم، حاضری اور فیس کا خلاصہ۔",
  "Ask the school office to link your child’s admission record to this account.": "اسکول کے دفتر سے کہیں کہ آپ کے بچے کا داخلہ ریکارڈ اس اکاؤنٹ سے منسلک کریں۔",
  "Fees outstanding": "واجب الادا فیس", "Dues of {n}": "{n} بچوں کی فیس باقی ہے", "All paid up": "سب ادا ہو چکا", "Unread messages": "نہ پڑھے گئے پیغامات", "{n} school notices": "اسکول کے {n} نوٹس",
  "Children linked": "منسلک بچے", "On this account": "اس اکاؤنٹ پر", "Children snapshot": "بچوں کا خلاصہ", "Child": "بچہ", "Class": "جماعت", "Average": "اوسط", "Fees": "فیس",
  "{amount} overdue": "{amount} تاریخ گزر چکی", "{amount} due": "{amount} واجب الادا", "Recent teacher notes": "اساتذہ کے تازہ تبصرے",
  "Pay fees": "فیس ادا کریں", "Secure checkout": "محفوظ ادائیگی", "Message teacher": "استاد کو پیغام", "Open inbox": "پیغامات کھولیں", "Download receipt": "رسید حاصل کریں",
  "Payment history": "ادائیگیوں کی تاریخ", "Submit leave": "چھٹی کی درخواست", "Tell the class teacher": "کلاس ٹیچر کو بتائیں", "Latest report card": "تازہ رپورٹ کارڈ", "Daily register": "روزانہ کا رجسٹر", "Homework & timetable": "ہوم ورک اور ٹائم ٹیبل",
  // Child overview
  "{class} · Admission {no}": "{class} · داخلہ نمبر {no}", "Roll {n}": "رول نمبر {n}", "Attendance this year": "اس سال کی حاضری", "{absent} absent · {late} late": "{absent} غیر حاضر · {late} تاخیر", "Latest average": "تازہ اوسط",
  "No published results": "کوئی نتیجہ جاری نہیں ہوا", "Class position": "جماعت میں پوزیشن", "Latest published exam": "تازہ ترین جاری شدہ امتحان", "Invoices overdue: {n}": "تاریخ گزرے بل: {n}", "Up to date": "سب ادا ہے",
  "Today’s lessons": "آج کے اسباق", "Time": "وقت", "Subject": "مضمون", "Room": "کمرہ", "No lessons today.": "آج کوئی سبق نہیں۔", "Latest assignments for the class": "جماعت کے تازہ اسائنمنٹ", "Assignment": "اسائنمنٹ", "Due": "آخری تاریخ",
  "No homework set yet.": "ابھی کوئی ہوم ورک نہیں دیا گیا۔", "Missing": "جمع نہیں ہوا", "Not submitted": "ابھی جمع نہیں", "Profile": "پروفائل", "Class teacher": "کلاس ٹیچر", "Date of birth": "تاریخِ پیدائش", "Blood group": "خون کا گروپ", "Admitted": "داخلے کی تاریخ",
  "Transport": "ٹرانسپورٹ", "Not using school transport": "اسکول کی ٹرانسپورٹ استعمال نہیں کرتے", "Message {name}": "{name} کو پیغام بھیجیں", "Issued and verifiable": "جاری شدہ اور قابلِ تصدیق", "No documents issued yet.": "ابھی کوئی دستاویز جاری نہیں ہوئی۔",
  // Attendance
  "Attendance detail": "حاضری کی تفصیل", "Daily presence, punctuality and leave history · {child}": "روزانہ حاضری، وقت کی پابندی اور چھٹیوں کی تاریخ · {child}", "{n} days": "{n} دن", "{n} times": "{n} بار", "No register yet": "ابھی رجسٹر نہیں بنا",
  "{pct}% term rate": "ٹرم کی شرح {pct}%", "{n} on approved leave": "{n} دن منظور شدہ چھٹی", "{change} vs last month": "پچھلے مہینے سے {change}", "Leave balance": "باقی چھٹیاں", "Annual allowance {n}": "سالانہ حد {n}", "Attendance history": "حاضری کی تاریخ",
  "Last 14 days · verified school records": "پچھلے 14 دن · اسکول کا تصدیق شدہ ریکارڈ", "Day": "دن", "Check-in": "آمد کا وقت", "Weekend": "ہفتہ وار چھٹی", "Not marked yet": "ابھی نہیں لگی", "No school": "اسکول بند", "Monthly trend": "ماہانہ رجحان",
  "Attendance trend": "حاضری کا رجحان", "Present or late, by month": "ہر مہینے حاضر یا تاخیر سے", "Request leave": "چھٹی کی درخواست", "The class teacher approves leave and the register is updated automatically": "کلاس ٹیچر چھٹی منظور کرتے ہیں اور رجسٹر خود بخود درست ہو جاتا ہے",
  "Leave request sent to the class teacher.": "چھٹی کی درخواست کلاس ٹیچر کو بھیج دی گئی۔", "First day": "پہلا دن", "Last day": "آخری دن", "Reason": "وجہ", "e.g. Family wedding in Lahore": "مثلاً لاہور میں خاندانی شادی", "Sending…": "بھیجا جا رہا ہے…", "Send request": "درخواست بھیجیں",
  "Dates": "تاریخیں", "Days": "دن", "No leave requested yet.": "ابھی کوئی چھٹی نہیں مانگی گئی۔", "Choose the first day of leave.": "چھٹی کا پہلا دن منتخب کریں۔", "Choose the last day of leave.": "چھٹی کا آخری دن منتخب کریں۔",
  "Give a reason of at least 5 characters.": "کم از کم 5 حروف میں وجہ لکھیں۔", "The last day must be on or after the first day.": "آخری دن پہلے دن سے پہلے نہیں ہو سکتا۔",
  "Leave can be requested up to 7 days back. For older absences, message the class teacher.": "چھٹی زیادہ سے زیادہ 7 دن پیچھے تک مانگی جا سکتی ہے۔ اس سے پرانی غیر حاضری کے لیے کلاس ٹیچر کو پیغام بھیجیں۔",
  // Results
  "Results & communication": "نتائج اور رابطہ", "Understand performance and stay connected with teachers · {child}": "کارکردگی دیکھیں اور اساتذہ سے رابطے میں رہیں · {child}", "No published results yet": "ابھی کوئی نتیجہ جاری نہیں ہوا",
  "Results appear here as soon as the school publishes an exam.": "جیسے ہی اسکول امتحان کا نتیجہ جاری کرے گا، وہ یہاں نظر آئے گا۔", "Term average": "ٹرم کی اوسط", "{change}% vs {exam}": "{exam} سے {change}%", "Class rank": "جماعت میں درجہ", "Top {n}%": "بہترین {n}% میں", "Not ranked": "درجہ نہیں دیا گیا",
  "Assignments": "اسائنمنٹ", "{n} pending": "{n} باقی", "All handed in": "سب جمع ہو چکے", "Senders: {n}": "بھیجنے والے: {n}", "Inbox is clear": "کوئی نیا پیغام نہیں", "Subject performance": "مضامین میں کارکردگی", "{exam} · verified school records": "{exam} · اسکول کا تصدیق شدہ ریکارڈ",
  "Score": "نمبر", "Grade": "گریڈ", "Change": "فرق", "No marks recorded for this exam.": "اس امتحان کے نمبر درج نہیں۔", "Open report card": "رپورٹ کارڈ کھولیں", "Latest messages": "تازہ پیغامات", "Teacher remarks": "اساتذہ کی رائے",
  // Transport
  "Transport tracking": "بس کی معلومات", "View your child’s authorised transport updates · {child}": "اپنے بچے کی ٹرانسپورٹ کی معلومات دیکھیں · {child}", "Contact the transport office to request a seat on a route.": "بس میں سیٹ کے لیے ٹرانسپورٹ کے دفتر سے رابطہ کریں۔", "Message the school": "اسکول کو پیغام بھیجیں",
  "No trip running": "کوئی بس نہیں چل رہی", "On route": "راستے میں", "On route · GPS delayed": "راستے میں · جی پی ایس میں تاخیر", "Arrived": "پہنچ گئی", "Scheduled": "طے شدہ",
  "Live GPS is not connected. Route progress may be simulated or outdated.": "لائیو جی پی ایس منسلک نہیں۔ راستے کی معلومات فرضی یا پرانی ہو سکتی ہیں۔", "Verified GPS updates are unavailable. Contact the school transport office for the latest location.": "تصدیق شدہ جی پی ایس معلومات دستیاب نہیں۔ بس کی تازہ جگہ کے لیے ٹرانسپورٹ کے دفتر سے رابطہ کریں۔",
  "Transport consent is not on file. Please sign the consent form at the school office.": "ٹرانسپورٹ کا اجازت نامہ موجود نہیں۔ براہِ کرم اسکول کے دفتر میں اجازت نامے پر دستخط کریں۔", "Last updated": "آخری بار تازہ", "No verified GPS data": "تصدیق شدہ جی پی ایس معلومات نہیں", "School contact": "اسکول کا رابطہ", "Front office": "اسکول کا دفتر", "Driver": "ڈرائیور",
  "Last updated time": "تازہ معلومات کا وقت", "Pickup confirmation": "سوار ہونے کی تصدیق", "Verified GPS unavailable": "تصدیق شدہ جی پی ایس دستیاب نہیں", "Trip status recorded": "سفر کی حالت درج ہے", "Refresh location": "جگہ تازہ کریں",
  "Verified GPS ping and the transport team’s boarding records": "تصدیق شدہ جی پی ایس اور سوار ہونے کا ریکارڈ", "Boarding records are available. There is no current verified GPS ping.": "سوار ہونے کا ریکارڈ موجود ہے۔ اس وقت تصدیق شدہ جی پی ایس معلومات نہیں۔", "Route": "روٹ", "Pickup": "سوار ہونے کی جگہ", "Drop-off": "اترنے کی جگہ",
  "Vehicle status": "گاڑی کی حالت", "Vehicle": "گاڑی", "Not assigned": "مقرر نہیں", "{n} km/h": "{n} کلومیٹر فی گھنٹہ", "Route progress": "راستے کی پیش رفت", "Afternoon drop": "دوپہر کی واپسی", "Morning pickup": "صبح کی آمد", "No trip today yet": "آج ابھی کوئی سفر نہیں", "Main campus": "مرکزی کیمپس",
  "No stops on this route yet.": "اس روٹ پر ابھی کوئی اسٹاپ نہیں۔", "Route schematic": "روٹ کا خاکہ", "Departed": "گزر چکی", "Next": "اگلا", "BUS": "بس", "Route schematic · not to scale": "روٹ کا خاکہ · پیمانے کے مطابق نہیں",
  // Fees
  "Fees and receipts": "فیس اور رسیدیں", "View dues, pay securely and download verified receipts.": "واجب الادا فیس دیکھیں، محفوظ طریقے سے ادا کریں اور تصدیق شدہ رسیدیں حاصل کریں۔", "That invoice is not open for payment on this account.": "یہ بل اس اکاؤنٹ سے ادا نہیں ہو سکتا۔",
  "The payment session expired or was already used. Start the payment again.": "ادائیگی کا وقت ختم ہو گیا یا وہ پہلے استعمال ہو چکی۔ دوبارہ شروع کریں۔", "Online checkout is unavailable. Contact the school accounts office.": "آن لائن ادائیگی دستیاب نہیں۔ اسکول کے اکاؤنٹس آفس سے رابطہ کریں۔", "This invoice is already fully paid.": "یہ بل مکمل ادا ہو چکا ہے۔",
  "Reference needed": "حوالہ نمبر چاہیے", "Awaiting confirmation": "تصدیق کا انتظار", "Under review": "زیرِ جائزہ", "Awaiting verification": "تصدیق کا انتظار", "Outstanding": "واجب الادا", "Open invoices: {n}": "کھلے بل: {n}", "Nothing due": "کچھ واجب الادا نہیں", "Paid this year": "اس سال ادا کیا", "Payments: {n}": "ادائیگیاں: {n}",
  "Next due": "اگلی آخری تاریخ", "{n} days overdue": "{n} دن اوپر ہو گئے", "{n} days remaining": "{n} دن باقی", "No upcoming dues": "آگے کچھ واجب نہیں", "Scholarship": "رعایت", "None": "کوئی نہیں", "Ask the accounts office": "اکاؤنٹس آفس سے پوچھیں", "Sibling": "بہن بھائی", "Merit": "قابلیت", "Need": "مالی مدد", "Staff Child": "عملے کا بچہ",
  "Invoice history": "بلوں کی تاریخ", "Invoice": "بل", "Period": "مدت", "Amount": "رقم", "Pay {amount}": "{amount} ادا کریں", "Pay at school": "اسکول میں ادا کریں", "Settled": "ادا ہو چکا", "Payment options": "ادائیگی کے طریقے", "Pay online": "آن لائن ادا کریں", "Try demo checkout": "آزمائشی ادائیگی دیکھیں", "Online checkout is unavailable": "آن لائن ادائیگی دستیاب نہیں",
  "Pay cash at the school accounts office and collect a printed receipt": "اسکول کے اکاؤنٹس آفس میں نقد ادا کریں اور چھپی ہوئی رسید لیں", "Request an instalment plan from the accounts office": "اکاؤنٹس آفس سے قسطوں کی درخواست کریں", "Demo checkout": "آزمائشی ادائیگی", "Message accounts": "اکاؤنٹس کو پیغام", "Questions about a bill": "بل کے بارے میں سوال",
  "Payments in progress": "جاری ادائیگیاں", "These are not receipts yet": "یہ ابھی رسیدیں نہیں ہیں", "Started": "شروع", "Receipts are verifiable with the QR code on each copy": "ہر رسید کی تصدیق اس پر موجود کیو آر کوڈ سے ہو سکتی ہے", "Receipt": "رسید", "Method": "طریقہ", "No payments yet.": "ابھی کوئی ادائیگی نہیں۔",
  "Cash": "نقد", "Bank": "بینک", "Card": "کارڈ", "Online": "آن لائن", "Wallet": "والٹ", "Cheque": "چیک", "Bank Transfer": "بینک ٹرانسفر",
  // Checkout
  "Pay a school fee securely · {child}": "اسکول کی فیس محفوظ طریقے سے ادا کریں · {child}", "The full balance of {max} has to be paid at once.": "پوری رقم {max} ایک ساتھ ادا کرنی ہوگی۔", "Enter an amount between {min} and {max}.": "{min} اور {max} کے درمیان رقم لکھیں۔",
  "That payment method is no longer available. Choose one of the methods below.": "ادائیگی کا یہ طریقہ اب دستیاب نہیں۔ نیچے سے کوئی اور طریقہ منتخب کریں۔", "Enter the 11-digit mobile number of the wallet, starting with 03.": "والٹ کا 11 ہندسوں کا موبائل نمبر لکھیں جو 03 سے شروع ہو۔",
  "Someone else in the family has a payment open for this invoice. Wait until it finishes or they cancel it.": "خاندان کا کوئی اور فرد اس بل کی ادائیگی کر رہا ہے۔ اس کے مکمل یا منسوخ ہونے تک انتظار کریں۔", "Too many payment attempts. Wait a few minutes and try again.": "بہت زیادہ کوششیں ہو گئیں۔ چند منٹ بعد دوبارہ کوشش کریں۔",
  "Online payment is not available right now. Please pay at the accounts office.": "آن لائن ادائیگی ابھی دستیاب نہیں۔ براہِ کرم اکاؤنٹس آفس میں ادا کریں۔", "Methods marked Demo are for practice. No funds will be transferred with them.": "جن طریقوں پر آزمائشی لکھا ہے وہ صرف مشق کے لیے ہیں۔ ان سے کوئی رقم منتقل نہیں ہوگی۔",
  "Sandbox checkout. This school is testing online payments and no real money moves.": "یہ آزمائشی ادائیگی ہے۔ اسکول آن لائن ادائیگی آزما رہا ہے اور اصل رقم منتقل نہیں ہوتی۔", "Online payment is not set up at this school yet.": "اس اسکول میں ابھی آن لائن ادائیگی کا انتظام نہیں ہوا۔", "Please pay at the accounts office.": "براہِ کرم اکاؤنٹس آفس میں ادا کریں۔",
  "Your earlier payment is still being checked with the provider. If it was paid after all, we post it or the accounts office contacts you. Choose another method below only if you did not finish paying it.": "آپ کی پچھلی ادائیگی کی ابھی جانچ ہو رہی ہے۔ اگر وہ ادا ہو چکی ہو تو ہم اسے درج کر دیں گے یا اکاؤنٹس آفس آپ سے رابطہ کرے گا۔ نیچے سے دوسرا طریقہ صرف تب منتخب کریں جب آپ نے وہ ادائیگی مکمل نہ کی ہو۔",
  "The provider declined the payment. Nothing was charged. Try again or choose another method.": "ادائیگی قبول نہیں ہوئی۔ کوئی رقم نہیں کٹی۔ دوبارہ کوشش کریں یا دوسرا طریقہ منتخب کریں۔", "The payment was cancelled. You can start again whenever you are ready.": "ادائیگی منسوخ ہو گئی۔ جب چاہیں دوبارہ شروع کریں۔",
  "This invoice already has a payment or transfer under review by the accounts office.": "اس بل کی ایک ادائیگی اکاؤنٹس آفس کے زیرِ جائزہ ہے۔", "This invoice already has a transfer awaiting verification by the accounts office.": "اس بل کی ایک رقم بھیجی جا چکی ہے اور اکاؤنٹس آفس اس کی تصدیق کر رہا ہے۔", "This invoice already has a payment waiting for confirmation.": "اس بل کی ایک ادائیگی تصدیق کے انتظار میں ہے۔",
  "Open it to see its status before paying again.": "دوبارہ ادا کرنے سے پہلے اس کی حالت دیکھیں۔", "View payment status": "ادائیگی کی حالت دیکھیں", "Review amount": "رقم دیکھیں", "Pay with the method you choose": "اپنے منتخب طریقے سے ادا کریں", "Receipt issued after confirmation": "تصدیق کے بعد رسید", "Please wait…": "انتظار کریں…", "Continue to payment": "ادائیگی پر جائیں",
  "Review the information before continuing.": "آگے بڑھنے سے پہلے معلومات دیکھ لیں۔", "This invoice was voided by the school.": "اسکول نے یہ بل منسوخ کر دیا ہے۔", "This invoice has no outstanding balance.": "اس بل میں کچھ باقی نہیں۔", "Invoice amount": "بل کی رقم", "Already paid": "پہلے ادا شدہ", "Amount to pay (PKR)": "ادا کی جانے والی رقم (روپے)",
  "This school accepts only the full balance online": "یہ اسکول آن لائن صرف پوری رقم لیتا ہے", "Pay in full or at least {min}": "پوری رقم یا کم از کم {min} ادا کریں", "Invoice breakdown": "بل کی تفصیل", "Discount": "رعایت", "Late fine": "تاخیر کا جرمانہ", "Balance": "باقی رقم",
  "Payment method": "ادائیگی کا طریقہ", "Preferred by the school": "اسکول کی ترجیح", "Not answering right now": "ابھی جواب نہیں دے رہا", "Demo": "آزمائشی", "Sandbox": "آزمائشی نظام", "You pay on the provider’s page.": "آپ ادائیگی کمپنی کے صفحے پر ادا کریں گے۔", "Easypaisa mobile number": "ایزی پیسہ موبائل نمبر", "You approve the payment on this phone": "آپ اسی فون پر ادائیگی منظور کریں گے",
  "Transfer from your bank, then send us the transaction reference. The accounts office checks it before your receipt is issued.": "اپنے بینک سے رقم بھیجیں، پھر ہمیں ٹرانزیکشن کا حوالہ نمبر دیں۔ اکاؤنٹس آفس کی جانچ کے بعد رسید جاری ہوگی۔",
  "Send the money from your wallet app, then send us the transaction reference. The accounts office checks it before your receipt is issued.": "اپنی والٹ ایپ سے رقم بھیجیں، پھر ہمیں ٹرانزیکشن کا حوالہ نمبر دیں۔ اکاؤنٹس آفس کی جانچ کے بعد رسید جاری ہوگی۔",
  "You pay on JazzCash’s own page. This school never sees your card or wallet details. Your receipt is issued as soon as JazzCash confirms.": "آپ جاز کیش کے اپنے صفحے پر ادا کریں گے۔ اسکول کو آپ کے کارڈ یا والٹ کی تفصیل نظر نہیں آتی۔ جاز کیش کی تصدیق ہوتے ہی رسید جاری ہوگی۔",
  "You approve the payment in your Easypaisa app. Your receipt is issued as soon as Easypaisa confirms.": "آپ اپنی ایزی پیسہ ایپ میں ادائیگی منظور کریں گے۔ ایزی پیسہ کی تصدیق ہوتے ہی رسید جاری ہوگی۔",
  "Account title": "اکاؤنٹ کا نام", "Wallet number": "والٹ نمبر", "Account number": "اکاؤنٹ نمبر", "Exact amount": "پوری رقم", "Write in the transfer note": "ٹرانسفر کے نوٹ میں لکھیں",
  // Transfers
  "Enter the transaction reference from your bank or wallet receipt, 4 to 40 characters.": "اپنے بینک یا والٹ کی رسید سے ٹرانزیکشن کا حوالہ نمبر لکھیں، 4 سے 40 حروف۔", "Choose the day you sent the money. It can’t be in the future.": "وہ دن منتخب کریں جب آپ نے رقم بھیجی۔ آئندہ کی تاریخ نہیں ہو سکتی۔", "The proof must be a PDF, JPG or PNG of up to 2 MB.": "ثبوت PDF، JPG یا PNG ہو اور 2 MB سے بڑا نہ ہو۔",
  "You have already sent this reference for another payment. Check the reference on your receipt.": "یہ حوالہ نمبر آپ پہلے کسی اور ادائیگی کے لیے بھیج چکے ہیں۔ اپنی رسید پر حوالہ نمبر دیکھیں۔", "Too many tries. Wait a few minutes.": "بہت زیادہ کوششیں ہو گئیں۔ چند منٹ انتظار کریں۔", "Step 1. Send exactly {amount} to this account of {school}.": "پہلا مرحلہ: {school} کے اس اکاؤنٹ میں پورے {amount} بھیجیں۔",
  "The details this payment started with": "وہ تفصیل جس سے یہ ادائیگی شروع ہوئی", "The school no longer uses this account. Do not send money to it. If you have already sent it, enter the reference below. Otherwise start again from the invoice.": "اسکول اب یہ اکاؤنٹ استعمال نہیں کرتا۔ اس میں رقم نہ بھیجیں۔ اگر بھیج چکے ہیں تو نیچے حوالہ نمبر لکھیں، ورنہ بل سے دوبارہ شروع کریں۔",
  "Step 2. Tell us about your transfer": "دوسرا مرحلہ: رقم بھیجنے کی تفصیل دیں", "Tell us about your transfer": "رقم بھیجنے کی تفصیل دیں", "Do this only after you have sent the money": "یہ صرف رقم بھیجنے کے بعد کریں", "Transaction reference": "ٹرانزیکشن کا حوالہ نمبر", "From your bank or wallet receipt": "آپ کے بینک یا والٹ کی رسید سے", "Date sent": "بھیجنے کی تاریخ",
  "Proof of payment": "ادائیگی کا ثبوت", "Optional. PDF, JPG or PNG, up to 2 MB": "ضروری نہیں۔ PDF، JPG یا PNG، زیادہ سے زیادہ 2 MB", "I have sent the money": "میں نے رقم بھیج دی ہے", "Choose another method": "دوسرا طریقہ منتخب کریں",
  // Payment status
  "Opening {gateway}": "{gateway} کھل رہا ہے", "{amount} for invoice {invoice} · Reference {reference}": "بل {invoice} کے لیے {amount} · حوالہ {reference}", "See payment status": "ادائیگی کی حالت دیکھیں", "Taking you to {gateway}…": "آپ کو {gateway} پر لے جایا جا رہا ہے…", "Try again": "دوبارہ کوشش کریں",
  "We couldn’t open {gateway}. Check your connection and try again. Nothing was charged.": "{gateway} نہیں کھل سکا۔ اپنا انٹرنیٹ دیکھیں اور دوبارہ کوشش کریں۔ کوئی رقم نہیں کٹی۔",
  "PENDING": "انتظار", "NOT STARTED": "شروع نہیں ہوئی", "PAID": "ادا شدہ", "FAILED": "ناکام", "CANCELLED": "منسوخ", "EXPIRED": "وقت ختم", "UNDER REVIEW": "زیرِ جائزہ", "AWAITING VERIFICATION": "تصدیق کا انتظار", "NOT SENT": "نہیں بھیجی گئی", "NOT CONFIRMED": "تصدیق نہیں ہوئی",
  "Payment verification pending": "ادائیگی کی تصدیق باقی ہے", "Do not pay again while confirmation is pending. You can close this page: we’ll update your fees and send the receipt as soon as the provider confirms.": "تصدیق ہونے تک دوبارہ ادا نہ کریں۔ آپ یہ صفحہ بند کر سکتے ہیں۔ تصدیق ہوتے ہی ہم آپ کی فیس درست کر کے رسید بھیج دیں گے۔",
  "Payment not started": "ادائیگی شروع نہیں ہوئی", "The provider’s page was not opened yet, so nothing was charged.": "ادائیگی کا صفحہ ابھی نہیں کھلا، اس لیے کوئی رقم نہیں کٹی۔", "Payment received": "ادائیگی مل گئی", "The provider confirmed this payment.": "اس ادائیگی کی تصدیق ہو گئی۔", "Payment failed": "ادائیگی ناکام ہوئی",
  "The provider did not complete this payment. You can safely try again.": "یہ ادائیگی مکمل نہیں ہوئی۔ آپ بے فکر ہو کر دوبارہ کوشش کر سکتے ہیں۔", "Payment cancelled": "ادائیگی منسوخ ہو گئی", "This payment was cancelled. You can start a new one.": "یہ ادائیگی منسوخ ہو گئی۔ آپ نئی شروع کر سکتے ہیں۔", "This payment session expired": "اس ادائیگی کا وقت ختم ہو گیا",
  "The provider has no completed payment for this session. You can safely start a new one.": "اس دوران کوئی ادائیگی مکمل نہیں ہوئی۔ آپ بے فکر ہو کر نئی شروع کر سکتے ہیں۔", "Payment under review": "ادائیگی زیرِ جائزہ ہے",
  "The provider’s confirmation did not match this payment, so the accounts office is checking it. Do not pay again. They will contact you with the result.": "موصول ہونے والی تصدیق اس ادائیگی سے نہیں ملتی، اس لیے اکاؤنٹس آفس جانچ کر رہا ہے۔ دوبارہ ادا نہ کریں۔ وہ نتیجہ آپ کو بتائیں گے۔",
  "Transfer awaiting verification": "رقم کی تصدیق باقی ہے", "The accounts office is checking your transfer against the school’s records. You will get the receipt when it is confirmed. Do not send the money again.": "اکاؤنٹس آفس آپ کی بھیجی ہوئی رقم کی جانچ کر رہا ہے۔ تصدیق ہونے پر رسید مل جائے گی۔ رقم دوبارہ نہ بھیجیں۔",
  "Transfer not sent yet": "رقم ابھی نہیں بھیجی گئی", "Open the account details, send the money and give us the reference.": "اکاؤنٹ کی تفصیل کھولیں، رقم بھیجیں اور ہمیں حوالہ نمبر دیں۔", "The accounts office confirmed this transfer.": "اکاؤنٹس آفس نے رقم ملنے کی تصدیق کر دی۔", "Transfer not confirmed": "رقم کی تصدیق نہیں ہوئی",
  "The accounts office could not confirm this transfer. Check the reason below. Contact them if you did send the money.": "اکاؤنٹس آفس اس رقم کی تصدیق نہیں کر سکا۔ نیچے وجہ دیکھیں۔ اگر آپ نے رقم بھیجی ہے تو ان سے رابطہ کریں۔",
  "Payment reference": "ادائیگی کا حوالہ", "{amount} via {gateway}": "{amount} بذریعہ {gateway}", "Your transaction reference": "آپ کا ٹرانزیکشن حوالہ", "Your reference was sent to the accounts office.": "آپ کا حوالہ نمبر اکاؤنٹس آفس کو بھیج دیا گیا۔",
  "{gateway} could not start this payment just now. If you did not approve anything on your phone, you can use another method below.": "{gateway} ابھی یہ ادائیگی شروع نہیں کر سکا۔ اگر آپ نے اپنے فون پر کچھ منظور نہیں کیا تو نیچے سے دوسرا طریقہ استعمال کریں۔", "You chose to pay another way. We still check this payment, so nothing is lost if it was paid.": "آپ نے دوسرے طریقے سے ادا کرنا چنا۔ ہم اس ادائیگی کو بھی دیکھتے رہیں گے، اس لیے ادا ہو چکی ہو تو رقم ضائع نہیں ہوگی۔",
  "{gateway} could not be reached just now, so the status is unchanged. We’ll keep checking.": "{gateway} سے ابھی رابطہ نہیں ہو سکا، اس لیے حالت وہی ہے۔ ہم جانچ جاری رکھیں گے۔", "Checked just now: {gateway} has not confirmed this payment yet. Confirmation can take a few minutes.": "ابھی جانچ کی: {gateway} نے اس ادائیگی کی تصدیق ابھی نہیں کی۔ اس میں چند منٹ لگ سکتے ہیں۔",
  "If the money left your account but this stays pending for more than an hour, contact the accounts office with the reference above.": "اگر رقم کٹ گئی ہو اور ایک گھنٹے بعد بھی تصدیق نہ ہو تو اوپر والا حوالہ نمبر لے کر اکاؤنٹس آفس سے رابطہ کریں۔", "Also available: {names}.": "یہ طریقے بھی دستیاب ہیں: {names}۔",
  "{amount} was more than the invoice still needed, because it was paid another way in the meantime. The accounts office holds it and will contact you.": "{amount} بل کی باقی رقم سے زیادہ تھے کیونکہ اس دوران بل کسی اور طریقے سے ادا ہو گیا۔ یہ رقم اکاؤنٹس آفس کے پاس ہے اور وہ آپ سے رابطہ کریں گے۔",
  "View receipt": "رسید دیکھیں", "Checking…": "جانچ ہو رہی ہے…", "Open account details": "اکاؤنٹ کی تفصیل کھولیں", "Return to provider": "ادائیگی کے صفحے پر واپس جائیں", "Return to {gateway}": "{gateway} پر واپس جائیں", "Withdraw, I did not send it": "واپس لیں، میں نے رقم نہیں بھیجی", "Cancel this payment": "یہ ادائیگی منسوخ کریں", "Cancelling…": "منسوخ ہو رہی ہے…",
  "Checking first…": "پہلے جانچ ہو رہی ہے…", "Pay another way": "دوسرے طریقے سے ادا کریں", "Start a new payment": "نئی ادائیگی شروع کریں",
};

export type Say = (text: string, values?: Record<string, string | number>) => string;
/** For parts that staff pages use too: they pass no translator and stay English. */
export const plain: Say = (text, values = {}) => text.replace(/\{(\w+)\}/g, (all, k: string) => (k in values ? String(values[k]) : all));

/** Texts, dates and states in the language a family chose. */
export function familyText(locale: string) {
  const ur = locale === "ur";
  // Signs and percent signs stay on their side of the number inside right-to-left text.
  const numbers = (text: string) => text.replace(/[+−±]\d[\d.,]*%?|\d[\d.,]*%/g, "\u2066$&\u2069");
  const t: Say = (text, values) => (ur ? numbers(plain(Object.hasOwn(FAMILY_UR, text) ? FAMILY_UR[text] : translate(locale, text), values)) : plain(text, values));
  const local = (d: string, options: Intl.DateTimeFormatOptions) => new Date(d).toLocaleDateString("ur-PK", { ...options, timeZone: TZ, numberingSystem: "latn" });
  return {
    t,
    date: (d: string) => (ur ? local(d, { day: "numeric", month: "short", year: "numeric" }) : date(d)),
    dayMonth: (d: string) => (ur ? local(d, { day: "numeric", month: "long" }) : dayMonth(d)),
    dateTime: (d: string) => (ur ? `${local(d, { day: "numeric", month: "short", year: "numeric" })} · ${time(d)}` : dateTime(d)),
    /** "5 min ago": the number is taken out of the English text, so both languages round the same way. */
    ago: (d: string) => { const text = ago(d), n = text.match(/^\d+/)?.[0]; return n ? t(text.replace(n, "{n}"), { n }) : t(text); },
    /** A stored state such as in_progress, or a payment method. */
    state: (s: string) => { const words = s.replace(/_/g, " "); return t(words.charAt(0).toUpperCase() + words.slice(1)); },
    title: (s: string) => t(titleCase(s)),
    /** Short month name as the database writes it ("Dec"). */
    month: (m: string) => (ur ? new Date(`${m} 15 2026 12:00 UTC`).toLocaleDateString("ur-PK", { month: "short", timeZone: "UTC" }) : m),
  };
}
