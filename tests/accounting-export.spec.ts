import {test,expect} from "@playwright/test";
import Papa from "papaparse";
import {readFile} from "node:fs/promises";
test("会計ソフト仕訳CSVは売上から出力し、通常帳票を残して重複出力を警告する",async({page})=>{
  await page.goto("/");
  const btn=(name:string)=>page.getByRole("button",{name,exact:true});
  await expect(btn("売上")).toBeEnabled();
  await page.evaluate(()=>new Promise<void>((resolve,reject)=>{
    const open=indexedDB.open("neglegere-pos");
    open.onerror=()=>reject(open.error);
    open.onsuccess=()=>{
      const now=Date.now(),tx=open.result.transaction(["sales","saleItems","reportTotals","reportLedger"],"readwrite");
      tx.objectStore("sales").put({id:"synthetic-sale",createdAt:now,updatedAt:now,total:108,paid:108,discount:2,method:"現金",void:false});
      tx.objectStore("saleItems").put({id:"synthetic-line",createdAt:now,updatedAt:now,saleId:"synthetic-sale",productId:"P1234567890ABCDEF",name:"合成商品",price:110,taxRate:8,quantity:1,tracked:false,net:108});
      tx.objectStore("reportTotals").clear();tx.objectStore("reportLedger").clear();
      tx.oncomplete=()=>{open.result.close();resolve();};tx.onerror=()=>reject(tx.error);
    };
  }));
  await btn("売上").click();
  await expect(btn("PDFを保存")).toBeVisible();await expect(btn("CSVを保存")).toBeVisible();
  await btn("会計ソフト向け仕訳CSV").click();
  const modal=page.getByRole("dialog",{name:"会計ソフト向け仕訳CSV"});
  await expect(modal).toBeVisible();
  await modal.getByRole("button",{name:"集計・出力内容を確認"}).click();
  await expect(modal.getByText("対象 1 件")).toBeVisible();
  await expect(modal.getByText("差引合計")).toBeVisible();
  await expect(modal.getByRole("button",{name:"仕訳CSVを保存"})).toBeDisabled();
  await modal.getByLabel("科目・税区分・期間を確認しました").check();
  const d=page.waitForEvent("download");await modal.getByRole("button",{name:"仕訳CSVを保存"}).click();
  const file=await d;expect(file.suggestedFilename()).toMatch(/ぽす_仕訳_mf/);
  const rows=Papa.parse<string[]>(await readFile(await file.path() as string,"utf8"),{skipEmptyLines:true}).data;
  expect(rows).toHaveLength(2);expect(rows[0]).toHaveLength(27);
  expect(rows[1][2]).toBe("現金");expect(rows[1][8]).toBe("108");expect(rows[1][10]).toBe("売上高");expect(rows[1][16]).toBe("108");
  await expect(modal.getByText(/出力履歴と重複しています/)).toBeVisible();
  await modal.getByRole("button",{name:"仕訳CSVを保存"}).click();
  await expect(page.getByRole("dialog",{name:"確認"})).toContainText("二重計上");
  await page.getByRole("dialog",{name:"確認"}).getByRole("button",{name:"キャンセル"}).click();
  // Same immutable source rows through both other supported import formats.
  for(const format of ["freee","yayoi"] as const){
    await modal.getByLabel("出力形式").selectOption(format);
    await modal.getByLabel("科目・税区分・期間を確認しました").check();
    const event=page.waitForEvent("download");
    await modal.getByRole("button",{name:"仕訳CSVを保存"}).click();
    const confirm=page.getByRole("dialog",{name:"確認"});
    await expect(confirm).toContainText("二重計上");
    await confirm.getByRole("button",{name:"続ける",exact:true}).click();
    const csv=await event;
    const decoded=new TextDecoder(format==="yayoi"?"shift_jis":"utf-8").decode(await readFile(await csv.path() as string));
    const parsed=Papa.parse<string[]>(decoded,{skipEmptyLines:true}).data;
    expect(parsed.every(row=>row.length===(format==="yayoi"?25:16))).toBe(true);
    expect(decoded).toContain("売上高");expect(decoded).toContain("現金");expect(decoded).toContain("108");
  }
  await modal.getByRole("button",{name:"閉じる",exact:true}).click();
  await expect(btn("PDFを保存")).toBeVisible();
});
