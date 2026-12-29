import { useState } from "react";
import type { Product } from "../lib/db";
import { ClearableInput } from "./clearable-input";

export function useProductFilter(products: Product[],onFilterChange?:()=>void) {
  const [query, setQuery] = useState("");
  const [category, setCategory] = useState("all");
  const categories = [
    ...new Set(products.map((p) => p.category).filter(Boolean)),
  ].sort((a, b) => a.localeCompare(b, "ja"));
  const filtered = products.filter(
    (p) =>
      (category === "all" || category === "category:" + p.category) &&
      [p.name, p.category, p.id, p.scanCode]
        .join(" ")
        .toLowerCase()
        .includes(query.trim().toLowerCase()),
  );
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
        placeholder="商品名・カテゴリー・商品コードで検索"
        type="search"
        value={query}
        onValueChange={value=>{if(value!==query)onFilterChange?.();setQuery(value);}}
      />
    </>
  );
  return { filtered, controls, filterKey: JSON.stringify([category, query]) };
}
