import type {DefaultProductCategory} from "./product-category-default";
// Public static product masters. Keep this source contract in sync with the
// private POS translation service; no credentials are sent to these APIs.
export const productMasterSources = [
  "open-facts-jan",
  "madb-game-jan",
  "madb-anime-jan",
  "gamepres-jan",
  "datakick-jan",
  "wikidata-jan",
  "usda-branded-jan",
  "musicbrainz-release-jan",
] as const;

export type ProductMasterSource = (typeof productMasterSources)[number];
export type ProductMasterCandidate = {
  source: ProductMasterSource;
  name: string;
  brands: string;
  categoryHint?: DefaultProductCategory;
};

export const productMasterLabels: Record<ProductMasterSource, string> = {
  "open-facts-jan": "Open Facts 日本バーコード商品情報 API",
  "madb-game-jan": "ゲームパッケージ 日本バーコード商品情報 API（メディア芸術データベース）",
  "madb-anime-jan": "アニメビデオパッケージ 日本バーコード商品情報 API（メディア芸術データベース）",
  "gamepres-jan": "ゲーム保存協会 日本バーコード商品情報 API",
  "datakick-jan": "Datakick 日本バーコード商品情報 API",
  "wikidata-jan": "Wikidata 日本バーコード商品情報 API",
  "usda-branded-jan": "USDA Branded Foods 日本バーコード商品情報 API",
  "musicbrainz-release-jan": "MusicBrainz 日本バーコード音楽ソフト商品情報 API",
};

export const productMasterShortLabels: Record<ProductMasterSource, string> = {
  "open-facts-jan": "Open Facts",
  "madb-game-jan": "メディア芸術DB",
  "madb-anime-jan": "メディア芸術DB",
  "gamepres-jan": "ゲーム保存協会",
  "datakick-jan": "Datakick",
  "wikidata-jan": "Wikidata",
  "usda-branded-jan": "USDA",
  "musicbrainz-release-jan": "MusicBrainz",
};

const origin = "https://opendata.neglegere.com";
export function productMasterLink(source: ProductMasterSource) {
  return origin + "/apis/" + source + "/";
}

export const productMasterOriginalLinks: Record<ProductMasterSource, string> = {
  "open-facts-jan": "https://openfoodfacts.github.io/documentation/docs/Product-Opener/api/tutorials/scanning-cosmetics-pet-food-and-other-products/",
  "madb-game-jan": "https://github.com/mediaarts-db/dataset",
  "madb-anime-jan": "https://github.com/mediaarts-db/dataset",
  "gamepres-jan": "https://www.gamepres.org/data/",
  "datakick-jan": "https://gtinsearch.org/download",
  "wikidata-jan": "https://www.wikidata.org/wiki/Property:P3962",
  "usda-branded-jan": "https://fdc.nal.usda.gov/download-datasets/",
  "musicbrainz-release-jan": "https://musicbrainz.org/doc/MusicBrainz_Database/Download",
};

export function isGtin(code: string) {
  if (!/^(?:[0-9]{8}|[0-9]{12,14})$/.test(code)) return false;
  const sum = [...code.slice(0, -1)].reverse().reduce(
    (value, digit, i) => value + Number(digit) * (i % 2 === 0 ? 3 : 1),
    0,
  );
  return (10 - sum % 10) % 10 === Number(code.at(-1));
}

export function isProductGtin(code: string) {
  return isGtin(code) && !/^(?:978|979)[0-9]{10}$/.test(code);
}

// These two zero-padded representations are the only equivalents explicitly
// declared by the supplemental APIs' original extraction rules.
export function normalizeJapanJan(raw: string) {
  let code = raw;
  if (code.length === 14 && code.startsWith("0")) code = code.slice(1);
  if (code.length === 13 && code.startsWith("00000")) code = code.slice(5);
  return /^(?:45|49)(?:[0-9]{6}|[0-9]{11})$/.test(code) && isGtin(code)
    ? code : null;
}

const keys: Record<ProductMasterSource, string> = {
  "open-facts-jan": "code",
  "madb-game-jan": "schema:gtin",
  "madb-anime-jan": "schema:gtin",
  "gamepres-jan": "schema:gtin13",
  "datakick-jan": "gtin14",
  "wikidata-jan": "gtin",
  "usda-branded-jan": "gtin_upc",
  "musicbrainz-release-jan": "barcode",
};

const record = (value: unknown): value is Record<string, unknown> =>
  !!value && typeof value === "object" && !Array.isArray(value);
const text = (value: unknown) => typeof value === "string" ? value.trim() : "";
function title(value: unknown): string {
  const values = Array.isArray(value) ? value : [value];
  const japanese = values.find(v => record(v) && /^ja(?:-JP)?$/i.test(text(v["@language"])) && text(v["@value"]));
  if (record(japanese)) return text(japanese["@value"]);
  const plain = values.find(v => text(v));
  if (plain) return text(plain);
  for (const v of values) {
    if (record(v) && text(v["@value"])) return text(v["@value"]);
  }
  return "";
}

export function hasJapaneseName(name: string) {
  // Han-only text may also be Chinese; only kana establishes Japanese here.
  return /[\p{Script=Hiragana}\p{Script=Katakana}]/u.test(name);
}

