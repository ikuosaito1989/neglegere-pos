import type { db as shopDatabase, Photo } from "./db";
import type { Table } from "dexie";
import type { SharedCache, SharedImageReference, SharedSync, OfflineGrant } from "./shared-offline";

export type ImageReference = Omit<Photo,"src"> & { sha256?: string };
export function sameImage(photo: ImageReference | undefined, reference: ImageReference) {
  return photo?.id === reference.id && photo.updatedAt === reference.updatedAt &&
    photo.createdAt === reference.createdAt &&
    (!photo.sha256 || !reference.sha256 || photo.sha256 === reference.sha256);
}
const parts = <T>(rows: T[], size=500) => {
  const batches: T[][]=[];
  for(let i=0;i<rows.length;i+=size)batches.push(rows.slice(i,i+size));
  return batches;
};

// Exact structural equality, not an updatedAt shortcut. A full authoritative
// snapshot may contain an equal timestamp with different values. Preserve
// absent versus undefined fields; unsupported non-JSON types always rewrite.
function sameRecord(left: unknown,right: unknown):boolean{
  if(Object.is(left,right))return true;
  if(!left||!right||typeof left!=="object"||typeof right!=="object")return false;
  if(Array.isArray(left)||Array.isArray(right))
    return Array.isArray(left)&&Array.isArray(right)&&left.length===right.length&&left.every((value,i)=>sameRecord(value,right[i]));
  if(Object.getPrototypeOf(left)!==Object.prototype||Object.getPrototypeOf(right)!==Object.prototype)return false;
  const a=left as Record<string,unknown>,b=right as Record<string,unknown>,keys=Object.keys(a);
  return keys.length===Object.keys(b).length&&keys.every(key=>Object.hasOwn(b,key)&&sameRecord(a[key],b[key]));
}

// A same-authorization FULL snapshot is still authoritative, but expiry need
// not rewrite 10k identical rows. Bounded reads verify every incoming record,
// and absent/changed existing keys are removed before inserts (unique index
// changes cannot collide). The caller's original RW transaction is unchanged;
// no partial snapshot, timer, network, or cursor advance occurs here.
export async function reconcileFullRows(table:Table,rows:object[],guard=()=>{},advance=()=>{},removeChanged=true,
  onChange?:(previous:unknown,next:unknown)=>void){
  const incoming=new Map<string,object>();
  for(const row of rows){
    const id=(row as {id?:unknown}).id;
    if(typeof id!=="string"||incoming.has(id))throw Error("同期データの識別子を確認できません");
    incoming.set(id,row);
  }
  guard();const keys=await table.toCollection().primaryKeys();advance();
  if(keys.some(key=>typeof key!=="string"))throw Error("端末内の識別子を確認できません");
  const stale=(keys as string[]).filter(id=>!incoming.has(id));
  const changes:object[]=[],replace:string[]=[];
  for(const batch of parts([...incoming.entries()])){
    guard();
    const old=await table.bulkGet(batch.map(([id])=>id));advance();
    for(let i=0;i<batch.length;i++){
      const [id,row]=batch[i];
      if(sameRecord(old[i],row))continue;
      changes.push(row);
      onChange?.(old[i],row);
      if(removeChanged&&old[i]!==undefined)replace.push(id);
    }
  }
  // The report projection needs the old parent of a deleted item. Read
  // those rows only for the caller that actually updates that projection.
  if(onChange)for(const batch of parts(stale)){
    guard();const old=await table.bulkGet(batch);advance();
    for(const row of old)if(row!==undefined)onChange(row,undefined);
  }
  for(const batch of parts([...stale,...replace])){guard();await table.bulkDelete(batch);advance();}
  for(const batch of parts(changes)){guard();await table.bulkPut(batch);advance();}
}

