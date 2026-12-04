/**
 * Sample admissions data matching the Figma "08 · Admission review" screen.
 * Replace with a database query (e.g. Supabase) once the backend exists.
 */

export type ApplicationStatus = "pending" | "approved" | "changes_requested";

export type VerificationCheck = { label: string; result: string; done: boolean };

export type AdmissionApplication = {
  id: string;
  submittedOn: string;
  status: ApplicationStatus;
  student: {
    fullName: string;
    dateOfBirth: string;
    applyingFor: string;
    previousSchool: string;
    previousSchoolShort: string;
  };
  guardian: {
    name: string;
    relationship: string;
    phone: string;
    email: string;
  };
  flags: string[];
  assessment: {
    notes: string;
    placementScore: number;
    interviewPassed: boolean;
  };
  checks: VerificationCheck[];
  process: { step: string; done: boolean }[];
  lastReview: { by: string; at: string } | null;
};

const applications: AdmissionApplication[] = [
  {
    id: "ADM-2026-084",
    submittedOn: "22 November",
    status: "pending",
    student: {
      fullName: "Areeba Hassan",
      dateOfBirth: "14 August 2016",
      applyingFor: "Grade 5A",
      previousSchool: "City Grammar School",
      previousSchoolShort: "City Grammar",
    },
    guardian: {
      name: "Hassan Rauf",
      relationship: "Father",
      phone: "+92 300 1234567",
      email: "hassan@example.com",
    },
    flags: ["Documents complete", "Duplicate check clear"],
    assessment: {
      notes: "Placement score 82%. Interview passed. Guardian requested transport information.",
      placementScore: 82,
      interviewPassed: true,
    },
    checks: [
      { label: "Birth certificate", result: "Verified", done: true },
      { label: "Previous report", result: "Verified", done: true },
      { label: "Guardian CNIC", result: "Verified", done: true },
      { label: "Duplicate check", result: "Clear", done: true },
    ],
    process: [
      { step: "Application received", done: true },
      { step: "Documents verified", done: true },
      { step: "Placement assessed", done: true },
      { step: "Principal approval", done: false },
    ],
    lastReview: { by: "Nadia Khan", at: "23 Nov 2026 · 09:18 AM" },
  },
];

export function listApplications(): AdmissionApplication[] {
  return applications;
}

export function getApplication(id: string): AdmissionApplication | undefined {
  return applications.find((a) => a.id === id);
}
