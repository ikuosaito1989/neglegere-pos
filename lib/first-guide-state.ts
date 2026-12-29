/** UI-only state. Explicit store creation is the sole source of a pending
 * guide; absence is never interpreted as "new". No business data or auth token
 * is written, and this state must not be included in business backups. */
export type FirstGuideScope = {kind:"local";id:string;generation?:string}|{kind:"shared";id:string};
const prefix="pos.firstGuide.v1:";
export function firstGuideKey(scope:FirstGuideScope){return scope.kind==="local"?prefix+"local:"+(scope.generation??"legacy")+":"+scope.id:prefix+"shared:"+scope.id;}
const localPending="pending",shown="shown";
const sharedPending=(creatorHash:string)=>`pending:${creatorHash}`;
export function markLocalGuidePending(storage:Storage,id:string,generation?:string){
  const key=firstGuideKey({kind:"local",id,generation});
  try{if(storage.getItem(key)===null)storage.setItem(key,localPending);}catch{/* Optional guide never blocks a store creation. */}
}
/** A shared conversion is the same logical shop, not a new shop. Transfer
 * only an unconsumed locally-created guide, and bind it to its creator's
 * captured session hash. Existing shops and completed guides stay silent. */
export function transferPendingGuide(storage:Storage,id:string,generation:string|undefined,sharedId:string,creatorHash:string){
  if(!/^[0-9a-f]{64}$/.test(creatorHash)||!sharedId)return;
  const from=firstGuideKey({kind:"local",id,generation}),to=firstGuideKey({kind:"shared",id:sharedId});
  try{
    if(storage.getItem(from)!==localPending)return;
    if(storage.getItem(to)===null)storage.setItem(to,sharedPending(creatorHash));
    storage.setItem(from,shown);
  }catch{/* Optional metadata cannot change a committed migration result. */}
}
export function guidePending(storage:Storage,scope:FirstGuideScope){
  try{const raw=storage.getItem(firstGuideKey(scope));return scope.kind==="local"?raw===localPending:typeof raw==="string"&&/^pending:[0-9a-f]{64}$/.test(raw);}catch{return false;}
}
/** Must be called only after a fresh scope/authorization check. Mark shown
 * before exposing the modal so reload, skip, close, or another tab never
 * causes a second automatic display. Manual reopening does not consume state. */
export function claimGuide(storage:Storage,scope:FirstGuideScope,creatorHash?:string){
  try{
    const key=firstGuideKey(scope);
    const expected=scope.kind==="local"?localPending:creatorHash&&/^[0-9a-f]{64}$/.test(creatorHash)?sharedPending(creatorHash):undefined;
    if(expected===undefined||storage.getItem(key)!==expected)return false;
    storage.setItem(key,shown);return true;
  }catch{return false;}
}
