import {defaultProductCategories,type DefaultProductCategory} from "./product-category-default";
import {semanticVector} from "./product-semantic";
import {normalizeSearchText} from "./product-search";
import {RURI_REVISION} from "./manual-ruri-model";
import vectors from "./product-category-vectors.json";

// Only a well-separated high similarity may become an initial selection.
// Generic placeholders and identifier-like strings do not deserve suggestions.
export function categorySemanticQueryAllowed(value:string){
  const name=normalizeSearchText(value);
  return name.length>=2&&Array.from(name).length<=80&&/[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]/u.test(name)&&
    !/^(?:未登録|不明|未知|その他|商品|商品名|てすと|test)(?:[のな]?商品)?[0-9 ]*$/u.test(name);
}
const anchors=vectors.revision===RURI_REVISION?vectors.rows.flatMap(row=>{
  const category=defaultProductCategories.find(c=>c===row.category),vector=semanticVector(row.vector);
  return category&&vector?[{category,vector}]:[];
}):[];
export function categorySemanticResult(raw:unknown):{choices:DefaultProductCategory[];automatic?:DefaultProductCategory}{
  const query=semanticVector(raw);if(!query||anchors.length!==defaultProductCategories.length)return {choices:[]};
  const ranks=anchors.map(({category,vector})=>({category,score:vector.reduce((total,value,index)=>total+value*query[index],0)}))
    .sort((a,b)=>b.score-a.score);
  if(ranks[0].score<.80)return {choices:[]};
  const choices=ranks.slice(0,2).filter((row,index)=>index===0||row.score>=.78&&ranks[0].score-row.score<=.04).map(row=>row.category);
  // Ruri is a retriever, not a calibrated classifier. Require a high score
  // AND separation for automatic input; otherwise show alternatives only.
  const automatic=ranks[0].score>=.82&&ranks[0].score-ranks[1].score>=.04?ranks[0].category:undefined;
  return {choices,automatic};
}

export function categorySemanticSuggestions(raw:unknown){return categorySemanticResult(raw).choices;}
