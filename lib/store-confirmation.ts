/** A per-attempt lease. Waiting is bounded by the last genuine progress, not
 * total duration. Only fixed stage/reason strings may enter diagnostics. */
export type ConfirmationStage = "serial"|"store-lock"|"api-lock"|"account"|"database"|"snapshot-plan"|"snapshot-page"|"snapshot-verify"|"snapshot-save"|"outbox-replay"|"outbox-settle"|"image"|"offline-cache"|"scope-check";
export type ConfirmationStop = "timeout"|"cancel"|"scope";
export const storeTimeoutMessage="店舗の確認が止まりました。もう一度読み込むか、店舗を選び直してください。";
export const storeCancelledMessage="店舗の確認を中止しました。もう一度読み込むか、店舗を選び直してください。";
export class StoreConfirmationStopped extends Error {
  constructor(readonly reason:ConfirmationStop){
    super(reason==="cancel"?storeCancelledMessage:storeTimeoutMessage);
    this.name="StoreConfirmationStopped";
  }
}
export class StoreConfirmation {
  readonly controller = new AbortController();
  readonly signal = this.controller.signal;
  private timer:ReturnType<typeof setTimeout>|undefined;
  private progress=Date.now();
  private stage:ConfirmationStage="serial";
  private stopped:StoreConfirmationStopped|undefined;
  private completed=false;
  private atomicWaits=0;
  private readonly expiry=5000;
  constructor(private readonly onStop:(reason:ConfirmationStop)=>void) {this.schedule();}
  private schedule(){
    clearTimeout(this.timer);
    if(!this.completed&&!this.stopped)
      this.timer=setTimeout(()=>this.stop("timeout"),Math.max(0,this.expiry-(Date.now()-this.progress)));
  }
  get currentStage(){return this.stage;}
  get hasAtomicWait(){return this.atomicWaits>0;}
  atomic<T>(operation:()=>Promise<T>):Promise<T>{
    this.assert();this.atomicWaits++;
    let task:Promise<T>;
    try{task=operation();}catch(error){this.atomicWaits--;throw error;}
    // Use the underlying completion, not the outward canceled wait.
    task.then(()=>{this.atomicWaits--;},()=>{this.atomicWaits--;});
    return this.wait(task);
  }
  phase(stage:ConfirmationStage){this.assert();this.stage=stage;}
  touch(stage:ConfirmationStage){
    this.assert();
    this.stage=stage;this.progress=Date.now();this.schedule();
  }
  assert(){
    if(this.stopped)throw this.stopped;
    if(this.completed)throw new StoreConfirmationStopped("scope");
    // Browsers may suspend timers while backgrounded. Do not let a late
    // continuation revive the old scope before its delayed timer fires.
    if(Date.now()-this.progress>=this.expiry){this.stop("timeout");throw this.stopped;}
  }
  stop(reason:ConfirmationStop){
    if(this.completed||this.stopped)return;
    clearTimeout(this.timer);
    this.stopped=new StoreConfirmationStopped(reason);
    console.debug("[pos store confirmation]",this.stage,reason);
    this.controller.abort(this.stopped);
    this.onStop(reason);
  }
  wait<T>(task:Promise<T>):Promise<T>{
    // Attach both handlers immediately (late rejection cannot be unhandled).
    return new Promise<T>((resolve,reject)=>{
      const abort=()=>reject(this.signal.reason);
      const finish=()=>this.signal.removeEventListener("abort",abort);
      task.then(value=>{finish();try{this.assert();resolve(value);}catch(e){reject(e);}},error=>{finish();reject(this.stopped??error);});
      if(this.signal.aborted)abort();else this.signal.addEventListener("abort",abort,{once:true});
    });
  }
  finish(){this.completed=true;clearTimeout(this.timer);}
}
