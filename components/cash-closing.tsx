import {useUnsavedGuard} from "./unsaved-guard";
import { RequiredMark, RequiredLegend } from "./required-field";
import { useState, useRef, useLayoutEffect } from "react";
import { useLiveQuery } from "dexie-react-hooks";
import { db } from "../lib/db";
import {
  type CashAction,
  type CashSummary,
} from "../lib/cash-model";
import { readCashPage, changeCash } from "../lib/cash";
import { remoteId, useShared } from "../lib/shared";
import { fail, notify, yen } from "../lib/store";
import { withLoading } from "../lib/loading";
import { confirmAction } from "./confirmation-dialog";
import { BackHeading } from "./back-heading";
import { Button } from "./button";
import { scrollToPageTop } from "../lib/scroll";
import { IndexedPager } from "./indexed-pager";
import { captureReportScope } from "../lib/report-read";
import "./cash-close-confirmation.css";

const date = (time: number) => new Date(time).toLocaleString("ja-JP");
const money = (text: string) => (text.trim() === "" ? NaN : Number(text));
function Balance({
  opening,
  summary,
}: {
  opening: number;
  summary: CashSummary;
}) {
  return (
    <>
      {[
        ["釣銭準備金", opening],
        ["現金売上", summary.sales],
        ["現金返品・会計取消", -summary.returns],
        ["返品取消", summary.returnCancellations],
        ["入金", summary.deposits],
        ["出金", -summary.withdrawals],
        ["計算上の現金", summary.expected],
      ].map(([label, amount]) => (
        <div className="line" key={label}>
          <span>{label}</span>
          <b>{yen(Number(amount))}</b>
        </div>
      ))}
    </>
  );
}

