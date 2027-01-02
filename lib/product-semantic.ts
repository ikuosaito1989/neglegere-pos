import {normalizeSearchText} from "./product-search";
type SemanticProduct={id:string;name:string;category:string;scanCode?:string|null;productNumber?:number;deleted?:boolean};
export const SEMANTIC_LIMIT=10000;
export const SEMANTIC_THRESHOLD=.85;
export const SEMANTIC_VECTOR_SIZE=256;
// Exclude numerical, SKU, QR and arbitrary ASCII code-like queries. Ordinary
// text search always handles these, including partial codes, without AI.
export function semanticQueryAllowed(query:string,products:readonly SemanticProduct[]){
 const q=query.normalize("NFKC").trim();
 return q.length>=2&&Array.from(q).length<=80&&/^[\p{L}\p{M}ー ]+$/u.test(q)
   && /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]/u.test(q)
   && !products.some(p=>[p.id,p.scanCode??""].some(code=>code&&normalizeSearchText(code).includes(normalizeSearchText(q))));
}
export function semanticText(product:SemanticProduct){
 // Product notes may contain personal information: literal search only.
 // Neither prices, codes, memos nor stock levels enter the model.
 return Array.from([product.name,product.category].filter(Boolean).join("。")).slice(0,200).join("");
}
export function semanticCategory(product:SemanticProduct){return Array.from(product.category.trim()).slice(0,200).join("");}
export function semanticVector(value:unknown):Float32Array|undefined{
 if(!Array.isArray(value)||value.length!==SEMANTIC_VECTOR_SIZE||!value.every(v=>typeof v==="number"&&Number.isFinite(v)))return;
 const norm=Math.hypot(...value);
 if(norm<.99||norm>1.01)return;
 return Float32Array.from(value);
}
export function relatedProducts<T extends SemanticProduct>(products:readonly T[],ordinary:ReadonlySet<string>,vectors:ReadonlyMap<string,Float32Array>,query:Float32Array,threshold=SEMANTIC_THRESHOLD){
 const best:{product:T;score:number}[]=[];
 for(const p of products){
  if(p.deleted||ordinary.has(p.id))continue;
  const v=vectors.get(semanticText(p))??vectors.get(semanticCategory(p));if(!v)continue;
  let score=0;for(let i=0;i<SEMANTIC_VECTOR_SIZE;i++)score+=v[i]*query[i];
  if(score<threshold)continue;
  // Score only current authorized rows and limit selectable results.
  best.push({product:p,score});best.sort((a,b)=>b.score-a.score||a.product.id.localeCompare(b.product.id));if(best.length>5)best.pop();
 }
 return best.map(row=>row.product);
}
