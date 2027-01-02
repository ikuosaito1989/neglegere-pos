import guide from "../public/manual-content/ja.json";
import sizes from "../app/manual/image-sizes.json";
import {native} from "./platform";

export type ManualArticle=(typeof guide.articles)[number];
export type ManualFigureData={articleId:string;title:string;src:string;alt:string;step:number;width:number;height:number};

export function manualArticle(id:unknown):ManualArticle|undefined{
  return typeof id==="string"?guide.articles.find(a=>a.id===id):undefined;
}
/** Only an exact, published manual article may supply a screenshot. Model
 * URLs, store attachments, unknown IDs and related-article guesses are not
 * accepted. There is one reviewed screenshot per article/step. */
export function manualFigure(id:unknown):ManualFigureData|undefined{
  const article=manualArticle(id);if(!article)return;
  const {figure}=article;
  if(!/^\/(manual-shots|lp)\/[a-zA-Z0-9_-]+\.webp$/.test(figure.src)||
    !Number.isSafeInteger(figure.step)||figure.step<1||figure.step>article.steps.length||!figure.alt.trim())return;
  const size=(sizes as Record<string,number[]>)[figure.src];
  if(!size||size.length!==2||!size.every(n=>Number.isSafeInteger(n)&&n>0))return;
  return {articleId:article.id,title:article.title,src:figure.src,alt:figure.alt,step:figure.step,width:size[0],height:size[1]};
}
export function bundledManualFigureSource(figure:ManualFigureData){
  return native&&figure.src.startsWith("/lp/")?figure.src.replace("/lp/","/manual-shots/lp-"):figure.src;
}
/** A public operation answer is the sole cloud result eligible for a figure.
 * Old/unclassified records, store results, and transaction detail links must
 * not gain a screenshot just because an article-like string was supplied. */
export function cloudManualFigure(message:{answer?:unknown;article?:unknown;private?:boolean;links?:readonly unknown[];presentation?:unknown}){
  if(message.private!==false||typeof message.answer!=="string"||!message.answer.trim()||message.links?.length||message.presentation!==undefined)return;
  return manualFigure(message.article);
}
/** Resolve only a precached, same-origin public manual screenshot. Serwist
 * stores revision query params on the cache key. If the same path has
 * multiple revisions while an update is installing, don't guess which is
 * current. The offline AI never falls back to fetch. */
export async function cachedManualFigure(figure:ManualFigureData):Promise<Blob|undefined>{
  const approved=manualFigure(figure.articleId);
  if(!approved||approved.src!==figure.src)return;
  const url=new URL(figure.src,location.href);
  if(url.origin!==location.origin)return;
  try{
    const storage=globalThis.caches;if(!storage)return;
    const candidates:{cache:Cache;request:Request}[]=[];
    for(const name of await storage.keys()){
      const cache=await storage.open(name);
      for(const request of await cache.keys(url.href,{ignoreSearch:true})){
        const key=new URL(request.url);
        if(key.origin===url.origin&&key.pathname===url.pathname)candidates.push({cache,request});
      }
    }
    if(!candidates.length||new Set(candidates.map(x=>x.request.url)).size!==1)return;
    const {cache,request}=candidates[0],result=await cache.match(request);
    if(!result?.ok||!/^image\/(webp|png|jpeg)(?:;|$)/i.test(result.headers.get("Content-Type")||""))return;
    const data=await result.blob();
    if(data.size<1||data.size>3*1024*1024)return;
    return data;
  }catch{return undefined;}
}
