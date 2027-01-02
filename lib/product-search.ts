import Fuse from "fuse.js/min-basic";
import {formatProductNumber} from "./product-number";

/** Match only the supplied, already-authorized snapshot. Never cache across stores/users. */
export function normalizeSearchText(value: string) {
  if (/^[!-~]+$/.test(value)) return value.toLowerCase();
  return value.normalize("NFKC").toLowerCase()
    .replace(/[ァ-ヶ]/g, char => String.fromCharCode(char.charCodeAt(0) - 0x60))
    .trim().replace(/\s+/gu, " ");
}

/** The derived-reading column participates only in kana search. */
export function queryUsesReadings(query:string){
  return /^[\p{Script=Hiragana}ー ]+$/u.test(normalizeSearchText(query));
}

type Entry<T> = { row: T; text: string[]; codes: string[]; readings?:string[]; literalOnly?: string[] };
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
  getReadings?: (row:T)=>readonly string[],
  getLiteralOnly?: (row:T)=>readonly string[],
): Search<T> {
  // Store only search fields and references to the caller's rows. No image/memo
  // copies, persistent index, network, AI, or module-level cache.
  let entries: Entry<T>[] | undefined;
  let byText: Map<string, Entry<T>[]> | undefined;
  function prepare() {
    // Categories and names can repeat; normalize identical text only once.
    const normalized = new Map<string, string>();
    const textValue = (value: string) => {
      let result = normalized.get(value);
      if (result === undefined) {
        result = normalizeSearchText(value);
        normalized.set(value, result);
      }
      return result;
    };
    return rows.map(row => ({
      row,
      text: getText(row).map(textValue).filter(Boolean),
      codes: getCodes(row).filter(Boolean).map(normalizeSearchText),
      readings:getReadings?.(row).map(textValue).filter(Boolean),
      literalOnly:getLiteralOnly?.(row).map(textValue).filter(Boolean),
    }));
  }
  function searchGroups(query: string): T[][] {
    const term = normalizeSearchText(query);
    if (!term) return [[...rows]];
    const groups: T[][] = getReadings?[[],[],[],[],[],[],[]]:[[], [], [], []];
    entries ??= prepare();
    const literal = new Set<Entry<T>>();
    let codeMatch = false;
    const exactCodes:T[]=[];
    for (const entry of entries) {
      let rank = -1;
      const codeHit = entry.codes.some(code => code.includes(term));
      if (codeHit) codeMatch = true;
      if(entry.codes.includes(term)){exactCodes.push(entry.row);literal.add(entry);continue;}
      if (entry.text.includes(term)) rank = 0;
      else if (entry.text.some(field => field.startsWith(term)) ||
               (codeHit && entry.codes.some(code => code.startsWith(term)))) rank = 1;
      else if (entry.text.some(field => field.includes(term)) || entry.literalOnly?.some(field=>field.includes(term)) || codeHit ||
               (term.includes(" ") && [...entry.text, ...entry.codes].join(" ").includes(term))) rank = 2;
      if (rank >= 0) {
        literal.add(entry);
        groups[rank].push(entry.row);
      }
    }
    groups[0]=[...exactCodes,...groups[0]];
    // Original names and exact code hits always precede derived readings.
    // Readings are literal kana matches only, never approximate codes.
    if(getReadings&&!codeMatch&&queryUsesReadings(term)){
      for(const entry of entries){
        if(literal.has(entry)||!entry.readings?.length)continue;
        const rank=entry.readings.includes(term)?3:entry.readings.some(v=>v.startsWith(term))?4:entry.readings.some(v=>v.includes(term))?5:-1;
        if(rank>=0){groups[rank].push(entry.row);literal.add(entry);}
      }
    }
    const budget = fuzzyBudget(query, term);
    if (!budget || codeMatch || literal.size === entries.length) return groups;
    // Lazy in both stages: default list pays zero indexing cost. Deduplicate
    // repeated names/categories in the Fuse index and recover original rows.
    if (!byText) {
      byText = new Map<string, Entry<T>[]>();
      for (const entry of entries) {
        for (const field of new Set(entry.text)) {
          const existing = byText.get(field);
          if (existing) existing.push(entry);
          else byText.set(field, [entry]);
        }
      }
    }
    // A bounded edit can remove/substitute at most one distinct query code unit.
    // Reject fields missing too many distinct units before creating a small
    // per-query Fuse index. This cannot exclude any budget-valid substring and
    // avoids running Bitap over common exact rows or unrelated categories.
    const distinct = [...new Set(term.split(""))];
    const candidateFields: string[] = [];
    for (const [field, candidates] of byText) {
      if (field.length < term.length - budget) continue;
      let missing = 0;
      for (const unit of distinct) {
        if (!field.includes(unit) && ++missing > budget) break;
      }
      if (missing > budget || candidates.every(entry => literal.has(entry))) continue;
      candidateFields.push(field);
    }
    if (!candidateFields.length) return groups;
    const fuse = new Fuse(candidateFields, {
      includeScore: true, ignoreLocation: true, ignoreFieldNorm: true, threshold: .25,
    });
    const seen = new Set(literal);
    for (const match of fuse.search(term)) {
      const candidates = byText.get(match.item)!;
      if (candidates.every(entry => seen.has(entry)) ||
          !withinEditBudget(term, match.item, budget)) continue;
      for (const entry of candidates) {
        if (!seen.has(entry)) {
          seen.add(entry);
          groups[groups.length-1].push(entry.row);
        }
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
  memo?:string|null;
};

/** Product names/categories can be near matches; ID/JAN/number never can. */
export function createProductSearch<T extends ProductFields>(products: readonly T[],getReadings?: (row:T)=>readonly string[]) {
  return createSearch(products, p => [p.name, p.category], p => {
    const padded = formatProductNumber(p.productNumber);
    const raw = p.productNumber?.toString() ?? "";
    return [p.id, p.scanCode ?? "", raw, raw && "No." + raw,
      ...(padded !== raw ? [padded, "No." + padded] : [])];
  },getReadings,p=>[p.memo??""]);
}
