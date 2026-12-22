import { randomInt } from "node:crypto";

export function generateRequestNumber(now: Date = new Date()): string {
  const year = now.getUTCFullYear();
  const month = String(now.getUTCMonth() + 1).padStart(2, "0");
  const day = String(now.getUTCDate()).padStart(2, "0");
  const suffix = randomInt(0, 1_000_000).toString().padStart(6, "0");
  return `WR-${year}${month}${day}-${suffix}`;
}

export function isValidRequestNumber(value: string): boolean {
  return /^WR-\d{8}-\d{6}$/.test(value);
}
