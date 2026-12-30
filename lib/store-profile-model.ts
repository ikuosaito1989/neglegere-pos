import {shopNameStorageLimit} from "./shop-name";
import { z } from "zod";
const text=(max:number)=>z.string().trim().max(max).refine(v=>!/[\u0000-\u001f\u007f]/.test(v),"改行や制御文字は使用できません");
const raw=z.object({
  postalCode:z.string().regex(/^(?:[0-9]{7})?$/),
  prefecture:text(20),municipality:text(60),townAddress:text(120),building:text(80),
  phone:text(40),registration:z.string().regex(/^(?:T[0-9]{13})?$/,"登録番号はTと13桁の数字です")
}).strict();
export type StoreProfile=z.infer<typeof raw>;
export const emptyStoreProfile:StoreProfile={postalCode:"",prefecture:"",municipality:"",townAddress:"",building:"",phone:"",registration:""};
export const profileAddress=(p:StoreProfile)=>[p.postalCode?"〒"+p.postalCode.slice(0,3)+"-"+p.postalCode.slice(3):"",p.prefecture+p.municipality+p.townAddress,p.building].filter(Boolean).join(" ");
export const storeProfile=raw.refine(p=>profileAddress(p).length<=180,"住所は180文字以内にしてください");
export const storeProfileRecord=z.object({name:text(shopNameStorageLimit).refine(Boolean),revision:z.int().nonnegative(),profile:storeProfile});
export type StoreProfileRecord=z.infer<typeof storeProfileRecord>;
