import { Check, X, CircleHelp } from "lucide-react";
import { useId, useRef, type PointerEvent } from "react";
import { Button } from "./button";

// Matches shared-store authorization in app/page.tsx, components/reports.tsx,
// components/sharing.tsx and voice-clone/server/pos/service.ts.
// This is explanatory UI only; the existing API remains authoritative.
const permissions = [
  { label: "スキャン・会計", staff: true, cashier: true },
  { label: "商品登録・編集・削除", staff: true, cashier: false },
  { label: "バーコード印刷", staff: true, cashier: false },
  { label: "売上確認・出力", staff: true, cashier: false },
  { label: "返品・返金・会計取消", staff: false, cashier: false },
  { label: "レジ締め", staff: false, cashier: false },
  { label: "決済QR設定", staff: false, cashier: false },
  { label: "店舗・スタッフ管理", staff: false, cashier: false },
] as const;

function PermissionMark({ allowed }: { allowed: boolean }) {
  return (
    <span className={allowed ? "role-guide-allowed" : "role-guide-denied"}>
      {allowed ? <Check aria-hidden="true" size={19} strokeWidth={2.5} /> :
        <X aria-hidden="true" size={19} strokeWidth={2.5} />}
      <span className="sr-only">{allowed ? "可能" : "不可"}</span>
    </span>
  );
}

export function RoleGuide({text=false}: {text?:boolean} = {}) {
  const id = useId();
  const dialog = useRef<HTMLDialogElement>(null);
  const gesture = useRef<{ id: number; x: number; y: number; time: number } | null>(null);
  function close() {
    gesture.current = null;
    dialog.current?.close();
  }
  function onPointerDown(event: PointerEvent<HTMLDialogElement>) {
    gesture.current = null;
    if (event.pointerType !== "touch" || !event.isPrimary || window.getSelection()?.toString()) return;
    const target = document.elementFromPoint(event.clientX, event.clientY);
    const modal = event.currentTarget;
    if (!target || !modal.contains(target) || target.closest("button,a,input,select,textarea,label")) return;
    const rect = modal.getBoundingClientRect();
    const x = event.clientX - rect.left;
    if (x < 0 || x > Math.min(38, rect.width * .15)) return;
    gesture.current = { id: event.pointerId, x: event.clientX, y: event.clientY, time: event.timeStamp };
    try { modal.setPointerCapture(event.pointerId); } catch { /* bubbling still works */ }
  }
  function onPointerMove(event: PointerEvent<HTMLDialogElement>) {
    const start = gesture.current;
    if (!start || start.id !== event.pointerId) return;
    const dx = event.clientX - start.x;
    const dy = Math.abs(event.clientY - start.y);
    if (Math.max(Math.abs(dx), dy) < 8) return;
    if (dx <= 0 || dy > dx * .55) {
      gesture.current = null;
      if (event.currentTarget.hasPointerCapture(event.pointerId)) event.currentTarget.releasePointerCapture(event.pointerId);
    }
  }
  function onPointerUp(event: PointerEvent<HTMLDialogElement>) {
    const start = gesture.current;
    gesture.current = null;
    if (!start || start.id !== event.pointerId || window.getSelection()?.toString()) return;
    const dx = event.clientX - start.x;
    const dy = Math.abs(event.clientY - start.y);
    if (dy <= dx * .45 &&
      (dx >= Math.min(112, event.currentTarget.clientWidth * .3) || (dx >= 48 && dx >= (event.timeStamp - start.time) * .45))) close();
  }
  return (
    <>
      <button type="button" className={text?"invite-role-guide-link":"role-guide-trigger"} aria-label={text?"権限の詳細を見る":"権限について"} aria-haspopup="dialog"
        onClick={() => {
          const modal = dialog.current;
          if (!modal || modal.open) return;
          modal.showModal();
          modal.querySelector<HTMLElement>(".role-guide-content")?.focus({ preventScroll: true });
          modal.querySelector<HTMLElement>(".role-guide-body")?.scrollTo(0, 0);
        }}>
        {text?<><span>権限の詳細を見る</span><CircleHelp size={18} aria-hidden="true"/></>:<CircleHelp size={21} aria-hidden="true" />}
      </button>
      <dialog className="role-guide-dialog" ref={dialog} aria-labelledby={id + "-title"} aria-describedby={id + "-description"}
        onPointerDownCapture={onPointerDown} onPointerMoveCapture={onPointerMove} onPointerUpCapture={onPointerUp}
        onPointerCancel={() => { gesture.current = null; }} onLostPointerCapture={() => { gesture.current = null; }}
        onClose={() => { gesture.current = null; }}>
        <div className="role-guide-content" tabIndex={-1} ref={node => { node?.setAttribute("autofocus", ""); }}>
          <div className="role-guide-heading">
            <h2 id={id + "-title"}>権限について</h2>
            <Button type="button" size="icon" variant="ghost" aria-label="権限の説明を閉じる" onClick={close}><X aria-hidden="true" /></Button>
          </div>
          <div className="role-guide-body">
            <p id={id + "-description"}>招待・編集する相手の権限を選んでください。</p>
            <table aria-label="スタッフとレジのみの権限比較">
              <colgroup><col className="role-guide-operation-col" /><col /><col /></colgroup>
              <thead><tr><th scope="col">操作</th><th scope="col">スタッフ</th><th scope="col">レジのみ</th></tr></thead>
              <tbody>
                {permissions.map(({ label, staff, cashier }) => (
                  <tr key={label}><th scope="row">{label}</th><td><PermissionMark allowed={staff} /></td><td><PermissionMark allowed={cashier} /></td></tr>
                ))}
              </tbody>
            </table>
            <p className="role-guide-note">※管理者は表のすべての操作が可能です。共有店舗の管理・編集には通信が必要です。</p>
            <p className="role-guide-note"><b>権限なし：</b>割り当てない店舗には招待しません。参加済みスタッフは「この店舗から外す」で解除します。</p>
          </div>
          <div className="role-guide-footer"><Button type="button" onClick={close}>閉じる</Button></div>
        </div>
      </dialog>
    </>
  );
}
