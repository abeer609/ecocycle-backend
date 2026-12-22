export type SortDirection = 1 | -1;

export interface Pagination {
  page: number;
  limit: number;
  skip: number;
}

export interface PaginationOptions {
  defaultLimit?: number;
  maxLimit?: number;
}

function parsePositiveInteger(value: unknown): number | undefined {
  if (typeof value === "number") {
    return Number.isSafeInteger(value) && value > 0 ? value : undefined;
  }

  if (typeof value === "string") {
    const trimmed = value.trim();
    if (!/^\d+$/.test(trimmed)) {
      return undefined;
    }
    const parsed = Number(trimmed);
    return Number.isSafeInteger(parsed) && parsed > 0 ? parsed : undefined;
  }

  return undefined;
}

export function parsePagination(
  pageValue: unknown,
  limitValue: unknown,
  options: PaginationOptions = {},
): Pagination {
  const defaultLimit = options.defaultLimit ?? 10;
  const maxLimit = options.maxLimit ?? 100;
  const page = parsePositiveInteger(pageValue) ?? 1;
  const requestedLimit = parsePositiveInteger(limitValue) ?? defaultLimit;
  const limit = Math.min(requestedLimit, maxLimit);
  return { page, limit, skip: (page - 1) * limit };
}

export function escapeRegex(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

export function buildSearchFilter(searchValue: unknown, fields: readonly string[]): Record<string, unknown> {
  if (fields.length === 0 || typeof searchValue !== "string") {
    return {};
  }

  const search = searchValue.trim();
  if (!search) {
    return {};
  }

  const pattern = escapeRegex(search);
  return {
    $or: fields.map((field) => ({ [field]: { $regex: pattern, $options: "i" } })),
  };
}

export function parseSortDirection(value: unknown, fallback: SortDirection = -1): SortDirection {
  if (value === 1 || value === -1) {
    return value;
  }

  if (typeof value === "string") {
    const normalized = value.trim().toLowerCase();
    if (normalized === "asc" || normalized === "ascending" || normalized === "1") {
      return 1;
    }
    if (normalized === "desc" || normalized === "descending" || normalized === "-1") {
      return -1;
    }
  }

  return fallback;
}

export function buildSort(
  sortByValue: unknown,
  sortOrderValue: unknown,
  allowedSorts: Readonly<Record<string, string>>,
  defaultSortField: string,
  defaultSortOrder: SortDirection = -1,
): Record<string, SortDirection> {
  const requested = typeof sortByValue === "string" ? sortByValue.trim() : "";
  const mappedField = requested ? allowedSorts[requested] : undefined;
  const field = mappedField ?? defaultSortField;
  const order = parseSortDirection(sortOrderValue, defaultSortOrder);
  return { [field]: order };
}

export function parseEnumFilter<T extends string>(value: unknown, allowed: readonly T[]): T | undefined {
  if (typeof value !== "string") {
    return undefined;
  }

  const normalized = value.trim();
  return (allowed as readonly string[]).includes(normalized) ? (normalized as T) : undefined;
}
