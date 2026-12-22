/** Sizes and words for uploads, for the server and the browser. */
export type UploadStatus = "pending" | "clean" | "blocked" | "failed";
export const UPLOAD_STATES: Record<UploadStatus, { label: string; tone: "amber" | "mint" | "coral"; explain: string }> = {
  pending: { label: "Pending scan", tone: "amber", explain: "This file is still being checked for malware. Try again in a few minutes." },
  clean: { label: "Clean", tone: "mint", explain: "The malware scan found nothing." },
  blocked: { label: "Blocked", tone: "coral", explain: "The malware scan blocked this file. It can’t be opened." },
  failed: { label: "Scan failed", tone: "coral", explain: "This file could not be checked for malware, so it can’t be opened. The school office can ask for another scan." },
};
export const DOCUMENT_TYPES = ["application/pdf", "image/jpeg", "image/png"], MAX_DOCUMENT = 2 * 1024 * 1024;
/** Vercel refuses a request over 4.5 MB before SchoolPay sees it, so everything sent together stays below that. */
export const MAX_TOGETHER = 4 * 1024 * 1024;
