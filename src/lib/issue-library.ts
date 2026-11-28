"use client";


/** Default issues that ship with the app. */
export const DEFAULT_ISSUES: string[] = [
  "Display Not Working",
  "Charging Issue",
  "Face ID",
  "Water Damage",
  "Speaker",
  "Microphone",
  "Battery Drain",
  "Camera Issue",
  "Touch Not Responding",
  "Back Glass Broken",
  "Power Button",
  "Volume Button",
  "WiFi Issue",
  "Bluetooth Issue",
  "SIM Not Detected",
  "Software Issue",
  "Overheating",
  "Restart Loop",
  "No Signal",
  "Motherboard Repair",
];



/** Parse a stored issue string (comma-separated) back into an array. */
export function parseIssueString(issueStr: string): string[] {
  if (!issueStr) return [];
  return issueStr
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
}

/** Serialize an array of issues into a comma-separated string for storage. */
export function serializeIssues(issues: string[]): string {
  return issues.filter(Boolean).join(", ");
}
