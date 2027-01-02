import {test,expect,type Page} from "@playwright/test";
import {skipOptionalCashOpening} from "./support/cash-opening";
import type {Product} from "../lib/db";
test.use({serviceWorkers:"block",viewport:{width:375,height:667}});
test.beforeEach(async({page})=>{await skipOptionalCashOpening(page);});
const b=(page:Page,name:string)=>page.getByRole("button",{name,exact:true});
const tax=(page:Page)=>page.getByLabel("税込価格の税率");
async function newProduct(page:Page){await b(page,"商品を登録").click();await expect(tax(page)).toBeVisible();}
async function saveProduct(page:Page,name:string,rate:string){await page.getByLabel("商品名",{exact:true}).fill(name);await page.getByLabel("価格（円）",{exact:true}).fill("200");await tax(page).selectOption(rate);await b(page,"保存する").click();await expect(b(page,"商品を登録")).toBeVisible();}
async function cancel(page:Page){await b(page,"戻る").click();const confirm=page.getByRole("button",{name:"破棄して戻る",exact:true});await expect(confirm.or(b(page,"商品を登録"))).toBeVisible();if(await confirm.isVisible())await confirm.click();await expect(b(page,"商品を登録")).toBeVisible();}
async function products(page:Page){await b(page,"商品").click();await expect(b(page,"商品を登録")).toBeVisible();}
test("新規登録税率は成功時のみ記憶し、編集・失敗・取消・別店舗・再起動に混在しない",async({page,context},info)=>{
 test.setTimeout(120000);
 const origin=new URL(info.project.use.baseURL!).origin;
 await context.route("**/*",r=>new URL(r.request().url()).origin===origin||r.request().url().startsWith("blob:")?r.continue():r.abort());
 await page.addInitScript(()=>Object.defineProperty(navigator,"standalone",{get:()=>true}));
 await page.goto("/");await products(page);
 await newProduct(page);await expect(tax(page)).toHaveValue("10");await saveProduct(page,"税率検証商品", "8");
 await newProduct(page);await expect(tax(page)).toHaveValue("8");await tax(page).selectOption("0");await cancel(page);
 await newProduct(page);await expect(tax(page)).toHaveValue("8");
 await page.getByLabel("商品名",{exact:true}).fill("税率検証商品");await page.getByLabel("価格（円）",{exact:true}).fill("300");await tax(page).selectOption("0");await b(page,"保存する").click();
 await expect(page.getByText("同じ名前の商品が登録済みです",{exact:true})).toBeVisible();await cancel(page);
 await page.getByText("税率検証商品",{exact:true}).click();await expect(tax(page)).toHaveValue("8");await tax(page).selectOption("10");await b(page,"保存する").click();await expect(b(page,"商品を登録")).toBeVisible();
 await page.getByText("税率検証商品",{exact:true}).click();await expect(tax(page)).toHaveValue("10");await b(page,"複製").click();await expect(tax(page)).toHaveValue("10");await b(page,"保存する").click();await expect(b(page,"商品を登録")).toBeVisible();
 await newProduct(page);await expect(tax(page)).toHaveValue("8");await cancel(page);
 await page.reload();await products(page);await newProduct(page);await expect(tax(page)).toHaveValue("8");await cancel(page);
 await page.evaluate(()=>{const id="71f7fa7d-acf1-49d9-9df6-c11ce54ba680";localStorage.setItem("neglegere-pos:shop:"+id,JSON.stringify({id,name:"税率別店舗"}));localStorage.setItem("neglegere-pos:active",id);});
 await page.reload();await expect(page.locator(".shop-select")).toContainText("税率別店舗");await products(page);await newProduct(page);await expect(tax(page)).toHaveValue("10");await saveProduct(page,"別店舗商品","0");
 await newProduct(page);await expect(tax(page)).toHaveValue("0");await cancel(page);
 await page.evaluate(()=>localStorage.setItem("neglegere-pos:active","default"));await page.reload();await products(page);await newProduct(page);await expect(tax(page)).toHaveValue("8");
 // Even a manually seeded former 1% preference must not select it now.
 await cancel(page);await page.evaluate(()=>{for(let i=0;i<localStorage.length;i++){const key=localStorage.key(i);if(key?.startsWith("pos.lastProductTax:")&&localStorage.getItem(key)==="8")localStorage.setItem(key,"1");}});
 await page.clock.setFixedTime(new Date("2027-01-02T00:00:00+09:00"));await newProduct(page);await expect(tax(page)).toHaveValue("10");await expect(tax(page).locator('option[value="1"]')).toBeDisabled();
});
test("認可共有店舗の新規保存だけで税率を引継ぎ、同じ店でも別ログインには渡さない",async({page,context},info)=>{
 test.setTimeout(120000);
 const origin=new URL(info.project.use.baseURL!).origin,store={id:crypto.randomUUID(),name:"共有税率検証店",role:"owner"};
 const rows=new Map<string,Product>();let version=1,actor="A";const payloads:Product[]=[];
 await context.route("**/*",r=>new URL(r.request().url()).origin===origin||r.request().url().startsWith("blob:")?r.continue():r.abort());
 await page.addInitScript(id=>{localStorage.setItem("pos.remote",id);if(!localStorage.getItem("pos.session"))localStorage.setItem("pos.session","e".repeat(64));Object.defineProperty(navigator,"standalone",{get:()=>true});},store.id);
 await context.route("https://neglegere.com/api/pos",async route=>{
  const headers={"access-control-allow-origin":"*","access-control-allow-headers":"authorization,content-type","access-control-allow-methods":"POST,OPTIONS"};
  if(route.request().method()==="OPTIONS")return route.fulfill({status:204,headers});
  const {action,payload}=route.request().postDataJSON();
  if(action==="account")return route.fulfill({headers,json:{owner:true,stores:[store],members:[],invitations:[],productDetails:true,offlineCheckout:true,deltaSync:true}});
  if(action==="read"){const products=payload?.cursor==="v"+version?[]:[...rows.values()];return route.fulfill({headers,json:{role:"owner",version,cursor:"v"+version,serverTime:Date.now(),...(payload?.cursor?{delta:true}:{}),data:{products},productImageRefs:[],deleted:{},offlineGrant:{actor,issuedAt:Date.now()-1000,expiresAt:Date.now()+600000,proofs:Object.fromEntries(products.map(p=>[p.id,"synthetic-proof"]))}}});}
  if(action==="product"){const item:Product=payload.item;payloads.push(item);if(item.name==="拒否商品")return route.fulfill({status:409,headers,json:{error:"検証用の保存拒否"}});const p={...item,updatedAt:Date.now()+version,productNumber:rows.get(item.id)?.productNumber??rows.size+1};rows.set(p.id,p);version++;return route.fulfill({headers,json:{product:p,image:null,version}});}
  throw Error("unexpected "+action);
 });
 await page.goto("/");await products(page);await newProduct(page);await expect(tax(page)).toHaveValue("10");
 await saveProduct(page,"共有税率商品","8");expect(payloads.at(-1)?.taxRate).toBe(8);
 await newProduct(page);await expect(tax(page)).toHaveValue("8");await tax(page).selectOption("0");await cancel(page);
 await newProduct(page);await expect(tax(page)).toHaveValue("8");await page.getByLabel("商品名",{exact:true}).fill("拒否商品");await page.getByLabel("価格（円）",{exact:true}).fill("200");await tax(page).selectOption("0");await b(page,"保存する").click();await expect.poll(()=>payloads.at(-1)?.name).toBe("拒否商品");expect([...rows.values()].some(row=>row.name==="拒否商品")).toBe(false);const failure=page.getByRole("dialog",{name:"操作の確認と回復"});await expect(failure.getByRole("heading",{name:"操作を完了できませんでした"})).toBeVisible();await failure.getByRole("button",{name:"戻る",exact:true}).click();await expect(failure).toBeHidden();await cancel(page);
 await page.reload();await products(page);await newProduct(page);await expect(tax(page)).toHaveValue("8");await cancel(page);
 actor="B";await page.evaluate(()=>localStorage.setItem("pos.session","f".repeat(64)));await page.reload();await products(page);await newProduct(page);await expect(tax(page)).toHaveValue("10");
});
