/** A disposable local search index; product and category source strings must
 * match before any cached alias can be used. Never transmit these records. */
export type ProductReading = {id:string; signature:string; aliases:string[]};
export type ReadingFields={id:string;name:string;category:string};
export const readingSignature=(p:ReadingFields)=>JSON.stringify([p.name,p.category]);
export const needsReading=(p:ReadingFields)=>/[\p{Script=Han}]/u.test(p.name+" "+p.category);
export function aliasesFor(p:ReadingFields,readings:ReadonlyMap<string,ProductReading>){
  const row=readings.get(p.id);
  return row?.signature===readingSignature(p)?row.aliases:[];
}
export function parseReadingDictionary(text:string):Map<string,string>{
  const map=new Map<string,string>();
  for(const line of text.split("\n")){
    const split=line.indexOf("\t");
    if(split>0)map.set(line.slice(0,split),line.slice(split+1));
  }
  return map;
}
const kana=(s:string)=>s.normalize("NFKC").replace(/[ァ-ヶ]/g,c=>String.fromCharCode(c.charCodeAt(0)-0x60)).toLowerCase();
const han=/\p{Script=Han}/u;

/** Bounded longest lexical match with a small beam of attested readings.
 * Unknown names are not invented; unknown kanji are retained as boundaries.
 * This is not a full morphological analyzer. */
export function readingVariants(text:string,dictionary:ReadonlyMap<string,string>):string[]{
  if(!han.test(text))return [];
  const chars=Array.from(text.normalize("NFKC"));
  let results=[""], changed=false;
  for(let i=0;i<chars.length;){
    let chosen="",width=0;
    // Only consider word segments containing Han; avoid re-reading every
    // kana/ASCII character, and bound compound lookup even in long names.
    for(let end=Math.min(chars.length,i+18);end>i;end--){
      const word=chars.slice(i,end).join("");
      if(!han.test(word))continue;
      const known=dictionary.get(word);
      if(known){chosen=known;width=end-i;break;}
    }
    const values=chosen?chosen.split(","): [kana(chars[i])];
    if(chosen)changed=true;
    const next:string[]=[];
    for(const prefix of results)for(const value of values){
      if(next.length<4)next.push(prefix+value);
    }
    results=next;i+=width||1;
  }
  return changed?[...new Set(results.filter(v=>v!==kana(text)))]:[];
}
export function deriveReading(p:ReadingFields,dictionary:ReadonlyMap<string,string>,memo?:Map<string,string[]>):ProductReading{
  const read=(text:string)=>{
    const known=memo?.get(text);
    if(known)return known;
    const variants=readingVariants(text,dictionary);
    // Bound transient repeated-category optimization even for a unique-name store.
    if(memo&&memo.size<4096)memo.set(text,variants);
    return variants;
  };
  return {id:p.id,signature:readingSignature(p),aliases:[...new Set([...read(p.name),...read(p.category)])]};
}
