import Dexie, { type Table } from "dexie";
import type {Thread} from "../components/history-drawer";
export type LocalTurn = { id:string; q:string; article?:string; choices?:string[]; unavailable?:boolean; error?:boolean; };
export type LocalManualThread = Thread & { scope:string; messages:LocalTurn[] };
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
  return (await table().where("scope").equals(scope).toArray()).sort((a,b)=>b.updated.localeCompare(a.updated));
}
export async function readManualThread(scope:string,id:string){
  const row=await table().get(id);if(row?.scope!==scope)throw Error("scope");return row;
}
export async function saveManualThread(scope:string,row:LocalManualThread){
  if(row.scope!==scope||row.messages.length>100)throw Error("scope");
  const t=table();await t.db.transaction("rw",t,async()=>{
    const prior=await t.get(row.id);
    if(prior&&prior.scope!==scope)throw Error("scope");
    await t.put(row);
    const rows=await manualThreads(scope);if(rows.length>40)await t.bulkDelete(rows.slice(40).map(x=>x.id));
  });
}
export async function deleteManualThread(scope:string,id:string){
  const t=table();await t.db.transaction("rw",t,async()=>{await readManualThread(scope,id);await t.delete(id);});
}