// Migration happens within the same transaction as a successful authenticated
// snapshot. Old proof maps remain usable before the first post-upgrade sync.
export async function indexLegacyProofs(database: typeof shopDatabase, cache: SharedCache, guard=()=>{}) {
  if (cache.indexedProofs) return;
  await database.sharedProofs.clear();
  for(const batch of parts(Object.entries(cache.grant.proofs))) {
    guard();await database.sharedProofs.bulkPut(batch.map(([id,proof])=>({id,proof})));
  }
}
export async function applyProofRows(database: typeof shopDatabase, oldCache: SharedCache | undefined,
  grant: OfflineGrant, replace: boolean, removed: string[], guard=()=>{}, advance=()=>{}, reuseExisting=false) {
  if(replace&&reuseExisting&&oldCache?.indexedProofs&&oldCache.grant.actor===grant.actor){
    await reconcileFullRows(database.sharedProofs,Object.entries(grant.proofs).map(([id,proof])=>({id,proof})),guard,advance,false);
  }else{
    if(replace) {await database.sharedProofs.clear();advance();}
    else if(oldCache) await indexLegacyProofs(database,oldCache,guard);
    for(const batch of parts(Object.entries(grant.proofs))) {
      guard();await database.sharedProofs.bulkPut(batch.map(([id,proof])=>({id,proof})));advance();
    }
  }
  for(const batch of parts(removed)) {
    guard();await database.sharedProofs.bulkDelete(batch);advance();
  }
  return {...grant,proofs:{}};
}

// References and binary image writes are atomically paired. Compare lightweight
// metadata and keys, never load an entire store's base64 photos for comparison.
export async function indexLegacyImages(database: typeof shopDatabase, snapshot: SharedSync, guard=()=>{}) {
  if(snapshot.indexedImages) return;
  const keys=new Set(await database.productImages.toCollection().primaryKeys());
  const pending=new Set(snapshot.pendingImageIds ?? []);
  await database.sharedImageRefs.clear();
  for(const batch of parts(snapshot.imageRefs ?? [])) {
    guard();
    await database.sharedImageRefs.bulkPut(batch.map(ref=>({...ref,pending:keys.has(ref.id)&&!pending.has(ref.id)?0:1} as SharedImageReference)));
  }
}

export async function applyImageRows(database: typeof shopDatabase, previous: SharedSync | undefined,
  imageRefs: ImageReference[], delta: boolean, same: boolean, removed: string[], guard=()=>{}, advance=()=>{}) {
  if (same && previous && !previous.indexedImages)
    await indexLegacyImages(database,previous,guard);

  if(delta && previous) {
    for(const batch of parts(removed)) {
      guard();await database.productImages.bulkDelete(batch);await database.sharedImageRefs.bulkDelete(batch);advance();
    }
    for(const batch of parts(imageRefs)) {
      guard();const before=await database.sharedImageRefs.bulkGet(batch.map(ref=>ref.id));
      const changed: SharedImageReference[]=batch.flatMap((ref,index)=>{
        const old=before[index];
        return sameImage(old,ref)?[]:[{...ref,pending:1}];
      });
      const ids=changed.map(ref=>ref.id);
      if(ids.length){await database.productImages.bulkDelete(ids);await database.sharedImageRefs.bulkPut(changed);advance();}
    }
    return;
  }
  // Same-scope full reads retain matching already-downloaded binary images.
  // Role/token changes clear everything before re-indexing the authoritative refs.
  if(!same){await database.productImages.clear();await database.sharedImageRefs.clear();advance();}
  const existing = same ? await database.sharedImageRefs.toArray() : [];
  const byId = new Map(existing.map(ref=>[ref.id,ref]));
  const next = new Map(imageRefs.map(ref=>[ref.id,ref]));
  const discarded = existing.filter(ref=>!next.has(ref.id)||!sameImage(ref,next.get(ref.id)!)).map(ref=>ref.id);
  // Legacy inline-image servers have no refs; discard orphan binary keys
  // rather than reusing unverified bytes from the previous format.
  if(same&&!previous?.indexedImages&&!previous?.imageRefs) {
    await database.productImages.clear();advance();
  } else for(const batch of parts(discarded)) {
    guard();await database.productImages.bulkDelete(batch);advance();
  }
  await database.sharedImageRefs.clear();advance();
  for(const batch of parts(imageRefs)){
    guard();const indexed:SharedImageReference[]=batch.map(ref=>({
      ...ref,pending:sameImage(byId.get(ref.id),ref)&&byId.get(ref.id)?.pending===0?0:1
    }));
    await database.sharedImageRefs.bulkPut(indexed);advance();
  }
}
