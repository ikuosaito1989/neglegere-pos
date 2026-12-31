import type {Product} from "./db";
const infoFields=["name","price","taxRate","category","cost","memo","scanCode","deleted","lowStockThreshold"] as const;
export function productInfoTime(p:Product){return p.productUpdatedAt??p.updatedAt;}
export function changedProductInfoTime(next:Product,previous?:Product,imageChanged=false){return !previous||imageChanged||infoFields.some(key=>JSON.stringify(next[key]??(key==="deleted"?false:null))!==JSON.stringify(previous[key]??(key==="deleted"?false:null)))?next.updatedAt:productInfoTime(previous);}
