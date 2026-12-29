import { assertSharedAvailable } from "./logout-state";
import Dexie, { type Table } from "dexie";
import type {Thread} from "../components/history-drawer";
export type LocalTurn = { id:string; q:string; article?:string; choices?:string[]; unavailable?:boolean; error?:boolean; };
export type LocalManualThread = Thread & { scope:string; messages:LocalTurn[]; authenticated?:boolean };
let db: (Dexie & {threads:Table<LocalManualThread,string>}) | undefined;
function table(){
  if(!db){db=new Dexie("neglegere-pos-ruri-chat") as Dexie & {threads:Table<LocalManualThread,string>};db.version(1).stores({threads:"id,scope,updated"});}
  return db.threads;
}
// Use only the selection/session identifiers to partition local history, never
// store records or raw credentials. No previous generative-AI history is read.
export function manualScopeStamp(){
  const reg=JSON.parse(localStorage.getItem("neglegere-pos:registry")||"null");
  const active=localStorage.getItem(reg?.generation?"neglegere-pos:active:"+reg.generation:"neglegere-pos:active")||reg?.active||"default";
  return JSON.stringify([localStorage.getItem("pos.remote")||"",localStorage.getItem("pos.session")||"",reg?.generation||"",active]);
}
export async function manualScopeKey(stamp:string){
  return Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256",new TextEncoder().encode(stamp))),n=>n.toString(16).padStart(2,"0")).join("");
}
export async function manualThreads(scope:string){
  assertSharedAvailable();
  return (await table().where("scope").equals(scope).toArray()).sort((a,b)=>b.updated.localeCompare(a.updated));
}
export async function readManualThread(scope:string,id:string){
  assertSharedAvailable();
  const row=await table().get(id);if(row?.scope!==scope)throw Error("scope");return row;
}
export async function saveManualThread(scope:string,row:LocalManualThread){
  assertSharedAvailable();
  const stamp=manualScopeStamp();
  if(await manualScopeKey(stamp)!==scope||row.scope!==scope||row.messages.length>100)throw Error("scope");
  const authenticated=Boolean((JSON.parse(stamp) as string[])[1]);
  const t=table();await t.db.transaction("rw",t,async()=>{
    const prior=await t.get(row.id);
    if(prior&&prior.scope!==scope)throw Error("scope");
    assertSharedAvailable();if(manualScopeStamp()!==stamp)throw Error("scope");
    await t.put({...row,authenticated});
    const rows=await manualThreads(scope);if(rows.length>40)await t.bulkDelete(rows.slice(40).map(x=>x.id));
  });
}
export async function deleteManualThread(scope:string,id:string){
  assertSharedAvailable();const t=table();await t.db.transaction("rw",t,async()=>{await readManualThread(scope,id);assertSharedAvailable();await t.delete(id);});
}


// Old history stores only the SHA-256 of [remote, token, generation, active].
// Recover exactly known current-token scopes from legacy local namespaces;
// never assume an unknown hash is authenticated (it may be a guest). New
// rows have an explicit boolean, without ever storing a raw session.
export async function markLegacyAuthenticatedHistory(token:string,names:string[]){
  if(!token||!names.includes("neglegere-pos-ruri-chat"))return;
  const current=JSON.parse(manualScopeStamp()) as string[];
  const remote=new Set(["",current[0]]);
  const locals=new Map<string,Set<string>>();
  const addLocal=(generation:string,id:string)=>{
    const set=locals.get(generation)??new Set<string>();set.add(id);locals.set(generation,set);
  };
  addLocal("", "default");addLocal(current[2],current[3]);
  const uuid="[0-9a-fA-F-]{36}";
  for(const name of names){
    if(name.startsWith("neglegere-pos-remote-"))remote.add(name.slice("neglegere-pos-remote-".length));
    else {
      const legacy=new RegExp("^neglegere-pos-("+uuid+")$").exec(name);
      const generation=new RegExp("^neglegere-pos-("+uuid+")-(default|"+uuid+")$").exec(name);
      if(legacy)addLocal("",legacy[1]);
      if(generation)addLocal(generation[1],generation[2]);
    }
  }
  for (let i=0;i<localStorage.length;i++){
    const key=localStorage.key(i);if(!key)continue;
    const active=new RegExp("^neglegere-pos:active:("+uuid+")$").exec(key);
    if(active){const id=localStorage.getItem(key);if(id)addLocal(active[1],id);}
    const store=new RegExp("^neglegere-pos:shop:(?:("+uuid+"):)?(default|"+uuid+")$").exec(key);
    if(store)addLocal(store[1]??"",store[2]);
    for(const prefix of ["pos.sharedScopeBlocked:","pos.sharedConfirmedRole:"])if(key.startsWith(prefix))remote.add(key.slice(prefix.length));
    if(key.startsWith("pos.archived.")){const id=localStorage.getItem(key);if(id)remote.add(id);}
  }
  const t=table(),legacy=(await t.toArray()).filter(row=>row.authenticated===undefined);
  if(!legacy.length)return;
  const wanted=new Set(legacy.map(row=>row.scope)),matched=new Set<string>();
  // Sequential digests bound memory for a large number of historical stores.
  outer:for(const r of remote)for(const [generation,ids] of locals)for(const id of ids){
    const scope=await manualScopeKey(JSON.stringify([r,token,generation,id]));
    if(wanted.has(scope))matched.add(scope);
    if(matched.size===wanted.size)break outer;
  }
  if(matched.size)await t.db.transaction("rw",t,async()=>{
    await t.filter(row=>row.authenticated===undefined&&matched.has(row.scope)).modify({authenticated:true});
  });
}
export async function deleteAuthenticatedManualHistory(names:string[]){
  if(!names.includes("neglegere-pos-ruri-chat"))return;
  const t=table();
  await t.db.transaction("rw",t,async()=>{await t.filter(row=>row.authenticated===true).delete();});
}