export function prepareCashClosing(){return readCashPage(0);}
export type PreparedCashClosing=Awaited<ReturnType<typeof prepareCashClosing>>;
export function CashClosing({ onBack,prepared,onOpened }: { onBack: () => void;prepared?:PreparedCashClosing;onOpened?:()=>void }) {
  const { active: shop, account, offline } = useShared();
  const pending = useLiveQuery(() => db.pendingSales.count()) ?? 0;
  const unavailable = !!remoteId && (offline || pending > 0);
  const [page,setPage]=useState(0);
  const data = useLiveQuery(()=>readCashPage(page),[page])??prepared;
  const [opening, setOpening] = useState("");
  const [actual, setActual] = useState("");
  const [operator, setOperator] = useState("");
  const [amount, setAmount] = useState("");
  const [note, setNote] = useState("");
  const [direction, setDirection] = useState<"deposit" | "withdrawal">(
    "deposit",
  );
  const [busy, setBusy] = useState(false);
  const running=useRef(false),confirmingClose=useRef(false),mounted=useRef(false);
  useLayoutEffect(()=>{mounted.current=true;return()=>{mounted.current=false;};},[]);
  const scrollAfter=useRef<{kind:"open"|"close";id:string}|undefined>(undefined);
  useLayoutEffect(()=>{
    const next=scrollAfter.current;if(!next||busy||!data)return;
    if(next.kind==="open"?data.active?.id===next.id:!data.active||data.active.id!==next.id){
      scrollAfter.current=undefined;scrollToPageTop();
    }
  },[data,busy]);
  const savedOperator=useRef("");
  const savedDirection=useRef<"deposit"|"withdrawal">("deposit");
  const sessionOpen=Boolean(data?.sessions.some(entry=>!entry.close));
  useUnsavedGuard(()=>{
    const changed=(!remoteId&&operator!==savedOperator.current)||(sessionOpen?(actual!==""||amount!==""||note!==""||direction!==savedDirection.current):opening!=="");
    return changed?JSON.stringify([operator,opening,actual,amount,note,direction]):undefined;
  });
  const retry = useRef<{ key: string; id: string } | null>(null);
  function operationId(key: string) {
    if (retry.current?.key !== key)
      retry.current = { key, id: crypto.randomUUID() };
    return retry.current.id;
  }
  if (!data || (remoteId && (shop?.role !== "owner" || !account?.cashClosing)))
    return null;
  const session = data.active;
  const summary = data.summary;
  const name = remoteId ? "管理者" : operator.trim();
  async function run(action: CashAction, message: string) {
    if (running.current || busy || !name || unavailable) return;
    running.current=true;setBusy(true);
    try {
      await withLoading("レジ締めを保存中…", () => changeCash(action, name));
      retry.current = null;
      savedOperator.current=operator;
      if (action.kind === "open") {scrollAfter.current={kind:"open",id:action.id};setOpening("");}
      if (action.kind === "movement") {
        setAmount("");
        setNote("");
        savedDirection.current=direction;
      }
      if (action.kind === "close") {scrollAfter.current={kind:"close",id:action.sessionId};setActual("");}
      notify(message);
      if(action.kind==="open")onOpened?.();
    } catch (error) {
      fail(error);
    } finally {
      running.current=false;setBusy(false);
    }
  }
  return (
    <section>
      <BackHeading title="レジ締め" onBack={onBack} />
      <p>
        任意の機能です。営業開始から締めまでの現金を照合します。期間外の取引は集計されません。締め後の返品・取消は次の営業開始後に行ってください。
      </p>
      {remoteId && <p>共有店舗のレジ締め前に、別端末も含めて全端末でクラウド保存待ちの会計が0件になったことを確認してください。通信切断中の別端末の会計は、この端末からは把握できません。</p>}
      {unavailable && <p role="alert">クラウド保存待ちの会計があります。保存完了後にレジ締めを行ってください。</p>}
      <RequiredLegend />
      {!remoteId && (
        <label>
          担当者名 <RequiredMark />
          <input
            required
            maxLength={100}
            value={operator}
            onChange={(e) => setOperator(e.target.value)}
          />
        </label>
      )}
      {!session ? (
        <form
          className="stack"
          onSubmit={(e) => {
            e.preventDefault();
            const value = money(opening);
            void run(
              {
                kind: "open",
                id: operationId("open:" + value + ":" + name),
                opening: value,
              },
              "営業を開始しました",
            );
          }}
        >
          <label>
            お釣り用の現金（円） <RequiredMark />
            <input
              required
              type="number"
              inputMode="numeric"
              min="0"
              step="1"
              value={opening}
              onChange={(e) => setOpening(e.target.value)}
            />
          </label>
          <Button disabled={busy || !name || unavailable}>営業開始</Button>
        </form>
      ) : (
        <div className="stack">
          <p>
            営業開始 {date(session.openedAt)} ・ {session.openedBy}
          </p>
          <Balance opening={session.opening} summary={summary!} />
          {data.movements
            .filter((move) => move.sessionId === session.id)
            .map((move) => (
              <p key={move.id}>
                {date(move.at)} {move.by}{" "}
                {move.kind === "deposit" ? "入金" : "出金"} {yen(move.amount)}{" "}
                {move.note}
              </p>
            ))}
          <form
            className="stack"
            onSubmit={(e) => {
              e.preventDefault();
              const value = money(amount);
              void run(
                {
                  kind: "movement",
                  sessionId: session.id,
                  id: operationId(
                    JSON.stringify([session.id, direction, value, note, name]),
                  ),
                  direction,
                  amount: value,
                  note,
                },
                "入出金を登録しました",
              );
            }}
          >
            <h3>入出金</h3>
            <label>
              区分
              <select
                value={direction}
                onChange={(e) =>
                  setDirection(
                    e.target.value === "deposit" ? "deposit" : "withdrawal",
                  )
                }
              >
                <option value="deposit">入金</option>
                <option value="withdrawal">出金</option>
              </select>
            </label>
            <label>
              金額（円） <RequiredMark />
              <input
                required
                type="number"
                inputMode="numeric"
                min="1"
                step="1"
                value={amount}
                onChange={(e) => setAmount(e.target.value)}
              />
            </label>
            <label>
              メモ
              <input
                maxLength={100}
                value={note}
                onChange={(e) => setNote(e.target.value)}
              />
            </label>
            <Button variant="outline" disabled={busy || !name || unavailable}>
              入出金を登録
            </Button>
          </form>
          <form
            className="stack"
            onSubmit={async (e) => {
              e.preventDefault();
              if (!summary||confirmingClose.current||running.current||busy||!name||unavailable) return;
              const cash=money(actual);
              if(!Number.isSafeInteger(cash)||cash<0)return;
              const scope=captureReportScope(),expected=summary;
              confirmingClose.current=true;
              try{
                if(!await confirmAction(
                  (remoteId ? "全端末でクラウド保存待ちの会計が0件であることを確認しましたか？\n" : "") +
                  "実際に数えた現金と計算上の現金を確認してください。締めた履歴は後から変更できません。",
                  {confirmLabel:"レジ締めを確定する",cancelLabel:"戻って修正",rows:[
                    {label:"計算上の現金",amount:yen(expected.expected)},
                    {label:"実際の現金",amount:yen(cash)},
                    {label:"差額（現金過不足）",amount:yen(cash-expected.expected),state:cash===expected.expected?"success":"warning"},
                  ]}
                ))return;
                if(!mounted.current)return;
                scope.guard();
                // Re-check this device after review. The original expected
                // summary and session also participate in the existing
                // atomic/backend close validation; never recalculate silently.
                if(remoteId&&await db.pendingSales.count()){
                  notify("クラウド保存待ちの会計があります。保存完了後にレジ締めを行ってください。");return;
                }
                if(!mounted.current)return;
                scope.guard();
                await run({kind:"close",sessionId:session.id,actual:cash,expected},"レジ締めが完了しました");
              }catch(error){fail(error);}
              finally{confirmingClose.current=false;}
            }}
          >
            <label>
              実際の現金残高（円） <RequiredMark />
              <input
                required
                type="number"
                inputMode="numeric"
                min="0"
                step="1"
                value={actual}
                onChange={(e) => setActual(e.target.value)}
              />
            </label>
            {actual !== "" && (
              <div className="line">
                <b>現金過不足</b>
                <b>{yen(money(actual) - summary!.expected)}</b>
              </div>
            )}
            <Button disabled={busy || !name || unavailable}>レジ締めを確定する</Button>
          </form>
        </div>
      )}
      <h3>レジ締め履歴</h3>
      <IndexedPager label="締め履歴" count={data.count} page={data.page} pending={data.requested!==page} go={setPage}>
          {data.sessions.filter(session=>session.close).map((session) => (
            <details key={session.id}>
              <summary>
                {date(session.close!.at)}　過不足{" "}
                {yen(session.close!.difference)}
              </summary>
              <p>
                集計期間 {date(session.openedAt)} ～ {date(session.close!.at)}
              </p>
              <p>
                開始担当 {session.openedBy} ・ 締め担当 {session.close!.by}
              </p>
              <Balance
                opening={session.opening}
                summary={session.close!.summary}
              />
              <div className="line">
                <span>実際に数えた現金</span>
                <b>{yen(session.close!.actual)}</b>
              </div>
              <div className="line">
                <span>過不足</span>
                <b>{yen(session.close!.difference)}</b>
              </div>
              {data.movements
                .filter((move) => move.sessionId === session.id)
                .map((move) => (
                  <p key={move.id}>
                    {date(move.at)} {move.by}{" "}
                    {move.kind === "deposit" ? "入金" : "出金"}{" "}
                    {yen(move.amount)} {move.note}
                  </p>
                ))}
            </details>
          ))}
      </IndexedPager>
    </section>
  );
}
