import { useMemo,useState } from "react";
import type { Product } from "../lib/db";
import {createProductSearch} from "../lib/product-search";
import {useProductSearchQuery} from "./product-search-query";
import { ClearableInput } from "./clearable-input";

export function useProductFilter(products: Product[],onFilterChange?:()=>void,enabled=true) {
  const [query, setQuery] = useState("");
  const [category, setCategory] = useState("all");
  const {effectiveQuery,pending,compositionEvents}=useProductSearchQuery(query);
  const categories=useMemo(()=>[...new Set(products.map(p=>p.category).filter(Boolean))]
    .sort((a,b)=>a.localeCompare(b,"ja")),[products]);
  // The register remains free of index setup until a picker is actually used.
  const search=useMemo(()=>enabled?createProductSearch(products):undefined,[enabled,products]);
  const filtered=useMemo(()=>{
    const matches=search?.search(effectiveQuery)??products;
    return category==="all"?matches:matches.filter(p=>category==="category:"+p.category);
  },[search,products,effectiveQuery,category]);
  const controls = (
    <>
      <label>
        カテゴリーで絞り込む
        <select value={category} onChange={(e) => {if(e.target.value!==category)onFilterChange?.();setCategory(e.target.value);}}>
          <option value="all">すべてのカテゴリー</option>
          <option value="category:">カテゴリーなし</option>
          {categories.map((name) => (
            <option key={name} value={"category:" + name}>
              {name}
            </option>
          ))}
        </select>
      </label>
      <ClearableInput
        aria-label="商品検索"
        placeholder="商品名・カテゴリー・商品番号・コードで検索"
        type="search"
        value={query}
        onValueChange={value=>{if(value!==query)onFilterChange?.();setQuery(value);}}
        {...compositionEvents}
      />
      {pending&&<small role="status">検索中…</small>}
    </>
  );
  return { filtered, controls, filterKey: JSON.stringify([category,effectiveQuery]),searchPending:pending };
}
