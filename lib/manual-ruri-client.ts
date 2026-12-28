type Reply = { id: number; kind: "ready" | "error" | "result" | "progress"; file?: string; results?: string[]; scores?: number[] };
export class RuriClient {
  private worker: Worker;
  private next = 0;
  private pending?: { reject: (e: Error) => void; timer: ReturnType<typeof setTimeout> };
  constructor() { this.worker = new Worker("/manual-ruri-worker.js", {type:"module",name:"pos-manual-ruri-chat"}); }
  request(command: object, progress?: (file: string) => void) {
    const id = ++this.next;
    return new Promise<Reply>((resolve,reject)=>{
      const finish=()=>{if(this.pending)clearTimeout(this.pending.timer);this.pending=undefined;};
      const timer=setTimeout(()=>{finish();reject(Error("timeout"));this.close();},120000);
      this.pending={reject,timer};
      this.worker.onmessage=(event:MessageEvent<Reply>)=>{
        const m=event.data;if(m.id!==id)return;
        if(m.kind==="progress"){progress?.(m.file||"");return;}
        finish();if(m.kind==="error")reject(Error("worker"));else resolve(m);
      };
      this.worker.onerror=()=>{finish();reject(Error("worker"));this.close();};
      this.worker.postMessage({...command,id});
    });
  }
  close(){this.worker.terminate();if(this.pending){clearTimeout(this.pending.timer);this.pending.reject(Error("closed"));this.pending=undefined;}}
}
