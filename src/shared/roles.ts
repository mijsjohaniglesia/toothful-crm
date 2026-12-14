/** Staff roles and what each one can open. Used by the Worker (enforced) and by the app (menus and buttons). */
export const STAFF_ROLES = ["associate", "assistant", "secretary"] as const;
export type StaffRole = (typeof STAFF_ROLES)[number];
export type Role = "owner" | StaffRole;

export const ROLE_LABEL: Record<Role, string> = {
  owner: "Owner",
  associate: "Associate dentist",
  assistant: "Dental assistant",
  secretary: "Secretary",
};

/**
 * patients = profile and medical history. clinical = tooth chart, visits and files.
 * owner = settings, API keys, staff, emails, chatbot, CSV import, patient export, and deleting patients or files.
 */
export type Area = "calendar" | "patients" | "clinical" | "inbox" | "leads" | "stock" | "owner";

const AREAS: Record<StaffRole, readonly Area[]> = {
  associate: ["calendar", "patients", "clinical", "inbox", "leads", "stock"],
  assistant: ["calendar", "patients", "clinical", "stock"],
  secretary: ["calendar", "patients", "inbox", "leads", "stock"],
};

export const ROLE_SUMMARY: Record<StaffRole, string> = {
  associate: "Calendar, patients, tooth chart, visits, files, inbox, leads, stock",
  assistant: "Calendar, patients, tooth chart, visits, files, stock",
  secretary: "Calendar, patient profiles, inbox, leads, stock",
};

export function can(role: Role, area: Area): boolean {
  return role === "owner" || (AREAS[role]?.includes(area) ?? false);
}

/**
 * API rules for staff. The first match decides. A path that is not in this list is for the owner only,
 * so a new route stays closed to staff until it is added here.
 */
const RULES: [methods: string, path: RegExp, area: Area | "any"][] = [
  ["GET", /^\/api\/dashboard$/, "any"],
  ["GET", /^\/api\/settings\/badges$/, "any"],
  ["POST", /^\/api\/auth\/password$/, "any"],

  ["GET POST", /^\/api\/appointments$/, "calendar"],
  ["GET", /^\/api\/appointments\/config$/, "calendar"],
  ["POST", /^\/api\/appointments\/check$/, "calendar"],
  ["GET PUT DELETE", /^\/api\/appointments\/\d+$/, "calendar"],
  ["POST", /^\/api\/appointments\/\d+\/status$/, "calendar"],

  ["GET POST", /^\/api\/patients$/, "patients"],
  ["GET PUT", /^\/api\/patients\/\d+$/, "patients"],
  ["PUT", /^\/api\/patients\/\d+\/medical$/, "patients"],
  ["GET POST", /^\/api\/patients\/\d+\/attachments$/, "clinical"],
  ["GET", /^\/api\/patients\/attachments\/\d+\/file$/, "clinical"],
  ["PATCH", /^\/api\/patients\/attachments\/\d+$/, "clinical"],
  ["GET POST PUT", /^\/api\/odontogram\/(patients\/\d+\/(chart|history|records|visits|visit-draft)|visits\/\d+)$/, "clinical"],

  ["GET POST", /^\/api\/chatbot\/conversations$/, "inbox"],
  ["GET", /^\/api\/chatbot\/conversations\/\d+$/, "inbox"],
  ["POST", /^\/api\/chatbot\/conversations\/\d+\/(reply|discard-draft|resume|pause|done)$/, "inbox"],

  ["GET POST", /^\/api\/leads$/, "leads"],
  ["GET PATCH DELETE", /^\/api\/leads\/\d+$/, "leads"],
  ["POST", /^\/api\/leads\/\d+\/convert$/, "leads"],

  ["GET POST", /^\/api\/inventory$/, "stock"],
  ["GET PUT", /^\/api\/inventory\/\d+$/, "stock"],
  ["POST", /^\/api\/inventory\/\d+\/(archive|stock)$/, "stock"],
];

export function canCall(role: Role, method: string, path: string): boolean {
  if (role === "owner") return true;
  const m = method === "HEAD" ? "GET" : method;
  const rule = RULES.find(([methods, re]) => methods.split(" ").includes(m) && re.test(path));
  return !!rule && (rule[2] === "any" || can(role, rule[2]));
}
