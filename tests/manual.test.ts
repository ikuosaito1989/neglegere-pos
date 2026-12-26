import {describe,it,expect} from "vitest";
import {existsSync} from "node:fs";
import guide from "../public/manual-content/ja.json";
describe("公開操作マニュアル",()=>{
 const ids = guide.articles.map(a=>a.id);
 it("入門と現行POSの5分類を含み識別子が重ならない",()=>{
  expect(guide.categories.map(c=>c.id)).toEqual(["start","products","print","register","sales","settings"]);
  expect(new Set(ids).size).toBe(ids.length);
  for(const c of guide.categories) expect(guide.articles.filter(a=>a.category===c.id).length).toBeGreaterThanOrEqual(3);
 });
 it.each(guide.articles)("$id に目的・手順・注意・実在画像・関連操作がある",a=>{
  expect(a.id).toMatch(/^[a-z0-9-]+$/);expect(guide.categories.some(c=>c.id===a.category)).toBe(true);
  expect(a.purpose.length).toBeGreaterThan(5);expect(a.steps.length).toBeGreaterThanOrEqual(3);expect(a.notice.length).toBeGreaterThan(8);
  expect(a.section.length).toBeGreaterThan(0);expect(a.figure.step).toBeGreaterThanOrEqual(1);expect(a.figure.step).toBeLessThanOrEqual(a.steps.length);expect(a.figure.src).toMatch(/^\/(manual-shots|lp)\/[a-z-]+\.webp$/);expect(existsSync("public"+a.figure.src)).toBe(true);expect(a.figure.alt.length).toBeGreaterThan(4);
  expect(a.related.length).toBeGreaterThan(0);for(const peer of a.related){expect(peer).not.toBe(a.id);expect(ids).toContain(peer);}
 });
});
