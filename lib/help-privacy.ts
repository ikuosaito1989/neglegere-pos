type StoreRef={id:string;name:string};
/** Never insert local DB values into a model request. If a person types a
 * known store name or ID, strip it as well; other-store questions are denied.
 * This is a data boundary, not an intent classifier. */
export function protectStoreText(text:string,stores:readonly StoreRef[],selected:string|null|undefined){
  let value=text;
  let other=false;
  const terms=stores.flatMap(store=>[
    {text:store.id,selected:store.id===selected},
    {text:store.name,selected:store.id===selected}
  ]).filter(term=>term.text.length>1).sort((a,b)=>b.text.length-a.text.length);
  for(const term of terms){
    if(!value.includes(term.text))continue;
    if(!term.selected)other=true;
    value=value.replaceAll(term.text,term.selected?"現在の店舗":"他の店舗");
  }
  return {text:value,other};
}
