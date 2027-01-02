import { useMemo,useState } from "react";
import type { Product } from "../lib/db";
import {createProductSearch} from "../lib/product-search";
import {RelatedProductResults,useProductSemanticSearch} from "./product-semantic-search";
import {useProductSearchQuery} from "./product-search-query";
import { ClearableInput } from "./clearable-input";
import {readingAliases,useProductReadings,readingSearchStatus,readingResultCount,ReadingSearchFeedback} from "./product-reading-context";
import {SearchFilterButton,SearchFilterSheet,SearchFocusHeader,useSearchFocus} from "./search-focus";

export function useProductFilter(products: Product[],onFilterChange?:()=>void,enabled=true,localReadings?:ReturnType<typeof useProductReadings>) {
  const [query, setQuery] = useState("");
  const [category, setCategory] = useState("all");
  const [draft,setDraft]=useState<string>();
  const {effectiveQuery,pending,compositionEvents}=useProductSearchQuery(query);
  const {attach,finish:finishSearch,onFocus:focusSearch,onBlur:blurSearch,attribute:searchAttribute}=useSearchFocus(enabled);
  const sharedReadings=useProductReadings();
  const readings=localReadings??sharedReadings;
  const readingStatus=readingSearchStatus(readings,effectiveQuery);
  const categories=useMemo(()=>[...new Set(products.map(p=>p.category).filter(Boolean))]
    .sort((a,b)=>a.localeCompare(b,"ja")),[products]);
  const search=useMemo(()=>enabled?createProductSearch(products,readingAliases(readings.rows)):undefined,[enabled,products,readings.rows]);
  const matches=useMemo(()=>search?.search(effectiveQuery)??products,[search,products,effectiveQuery]);
  const filtered=useMemo(()=>category==="all"?matches:matches.filter(p=>category==="category:"+p.category),[matches,category]);
  const related=useProductSemanticSearch(products,pending?"":effectiveQuery,matches,enabled);
  const relatedVisible=related.filter(p=>category==="all"||category==="category:"+p.category);
  const draftCount=useMemo(()=>draft===undefined?0:draft==="all"?matches.length:matches.filter(p=>draft==="category:"+p.category).length,[draft,matches]);
  const controls = (
    <>
      <SearchFocusHeader title="商品を検索" finish={finishSearch}/>
      <ClearableInput
        aria-label="商品検索"
        placeholder="商品名・メモ・番号・コードで検索"
        type="search"
        value={query}
        onValueChange={value=>{if(value!==query)onFilterChange?.();setQuery(value);}}
        {...compositionEvents}
        onFocus={focusSearch} onBlur={()=>{compositionEvents.onBlur();blurSearch();}}
      />
      <div className="search-list-toolbar"><small aria-live="polite">{pending?"検索結果を更新中":readingResultCount(filtered.length,readingStatus)}</small>
      <SearchFilterButton active={category!=="all"} onClick={()=>{finishSearch();setDraft(category);}}/></div>
      {pending?<small role="status">検索中…</small>:<ReadingSearchFeedback status={readingStatus}/>}
      {draft!==undefined&&<SearchFilterSheet count={pending||readingStatus!=="ready"?"条件を適用":draftCount.toLocaleString("ja-JP")+"件の商品を表示"}
        apply={()=>{if(draft!==category)onFilterChange?.();setCategory(draft);setDraft(undefined);}}
        close={()=>setDraft(undefined)} reset={()=>setDraft("all")}>
        <label>カテゴリーで絞り込む<select aria-label="カテゴリーで絞り込む" value={draft} onChange={e=>setDraft(e.target.value)}>
          <option value="all">すべてのカテゴリー</option><option value="category:">カテゴリーなし</option>
          {categories.map(name=><option key={name} value={"category:"+name}>{name}</option>)}
        </select></label>
      </SearchFilterSheet>}
    </>
  );
  const relatedControls=<RelatedProductResults rows={relatedVisible} choose={value=>{onFilterChange?.();setQuery(value);}}/>;
  return { filtered, controls, relatedControls, filterKey: JSON.stringify([category,effectiveQuery]),searchPending:pending,readingStatus,searchAttach:attach,searchAttribute,finishSearch };
}
