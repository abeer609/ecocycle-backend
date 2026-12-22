export function roundAmount(value: number): number {
  return Math.round((value + Number.EPSILON) * 100) / 100;
}

export function isAccountActive(
  user: { banned?: boolean | null; banExpires?: Date | string | null },
  now: Date = new Date(),
): boolean {
  if (user.banned !== true) return true;
  if (!user.banExpires) return false;
  const expiresAt = user.banExpires instanceof Date ? user.banExpires : new Date(user.banExpires);
  if (Number.isNaN(expiresAt.getTime())) return false;
  return expiresAt.getTime() <= now.getTime();
}

export function canDeleteWithUsage(usageCount: number): boolean {
  return usageCount === 0;
}

export function isMongoDuplicateKeyError(error: unknown): boolean {
  if (!error || typeof error !== "object") return false;
  return (error as { code?: number }).code === 11000;
}
