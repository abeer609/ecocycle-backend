export const RECYCLING_WEIGHT_TOLERANCE = 0.001;

export interface RecyclingSplit {
  actualWeight: number;
  recyclableWeight: number;
  nonRecyclableWeight: number;
}

export function validateRecyclingSplit(split: RecyclingSplit): string | null {
  const { actualWeight, recyclableWeight, nonRecyclableWeight } = split;

  if (
    !Number.isFinite(actualWeight) ||
    !Number.isFinite(recyclableWeight) ||
    !Number.isFinite(nonRecyclableWeight)
  ) {
    return "Enter valid recycling weights";
  }
  if (actualWeight < 0) {
    return "Actual collected weight is missing for this category";
  }
  if (recyclableWeight < 0 || nonRecyclableWeight < 0) {
    return "Recycling weights cannot be negative";
  }

  const total = recyclableWeight + nonRecyclableWeight;
  if (Math.abs(total - actualWeight) > RECYCLING_WEIGHT_TOLERANCE) {
    return `Recyclable and non-recyclable weights must add up to the actual collected weight (${actualWeight} kg)`;
  }

  return null;
}
