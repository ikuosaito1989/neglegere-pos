import {describe,it,expect} from "vitest";
import {assertShopName,shopNameLength,validShopName} from "../lib/shop-name";
describe("grapheme store names",()=>{
 it("allows 1–20 visible characters without truncating legacy names",()=>{
  for(const text of ["日本語".repeat(6),"👩‍👩‍👦".repeat(20),"か\u3099".repeat(20),"🍎".repeat(20)])expect(validShopName(text)).toBe(true);
  expect(shopNameLength("か\u3099".repeat(20))).toBe(20);
  for(const text of [" ","🍎".repeat(21),"あ".repeat(21),"x\u0000y"])expect(()=>assertShopName(text)).toThrow();
  const legacy="旧".repeat(40);expect(assertShopName(legacy,legacy)).toBe(legacy);expect(validShopName(legacy)).toBe(false);
 });
});
