import { describe, expect, it } from "vitest";
import { initialSyncPresentation } from "../lib/shared-sync-progress";

describe("initial full synchronization progress", () => {
  it("shows unknown plan, zero rows and verification without pretending completion", () => {
    expect(initialSyncPresentation(null)).toEqual({text:"同期対象を確認中…"});
    expect(initialSyncPresentation({phase:"verifying",loaded:0,total:0})).toEqual({text:"同期対象なし・整合性を確認中…"});
    expect(initialSyncPresentation({phase:"fetching",loaded:0,total:1})).toEqual({text:"0.0%",percentage:0});
    expect(initialSyncPresentation({phase:"verifying",loaded:1,total:1})).toEqual({text:"整合性を確認中…"});
    expect(initialSyncPresentation({phase:"saving"})).toEqual({text:"端末に保存中…"});
    expect(initialSyncPresentation({phase:"reconciling"})).toEqual({text:"未同期の会計を確認中…"});
  });
  it("floors percentage before completion, including 10,000 / 10,221 rows across tables", () => {
    expect(initialSyncPresentation({phase:"fetching",loaded:10000,total:10221})).toEqual({text:"97.8%",percentage:97.8});
    expect(initialSyncPresentation({phase:"fetching",loaded:2000,total:2001})).toEqual({text:"99.9%",percentage:99.9});
    expect(initialSyncPresentation({phase:"fetching",loaded:10220,total:10221})).toEqual({text:"99.9%",percentage:99.9});
    expect(initialSyncPresentation({phase:"fetching",loaded:10221,total:10221})).toEqual({text:"整合性を確認中…"});
  });
});
