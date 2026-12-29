import {afterEach,describe,expect,it,vi} from "vitest";
import {StoreConfirmation,StoreConfirmationStopped} from "../lib/store-confirmation";
describe("shared store confirmation lease",()=>{
  afterEach(()=>{vi.useRealTimers();vi.restoreAllMocks();});
  it("expires after five seconds of no progress and stops stale results",async()=>{
    vi.useFakeTimers();const stops:string[]=[];const check=new StoreConfirmation(r=>stops.push(r));
    const pending=Promise.withResolvers<number>();const waited=check.wait(pending.promise);
    const rejected=expect(waited).rejects.toBeInstanceOf(StoreConfirmationStopped);
    check.phase("account");vi.advanceTimersByTime(4999);expect(stops).toEqual([]);
    vi.advanceTimersByTime(1);await rejected;expect(stops).toEqual(["timeout"]);
    pending.resolve(1);await Promise.resolve();expect(()=>check.touch("account")).toThrow(StoreConfirmationStopped);
    check.finish();check.stop("cancel");expect(stops).toEqual(["timeout"]);
  });
  it("large snapshots reset deadline on actual progress, not stage changes",()=>{
    vi.useFakeTimers();const stops:string[]=[];const check=new StoreConfirmation(r=>stops.push(r));
    for(let i=0;i<25;i++){vi.advanceTimersByTime(1000);check.touch("snapshot-page");}
    expect(stops).toEqual([]);
    check.phase("snapshot-verify");vi.advanceTimersByTime(2500);check.phase("snapshot-save");vi.advanceTimersByTime(2500);
    expect(stops).toEqual(["timeout"]);check.finish();
  });
  it("canceling never allows a later rejection/response to revive the lease",async()=>{
    vi.useFakeTimers();const stopped=vi.fn();const check=new StoreConfirmation(stopped);
    const p=Promise.withResolvers<string>();const result=check.wait(p.promise);
    const rejected=expect(result).rejects.toMatchObject({reason:"cancel"});
    check.stop("cancel");await rejected;p.reject(new Error("untrusted private data"));
    await Promise.resolve();expect(stopped).toHaveBeenCalledTimes(1);
  });
  it("expired wall clock after a frozen tab is detected even before delayed timer callback",()=>{
    vi.useFakeTimers();const check=new StoreConfirmation(()=>{});
    vi.setSystemTime(Date.now()+5001);
    expect(()=>check.assert()).toThrow(StoreConfirmationStopped);expect(check.signal.aborted).toBe(true);
  });
});