// Only explicit, fixed taxonomy tags and dedicated media datasets are
// trusted. Open Facts combines several domains; a mere "food" source or
// unknown/cross-domain tag is not a food-vs-drink classification.
function categoryHint(source:ProductMasterSource,row:Record<string,unknown>):DefaultProductCategory|undefined{
  if(source==="madb-game-jan"||source==="gamepres-jan")return "おもちゃ";
  if(source==="madb-anime-jan"||source==="musicbrainz-release-jan")return "本・CD";
  if(source!=="open-facts-jan")return;
  if(row._source==="beauty")return "美容・コスメ";
  if(row._source!=="food")return;
  const tags=new Set([row.categories_tags,row.food_groups_tags,row.main_category].flatMap(value=>
    (Array.isArray(value)?value:[value]).flatMap(v=>typeof v==="string"?v.split(",").map(t=>t.trim()):[])));
  const beverage=["en:beverages","en:beverages-and-beverages-preparations","en:non-alcoholic-beverages","en:alcoholic-beverages","en:colas","en:soft-drinks","en:waters","en:milks"].some(tag=>tags.has(tag));
  const food=["en:snacks","en:sweet-snacks","en:biscuits-and-cakes","en:biscuits","en:meals","en:breads","en:desserts","en:confectioneries","en:chocolates","en:cereals-and-potatoes","en:fruits-and-vegetables"].some(tag=>tags.has(tag));
  return beverage===food?undefined:beverage?"飲料":"食品";
}

function candidate(source: ProductMasterSource, row: Record<string, unknown>): ProductMasterCandidate | null {
  let name = "", brands = "";
  switch (source) {
    case "open-facts-jan":
      name = text(row.product_name); brands = text(row.brands); break;
    case "madb-game-jan":
    case "madb-anime-jan":
    case "gamepres-jan":
      name = title(row["schema:name"]) || text(row["rdfs:label"]);
      brands = title(row["schema:brand"]); break;
    case "datakick-jan":
      name = text(row.name); brands = text(row.brand_name); break;
    case "wikidata-jan":
      name = text(row.labelJa) || text(row.labelEn); break;
    case "usda-branded-jan": {
      const food = Array.isArray(row.food)
        ? row.food.find(v => record(v) && text(row.fdc_id) && v.fdc_id === row.fdc_id && text(v.description))
        : null;
      name = record(food) ? text(food.description) : "";
      brands = text(row.brand_name); break;
    }
    case "musicbrainz-release-jan":
      name = text(row.name); break;
  }
  const hint=categoryHint(source,row);
  return name ? { source, name, brands, ...(hint?{categoryHint:hint}:{}) } : null;
}

function extract(source: ProductMasterSource, code: string, payload: unknown) {
  const jan = normalizeJapanJan(code);
  const matches = (row: unknown): row is Record<string, unknown> => {
    if (!record(row)) return false;
    const key = row[keys[source]];
    const values = Array.isArray(key) ? key : [key];
    if (source === "open-facts-jan") return typeof key === "string" && key === code;
    return !!jan && values.some(v => typeof v === "string" && normalizeJapanJan(v) === jan);
  };
  if (!Array.isArray(payload) || !payload.every(matches)) return null;
  for (const row of payload) {
    const result = candidate(source, row);
    if (result) return result;
  }
  return null;
}

export async function lookupMasterSource(
  source: ProductMasterSource,
  code: string,
  signal: AbortSignal,
  get: typeof fetch = fetch,
): Promise<ProductMasterCandidate | null> {
  if (!productMasterSources.includes(source) || !isProductGtin(code)) return null;
  const normalized = normalizeJapanJan(code);
  if (source !== "open-facts-jan" && !normalized) return null;
  async function read(kind: "by-key" | "by-jan", key: string) {
    try {
      const response = await get(origin + "/v1/" + source + "/" + kind + "/" + encodeURIComponent(key), {
        credentials: "omit", redirect: "manual", signal,
      });
      if (!response.ok) return null;
      return extract(source, code, await response.json());
    } catch {
      return null;
    }
  }
  const original = await read("by-key", code);
  if (original || signal.aborted || source === "open-facts-jan") return original;
  if (normalized && normalized !== code) {
    const alias = await read("by-key", normalized);
    if (alias || signal.aborted) return alias;
  }
  // The API publishes dedicated /by-jan aliases when a canonical MusicBrainz
  // key also exists as an original key. Other sources currently have none.
  if (source === "musicbrainz-release-jan" && normalized && !signal.aborted)
    return read("by-jan", normalized);
  return null;
}

// Start all eligible requests together, but decide by fixed source priority,
// rather than network timing. Abort lower-priority requests as soon as a
// higher-priority usable exact candidate has been resolved.
export async function lookupProductMaster(code: string, get: typeof fetch = fetch, timeout = 5000) {
  if (!isProductGtin(code)) return null;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeout);
  const pending = productMasterSources.map(source => lookupMasterSource(source, code, controller.signal, get));
  try {
    for (const request of pending) {
      const result = await request;
      if (result) return result;
    }
    return null;
  } finally {
    clearTimeout(timer);
    controller.abort();
  }
}
