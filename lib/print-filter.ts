export type DateFilter = "all" | "today" | "week";
export const PRINT_DAY = 86_400_000;
export const PRINT_JST = 9 * 3_600_000;
// JST calendar boundaries, including all of the current day.
export function printRegistrationRange(now: number, filter: DateFilter): [number, number] {
  if (filter === "all") return [-Infinity, Infinity];
  const today = Math.floor((now + PRINT_JST) / PRINT_DAY) * PRINT_DAY - PRINT_JST;
  return [today - (filter === "week" ? 6 * PRINT_DAY : 0), today + PRINT_DAY];
}

