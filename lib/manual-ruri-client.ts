import { nativeRuriAssets,isNativeRuriStorage,usesRuriPageStorage,interruptRuriBackground } from "./manual-ruri-model";
import { RuriError,ruriFailure } from "./manual-ruri-error";
declare const POS_IOS_RURI_WORKER_SOURCE:string|undefined;
type Command={operation:"load";download:boolean}|{operation:"search";query:string}|{operation:"embed";texts:string[];document:boolean};
type Reply = { id: number; kind: "ready" | "error" | "result" | "progress" | "initializing"; file?: string; results?: string[]; scores?: number[]; vectors?: number[][]; code?:string };
const activeManualClients=new Set<RuriClient>();
export function ruriManualWorking(){return activeManualClients.size>0;}
type Pending={controller:AbortController;reject:(e:Error)=>void;timer:ReturnType<typeof setTimeout>};
export class RuriClient {
  private worker?: Worker;
  private workerUrl?:string;
  private next = 0;
  private pending?:Pending;
  private closed=false;
  private ios=isNativeRuriStorage();
  private pageStorage=usesRuriPageStorage();
  constructor(private purpose:"manual"|"background"="manual"){}
  private startWorker(){
    if(this.worker)return this.worker;
    try{
      // The iOS app uses a custom URL scheme. Its worker source is embedded
      // by the native build; a local blob URL avoids scheme-handler worker
      // startup restrictions and does not fetch any executable code.
      if(this.ios){
        if(typeof POS_IOS_RURI_WORKER_SOURCE!=="string")throw Error();
        this.workerUrl=URL.createObjectURL(new Blob([POS_IOS_RURI_WORKER_SOURCE],{type:"application/javascript"}));
        this.worker=new Worker(this.workerUrl,{type:"module",name:"pos-manual-ruri-chat"});
      }else this.worker=new Worker("/manual-ruri-worker.js",{type:"module",name:"pos-manual-ruri-chat"});
      return this.worker;
    }catch{this.disposeWorker();throw new RuriError("worker");}
  }
  private disposeWorker(){
    this.worker?.terminate();this.worker=undefined;
    if(this.workerUrl){URL.revokeObjectURL(this.workerUrl);this.workerUrl=undefined;}
  }
  request(command:Command,progress?:(file:string)=>void,initializing?:()=>void){
    if(this.closed||this.pending)return Promise.reject(new RuriError("closed"));
    if(this.purpose==="manual"&&command.operation==="load"){activeManualClients.add(this);interruptRuriBackground();}
    if(this.purpose==="background"&&ruriManualWorking())return Promise.reject(new RuriError("closed"));
    const id = ++this.next;
    return new Promise<Reply>((resolve,reject)=>{
      const controller=new AbortController();
      const timeout=this.pageStorage&&command.operation==="load"&&command.download?300000:120000;
      const pending:Pending={controller,reject,timer:setTimeout(()=>failure(new RuriError("timeout")),timeout)};
      this.pending=pending;
      const current=()=>this.pending===pending&&!controller.signal.aborted;
      const finish=()=>{clearTimeout(pending.timer);if(this.pending===pending)this.pending=undefined;};
      const failure=(error:unknown)=>{
        if(!current())return;
        finish();controller.abort();this.disposeWorker();activeManualClients.delete(this);
        reject(error instanceof RuriError?error:new RuriError("worker"));
      };
      void (async()=>{
        // Page-side IDB and download support iOS and WebKit web/PWA.
        // All assets are checked against fixed SHA-256 + length. On an
        // offline load no network is ever used, including after cache loss.
        const assets=this.pageStorage&&command.operation==="load"?await nativeRuriAssets(command.download,controller.signal,progress):undefined;
        if(!current())return;
        if(assets)initializing?.();
        const worker=this.startWorker();
        worker.onmessage=(event:MessageEvent<Reply>)=>{
          const m=event.data;if(!current()||this.worker!==worker||m.id!==id)return;
          if(m.kind==="progress"){progress?.(m.file||"");return;}
          if(m.kind==="initializing"){initializing?.();return;}
          if(m.kind==="error"){failure(new RuriError(ruriFailure(m.code)));return;}
          finish();resolve(m);
        };
        worker.onerror=()=>failure(new RuriError("worker"));
        worker.onmessageerror=()=>failure(new RuriError("worker"));
        if(assets)worker.postMessage({...command,id,assets},assets);
        else worker.postMessage({...command,id});
      })().catch(failure);
    });
  }
  close(){
    this.closed=true;activeManualClients.delete(this);
    const pending=this.pending;this.pending=undefined;
    if(pending){clearTimeout(pending.timer);pending.controller.abort();pending.reject(new RuriError("closed"));}
    this.disposeWorker();
  }
}
