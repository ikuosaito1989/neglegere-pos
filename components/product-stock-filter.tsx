import { useMemo,useState } from "react";
import { Check,Circle } from "lucide-react";
import { Button } from "./button";
import {SearchFilterSheet} from "./search-focus";
import {productSortOptions,type ProductSort} from "../lib/product-sort";
import type {Product} from "../lib/db";
import {isLowStock} from "../lib/inventory";

export type StockFilter="all"|"available"|"empty"|"unmanaged"|"low";
export type ProductFilters={category?:string;stock:StockFilter;sort:ProductSort};
export const defaultProductFilters:ProductFilters={stock:"all",sort:"updated-new"};
export function matchesStock(product:Pick<Product,"stock"|"lowStockThreshold">,filter:StockFilter){
  return filter==="all" || (filter==="low"?isLowStock(product):filter==="unmanaged"?product.stock===null:
    product.stock!==null&&(filter==="available"?product.stock>0:product.stock<=0));
}
export function matchesProductFilter(p:Product,filter:ProductFilters){
  return (filter.category===undefined||p.category===filter.category)&&matchesStock(p,filter.stock);
}
export function ProductStockFilterSheet({initial,categories,products,apply,close,searchIncomplete=false,lowStockAvailable=true}:{
  initial:ProductFilters;categories:string[];products:Product[];searchIncomplete?:boolean;lowStockAvailable?:boolean;apply:(filters:ProductFilters)=>void;close:()=>void;
}){
  const [draft,setDraft]=useState(initial);
  const count=useMemo(()=>products.reduce((sum,p)=>sum+Number(matchesProductFilter(p,draft)),0),[products,draft.category,draft.stock]); // eslint-disable-line react-hooks/exhaustive-deps
  return <SearchFilterSheet count={searchIncomplete?"条件を適用":count.toLocaleString("ja-JP")+"件の商品を表示"} apply={()=>apply(draft)} reset={()=>setDraft(defaultProductFilters)} close={close}>
    <label>カテゴリー<select aria-label="カテゴリーで絞り込む" value={draft.category===undefined?"all":"category:"+draft.category} onChange={e=>setDraft(d=>({...d,category:e.target.value==="all"?undefined:e.target.value.slice(9)}))}>
      <option value="all">すべてのカテゴリー</option><option value="category:">カテゴリーなし</option>
      {categories.map(name=><option key={name} value={"category:"+name}>{name}</option>)}
    </select></label>
    <fieldset><legend>在庫状況</legend><div className="search-stock-grid">
      {([["all","すべて"],["available","在庫あり"],["empty","在庫なし"],["unmanaged","在庫管理なし"],["low","在庫が少ない"]] as const).filter(([value])=>value!=="low"||lowStockAvailable).map(([value,label])=>
        <Button key={value} type="button" variant="outline" data-stock={value} aria-pressed={draft.stock===value}
          onClick={()=>setDraft(d=>({...d,stock:value}))}>{draft.stock===value?<Check size={16} aria-hidden="true"/>:<Circle size={16} aria-hidden="true"/>}{label}</Button>)}
    </div></fieldset>
    <label>並び替え<select aria-label="並べ替え" value={draft.sort} onChange={e=>setDraft(d=>({...d,sort:e.target.value as ProductSort}))}>
      {productSortOptions.map(([value,label])=><option key={value} value={value}>{label}</option>)}
    </select></label>
  </SearchFilterSheet>;
}
