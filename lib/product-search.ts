import Fuse from "fuse.js/min-basic";
import {formatProductNumber} from "./product-number";

/** Match only the supplied, already-authorized snapshot. Never cache across stores/users. */
export function normalizeSearchText(value: string) {
  return value.normalize("NFKC").toLowerCase()
    .replace(/[ァ-ヶ]/g, char => String.fromCharCode(char.charCodeAt(0) - 0x60))
    .trim().replace(/\s+/gu, " ");
}

type Entry<T> = { row: T; text: string[]; codes: string[]; combined: string };
type Search<T> = {
  search: (query: string) => T[];
  searchGroups: (query: string) => T[][];
};

function fuzzyBudget(raw: string, term: string) {
  // No near matches for short text, numbers, identifiers, punctuation or emoji.
  // Uppercase ASCII tokens may be custom scan codes; do not fuzzy-match them.
  if (term.length < 4 || term.length > 32 ||
      !/^[\p{L}\p{M}ー ]+$/u.test(term) ||
      /^[A-Z]{4,}$/u.test(raw.normalize("NFKC").trim())) return 0;
  return term.length < 9 ? 1 : 2;
}

// Fuse's Bitap distance threshold is necessary but not sufficient (long inputs
// can otherwise permit many edits). A bounded substring edit check permits
// 1–2 insertions/deletions/substitutions and never widens the Fuse candidate set.
function withinEditBudget(term: string, field: string, budget: number) {
  if (field.length < term.length - budget) return false;
  let previous = new Uint8Array(term.length + 1);
  let next = new Uint8Array(term.length + 1);
  for (let i = 0; i <= term.length; i++) previous[i] = i;
  for (let i = 0; i < field.length; i++) {
    next[0] = 0;
    for (let j = 1; j <= term.length; j++) {
      next[j] = Math.min(previous[j] + 1, next[j - 1] + 1,
        previous[j - 1] + Number(field[i] !== term[j - 1]));
    }
    if (next[term.length] <= budget) return true;
    [previous, next] = [next, previous];
  }
  return false;
}

function createSearch<T>(
  rows: readonly T[],
  getText: (row: T) => readonly string[],
  getCodes: (row: T) => readonly string[] = () => [],
): Search<T> {
  // Store only search fields and references to the caller's rows. No image/memo
  // copies, persistent index, network, AI, or module-level cache.
  const entries = rows.map(row => {
    const text = getText(row).map(normalizeSearchText).filter(Boolean);
    const codes = getCodes(row).map(normalizeSearchText).filter(Boolean);
    return {row, text, codes, combined: [...text, ...codes].join(" ")};
  });
  let fuse: Fuse<Entry<T>> | undefined;
  function searchGroups(query: string): T[][] {
    const term = normalizeSearchText(query);
    if (!term) return [[...rows]];
    const groups: T[][] = [[], [], [], []];
    const literal = new Set<Entry<T>>();
    let codeMatch = false;
    for (const entry of entries) {
      const fields = [...entry.text, ...entry.codes];
      let rank = -1;
      if (fields.includes(term)) rank = 0;
      else if (fields.some(field => field.startsWith(term))) rank = 1;
      else if (entry.combined.includes(term)) rank = 2;
      if (rank >= 0) {
        literal.add(entry);
        groups[rank].push(entry.row);
      }
      if (entry.codes.some(code => code.includes(term))) codeMatch = true;
    }
    const budget = fuzzyBudget(query, term);
    if (!budget || codeMatch || literal.size === entries.length) return groups;
    // Lazy: empty/default list and short literals do not pay Fuse index costs.
    fuse ??= new Fuse(entries, {
      keys: ["text"], includeScore: true, ignoreLocation: true,
      ignoreFieldNorm: true, threshold: .25,
    });
    for (const match of fuse.search(term)) {
      if (!literal.has(match.item) &&
          match.item.text.some(field => withinEditBudget(term, field, budget))) {
        groups[3].push(match.item.row);
      }
    }
    return groups;
  }
  return {searchGroups, search: query => searchGroups(query).flat()};
}

/** Text-only search for the scope selected by the caller (manual, thread titles). */
export function createTextSearch<T>(rows: readonly T[], getFields: (row: T) => readonly string[]) {
  return createSearch(rows, getFields);
}

type ProductFields = {
  name: string;
  category: string;
  id: string;
  scanCode?: string | null;
  productNumber?: number;
};

/** Product names/categories can be near matches; ID/JAN/number never can. */
export function createProductSearch<T extends ProductFields>(products: readonly T[]) {
  return createSearch(products, p => [p.name, p.category], p => {
    const padded = formatProductNumber(p.productNumber);
    return [p.id, p.scanCode ?? "", p.productNumber?.toString() ?? "", padded,
      padded ? "No." + padded : "", p.productNumber === undefined ? "" : "No." + p.productNumber];
  });
}
