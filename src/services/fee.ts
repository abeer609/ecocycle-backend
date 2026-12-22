export interface FeeLine {
  weight: number;
  unitPrice: number;
}

function roundCurrency(value: number): number {
  return Math.round((value + Number.EPSILON) * 100) / 100;
}

function assertValidLine(weight: number, unitPrice: number): void {
  if (!Number.isFinite(weight) || !Number.isFinite(unitPrice) || weight < 0 || unitPrice < 0) {
    throw new RangeError("Weight and unit price must be finite, non-negative numbers");
  }
}

export function calculateFee(lines: readonly FeeLine[]): number {
  const total = lines.reduce((sum, line) => {
    assertValidLine(line.weight, line.unitPrice);
    return sum + line.weight * line.unitPrice;
  }, 0);

  return roundCurrency(total);
}

export function calculateEstimatedFee(
  categories: readonly { estimatedWeight: number; unitPrice: number }[],
): number {
  return calculateFee(
    categories.map((category) => ({ weight: category.estimatedWeight, unitPrice: category.unitPrice })),
  );
}

export function calculateFinalFee(
  categories: readonly { actualWeight?: number; unitPrice: number }[],
): number {
  return calculateFee(
    categories.map((category, index) => {
      if (category.actualWeight === undefined) {
        throw new RangeError(`Missing actual weight for category at index ${index}`);
      }
      return { weight: category.actualWeight, unitPrice: category.unitPrice };
    }),
  );
}
