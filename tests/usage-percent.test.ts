import {describe,expect,it} from "vitest";
import {usagePercent} from "../lib/usage-percent";
describe("利用状況の使用率",()=>{
  it("0・微量・80・100・超過・不明・AI実制限を取り違えない",()=>{
    expect(usagePercent(null,100)).toEqual({label:"—",ratio:undefined,ariaValue:undefined});
    expect(usagePercent(0,100)).toEqual({label:"0%",ratio:0,ariaValue:0});
    expect(usagePercent(1,1000000).label).toBe("0.1%未満");
    expect(usagePercent(800000,1000000)).toEqual({label:"80%",ratio:.8,ariaValue:80});
    expect(usagePercent(1000000,1000000)).toEqual({label:"100%",ratio:1,ariaValue:100});
    expect(usagePercent(2,1)).toEqual({label:"200%",ratio:1,ariaValue:100});
    expect(usagePercent(23,310).label).toBe("7.4%");
    expect(usagePercent(31,30)).toEqual({label:"103.3%",ratio:1,ariaValue:100});
    expect(usagePercent(999999,1000000).label).toBe("99.9%");
  });
  it("概算の下限を上方丸めせず、実値を100%以下と誤認させない",()=>{
    expect(usagePercent(0,100,true).label).toBe("0%以上");
    expect(usagePercent(1,100000000,true).label).toBe("0.000001%以上");
    expect(usagePercent(100000000,100000000,true).label).toBe("100%以上");
    expect(usagePercent(125000000,100000000,true)).toEqual({label:"125%以上",ratio:1,ariaValue:100});
    expect(usagePercent(31,30,true).label).toBe("103.3%以上");
    expect(usagePercent(Number.MAX_SAFE_INTEGER,1,true).label).toBe("900,719,925,474,099,100%以上");
  });
});
