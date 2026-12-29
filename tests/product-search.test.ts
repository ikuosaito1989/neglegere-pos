import { describe, expect, it } from "vitest";
import {createProductSearch, createTextSearch, normalizeSearchText} from "../lib/product-search";

const products = [
  {id:"P0000000000000001", name:"白いマグカップ", category:"食器", productNumber:1, scanCode:"4901234567890", memo:"秘密の単語"},
  {id:"P0000000000000002", name:"しろいマグカップ", category:"食器", productNumber:2, scanCode:"CUSTOM-02"},
  {id:"P0000000000000003", name:"マグカプ", category:"雑貨", productNumber:3},
  {id:"P0000000000000004", name:"マグカプ大", category:"台所", productNumber:4},
  {id:"P0000000000000005", name:"キャンディー　Ｌ", category:"お菓子", productNumber:5},
  {id:"P0000000000000006", name:"アメ２", category:"お菓子", productNumber:6},
  {id:"P0000000000000007", name:"マグカップ500ml", category:"食器", productNumber:7},
];

describe("local scoped product search", () => {
  const search = createProductSearch(products);
  const names = (query: string) => search.search(query).map(p => p.name);
  it("normalizes width, case, kana and whitespace without modifying rows", () => {
    expect(normalizeSearchText("  ｷｬﾝﾃﾞｨｰ　Ｌ ")).toBe("きゃんでぃー l");
    expect(names("ｷｬﾝﾃﾞｨｰ l")).toEqual(["キャンディー　Ｌ"]);
    expect(names("あめ2")).toEqual(["アメ２"]);
    expect(search.search("")).toEqual(products);
    expect(search.search("   ")).toEqual(products);
    expect(search.search("食器")[0]).toBe(products[0]);
  });
  it("orders exact then prefix then partial then strict one edit matches", () => {
    const result = search.searchGroups("まぐかぷ");
    expect(result[0]).toEqual([products[2]]);
    expect(result[1]).toEqual([products[3]]);
    expect(result[3]).toContain(products[1]);
    expect(names("しろいマグカプ")).toContain("しろいマグカップ");
    expect(names("しろいマグカッツ")).toContain("しろいマグカップ");
    expect(names("しろいマグカッププ")).toContain("しろいマグカップ");
  });
  it("preserves raw and formatted number aliases, case/width and code partial matching", () => {
    expect(search.search("Ｎｏ．００１")[0]).toBe(products[0]);
    expect(search.search("No.1")[0]).toBe(products[0]);
    expect(search.search("4901234567890")).toEqual([products[0]]);
    expect(search.search("49012345")).toEqual([products[0]]);
    expect(search.search("p0000000000000001")).toEqual([products[0]]);
    expect(search.search("ｃｕｓｔｏｍ-０２")).toEqual([products[1]]);
    expect(search.search("CUSTOM-03")).toEqual([]);
    expect(search.search("4901234567891")).toEqual([]);
  });
  it("never fuzzy-matches short, numeric, size, code, memo or punctuation", () => {
    expect(search.search("マグ")[0]).toBe(products[2]);
    expect(search.searchGroups("マグ")[3]).toEqual([]);
    expect(search.search("マグカップ600ml")).toEqual([]);
    expect(search.search("秘密の単語")).toEqual([]);
    expect(search.search("😺!?")).toEqual([]);
    expect(search.search("ZZZZ")).toEqual([]);
  });
  it("preserves individual scoped snapshots, removal and identity", () => {
    const other = createProductSearch([{...products[0], name:"他店舗限定品"}]);
    expect(search.search("他店舗限定品")).toEqual([]);
    expect(other.search("白いマグカップ")).toEqual([]);
    const edited = {...products[0], name:"新しい商品"};
    const next = createProductSearch([edited]);
    expect(next.search("白いマグカップ")).toEqual([]);
    expect(next.search("新しい商品")[0]).toBe(edited);
    expect(createProductSearch([]).search("食器")).toEqual([]);
  });
  it("searches text-only caller scope including long Japanese fields and punctuation literals", () => {
    const rows = [{title:"商品の登録方法"}, {title:"返金済みの商品は売上履歴で確認できます。"}, {title:"中国語🙂"}];
    const s = createTextSearch(rows, r => [r.title]);
    expect(s.search("しょうひん")).toEqual([]); // script normalization is not kanji reading
    expect(s.search("登録方方")).toContain(rows[0]);
    expect(s.search("返金済みの商品は売上履歴")).toContain(rows[1]);
    expect(s.search("🙂")).toEqual([rows[2]]);
    expect(s.search("返金済みの商店は売上履歴")).toContain(rows[1]);
  });
  it("returns literal matches across all 10,000 synthetic rows without result cap", () => {
    const rows = Array.from({length:10000}, (_, i) => ({
      id:"P" + i.toString(16).padStart(16, "0"), productNumber:i+1,
      name:"テスト商品" + i + "コーヒー", category:"飲料"
    }));
    const many = createProductSearch(rows);
    expect(many.search("飲料")).toHaveLength(10000);
    expect(many.search("No.10000")[0]).toBe(rows[9999]);
    expect(many.search("テスト商品9999コーヒー")[0]).toBe(rows[9999]);
    expect(many.search("コーヒ")).toHaveLength(10000);
  });
});
