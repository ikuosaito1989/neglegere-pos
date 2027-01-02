import {dismissCenteredDialog} from "../lib/dialog-dismiss";
import {RequiredMark,RequiredLegend,ActionReason} from "./required-field";
import {useCallback,useEffect,useLayoutEffect,useRef,useState,useId} from "react";
import {flushSync} from "react-dom";
import {ChevronRight,ExternalLink,FileSpreadsheet,X} from "lucide-react";
import {Button} from "./button";
import {readAccountingJournal} from "../lib/accounting-read";
import {captureReportScope} from "../lib/report-read";
import {accountingCsv} from "../lib/accounting-csv";
import {journalDefaults,journalEntries,journalSummary,defaultSettlement,returnTax,methodKey,type JournalEvent,type JournalFormat,type JournalSettings,type JournalAccount,type JournalPeriod} from "../lib/accounting-journal";
import {returnDay} from "../lib/refunds";
import {stamp} from "../lib/db";
import {LoadingOverlay} from "./loading-overlay";
import {startLoading,withLoading,useVisibleLoading} from "../lib/loading";
import {download,notify,yen} from "../lib/store";
import {publicErrorMessage,reportPublicError} from "../lib/public-error";
import {confirmAction} from "./confirmation-dialog";
import {GenericCsvEditor} from "./generic-csv-editor";
import {genericDefaults,genericFormatError,type GenericCsvFormat} from "../lib/generic-accounting-csv";
import {accountingPresetKey,readAccountingPreset,writeAccountingPreset} from "../lib/generic-accounting-preset";
import {useShared} from "../lib/shared";
import "./generic-accounting.css";

const names={mf:"マネーフォワード クラウド会計・確定申告",freee:"freee会計",yayoi:"弥生会計・弥生会計 Next",generic:"汎用CSV"};
const formatCards=[["mf","マネーフォワード","クラウド会計・確定申告向け"],["freee","freee会計","freee会計向け"],["yayoi","弥生会計","弥生会計・弥生会計 Next 向け"],["generic","汎用CSV","その他の会計ソフト・Excel向け"]] as const;
const guides={mf:"https://biz.moneyforward.com/support/account/guide/import-books/ib01.html",freee:"https://support.freee.co.jp/hc/ja/articles/204847430",yayoi:"https://support.yayoi-kk.co.jp/faq_Subcontents.html?page_id=18545"};
const taxGuides:Record<JournalFormat,readonly {label:string;url:string}[]>={
  mf:[{label:"マネーフォワードの税区分一覧",url:"https://biz.moneyforward.com/support/account/faq/service/s15.html"}],
  freee:[{label:"freeeの税区分一覧・選び方",url:"https://support.freee.co.jp/hc/ja/articles/202848290"}],
  yayoi:[
    {label:"弥生会計の税区分一覧",url:"https://support.yayoi-kk.co.jp/faq_Subcontents.html?grade_id=Std&page_id=18111"},
    {label:"弥生会計 Nextの税区分",url:"https://support.yayoi-kk.co.jp/subcontents.html?page_id=29612"}
  ],
  generic:[]
};
function TaxCategoryGuide({format}:{format:JournalFormat}){
  return <div className="accounting-tax-guide">
    <p>税区分は、会計ソフトで消費税の扱いを指定する名前です。{format==="generic"?"取り込み先の形式に合わせて入力します。":"8%・10%の初期値は一般的な課税売上・返品向けです。"}</p>
    <small>簡易課税・免税などは実際の設定に合わせて変更してください。</small>
    {taxGuides[format].map(guide=><a key={guide.url} href={guide.url} target="_blank" rel="noopener noreferrer" className="accounting-tax-guide-link">{guide.label}を見る <ExternalLink size={16} aria-hidden="true"/></a>)}
  </div>;
}

type History=JournalPeriod&{format:JournalFormat;at:number;count:number;net:number};
const historyId="accounting-export-history";
const dateValid=(s:string)=>/^\d{4}-\d{2}-\d{2}$/.test(s)&&Number.isFinite(Date.parse(s+"T00:00:00+09:00"))&&returnDay(Date.parse(s+"T00:00:00+09:00"))===s;
function asHistory(value?:string):History[]{
  try{const json=JSON.parse(value??"[]");return Array.isArray(json)?json.filter((r:History)=>r&&dateValid(r.start)&&dateValid(r.end)&&r.start<=r.end&&Object.hasOwn(names,r.format)&&Number.isSafeInteger(r.at)&&Number.isSafeInteger(r.count)&&Number.isSafeInteger(r.net)).slice(0,100):[];}catch{return [];}
}
export function AccountingExport({today}:{today:string}){
  const id=useId();
  const dialog=useRef<HTMLDialogElement>(null),scope=useRef<ReturnType<typeof captureReportScope>|undefined>(undefined),lock=useRef(false);
  const visible=useVisibleLoading();
  const [opened,setOpened]=useState(false),[busy,setBusy]=useState(false),[error,setError]=useState("");
  const [settings,setSettings]=useState<JournalSettings>(()=>journalDefaults("mf"));
  const [generic,setGeneric]=useState<GenericCsvFormat>(genericDefaults),[remembered,setRemembered]=useState(false),[editingGeneric,setEditingGeneric]=useState(false),[accountOpen,setAccountOpen]=useState(false);
  const presetKey=useRef<string|undefined>(undefined);
  const scrollTop=useCallback(()=>{if(dialog.current)dialog.current.scrollTop=0;},[]);

  const [periodMode,setPeriodMode]=useState("月次"),[date,setDate]=useState(today),[month,setMonth]=useState(today.slice(0,7)),[year,setYear]=useState(today.slice(0,4)),[start,setStart]=useState(today),[end,setEnd]=useState(today);
  const [events,setEvents]=useState<JournalEvent[]|undefined>(undefined),[history,setHistory]=useState<History[]>([]),[checked,setChecked]=useState(false);
  useEffect(()=>{
    if(!opened)return;
    const check=()=>{if(scope.current&&!scope.current.current()){setEvents(undefined);setChecked(false);setError("店舗または権限が変更されました。もう一度開いてください");dialog.current?.close();}};
    const timer=setInterval(check,250);window.addEventListener("storage",check);window.addEventListener("offline",check);const unsub=useShared.subscribe(check);
    return()=>{clearInterval(timer);window.removeEventListener("storage",check);window.removeEventListener("offline",check);unsub();};
  },[opened]);
  const period:JournalPeriod=periodMode==="日次"?{start:date,end:date}:periodMode==="月次"?{start:month+"-01",end:dateValid(month+"-01")?new Date(Date.UTC(Number(month.slice(0,4)),Number(month.slice(5,7)),0)).toISOString().slice(0,10):""}:periodMode==="年間"?{start:year+"-01-01",end:year+"-12-31"}:{start,end};
  const valid=dateValid(period.start)&&dateValid(period.end)&&period.start<=period.end;
  function invalidate(){setEvents(undefined);setChecked(false);setError("");setEditingGeneric(false);setAccountOpen(false);}
  function change(next:JournalSettings){setSettings(next);setChecked(false);setError("");}
  function close(){if(!lock.current)dismissCenteredDialog(dialog.current);}
  async function open(){
    if(lock.current||opened)return;
    lock.current=true;
    const stop=startLoading("仕訳の設定を確認中…");
    try{
      const s=captureReportScope();s.guard();scope.current=s;
      const [raw,key]=await Promise.all([s.database.settings.get(historyId),accountingPresetKey(s)]);
      const stored=readAccountingPreset(key,s);s.guard();presetKey.current=key;
      flushSync(()=>{setEvents(undefined);setChecked(false);setError("");setEditingGeneric(false);setAccountOpen(false);setHistory(asHistory(raw?.name));setGeneric(stored??genericDefaults());setRemembered(!!stored);setOpened(true);});
      dialog.current?.showModal();scrollTop();
    }catch(e){reportPublicError(e);notify("店舗または権限を確認してください");}
    finally{lock.current=false;stop();}

  }
  function failed(e:unknown){
    reportPublicError(e);
    const messages=new Set(["金額を確認してください","保存された税率を確認してください","売上明細と会計金額が一致しません。履歴を確認してください","返品と会計取消が重複しています","返品明細と元の会計を確認してください","返品明細の金額を確認してください","会計・返品番号が重複しています","未同期の会計を同期してから帳票を作成してください","店舗データの同期を確認してください","集計期間を確認してください","勘定科目・補助科目・税区分の入力を確認してください","仕訳件数が上限を超えています。期間を分けてください","Shift-JISで保存できない文字があります。科目名を確認してください","弥生の科目名または税区分が長すぎます。出力設定を確認してください","弥生の金額上限を超えています。会計単位で出力してください","仕訳の貸借金額が一致しません","CSVの列数が合いません","Shift-JISで保存できない文字があります。列名・科目名を確認するかUTF-8を選んでください。","CSVに数式として解釈される値があります。"]);
    const message=e instanceof Error&&messages.has(e.message)?e.message:publicErrorMessage(e);
    setError(message);
  }
  async function preview(){
    if(!valid||lock.current||!scope.current)return;lock.current=true;setBusy(true);invalidate();
    try{const s=scope.current;await withLoading("仕訳を集計中…",async()=>{const rows=await readAccountingJournal(period,s);s.guard();flushSync(()=>setEvents(rows));scrollTop();},"dialog");}
    catch(e){failed(e);}finally{lock.current=false;setBusy(false);}
  }
  const summary=events&&journalSummary(events);
  const distinctMethods=[...new Map((events??[]).map(e=>[methodKey(e),e])).values()];
  const usedRates=[...new Set((events??[]).flatMap(e=>e.parts.map(p=>p.rate)))].sort((a,b)=>a-b);
  let entries:ReturnType<typeof journalEntries>|undefined;
  if(events)try{entries=journalEntries(events,settings);}catch{/* invalid mapping: fields stay editable */}
  const overlap=history.filter(h=>h.start<=period.end&&h.end>=period.start);
  const genericSelected=settings.format==="generic";
  const reviewing=!!summary&&!!events;
  const saveReason=busy?undefined:!entries?"勘定科目・税区分の入力を確認してください。":!entries.length?"出力できる仕訳がありません。":genericSelected&&genericFormatError(generic)?genericFormatError(generic):!checked?"科目・税区分・期間の確認をオンにしてください。":undefined;
  useLayoutEffect(()=>{if(opened)scrollTop();},[opened,reviewing,editingGeneric,scrollTop]);
  function applyGeneric(next:GenericCsvFormat,remember:boolean){
    const s=scope.current,key=presetKey.current;
    if(!s||!key||!s.current())throw Error("店舗または権限を確認してください");
    const problem=genericFormatError(next);if(problem)throw Error(problem);
    if(remember||remembered)writeAccountingPreset(key,s,remember?next:undefined);
    s.guard();setGeneric(next);setRemembered(remember);setChecked(false);setError("");setEditingGeneric(false);
  }

  async function save(){
    if(!events||!entries?.length||!checked||!scope.current||lock.current||settings.format==="generic"&&genericFormatError(generic))return;
    lock.current=true;setBusy(true);setError("");
    try{
      const s=scope.current;s.guard();
      if(overlap.length&&!await confirmAction("この期間には以前出力した仕訳が含まれています。会計ソフトに同じ仕訳を再度取り込むと二重計上になります。再出力しますか？"))return;
      await withLoading("仕訳CSVを作成中…",async()=>{
        const latest=await readAccountingJournal(period,s,false);s.guard();
        if(JSON.stringify(latest)!==JSON.stringify(events)){setEvents(latest);setChecked(false);setError("売上データが更新されました。確認し直してください");return;}
        const file=accountingCsv(journalEntries(latest,settings),settings,generic);s.guard();
        const record:History={...period,format:settings.format,at:Date.now(),count:latest.length,net:journalSummary(latest).net};
        // Record generated/exported attempts locally, never "imported".
        const next=await s.database.transaction("rw",s.database.settings,s.database.pendingSales,async()=>{
          s.guard();if(await s.database.pendingSales.count())throw Error("未同期の会計を同期してから帳票を作成してください");
          const existing=asHistory((await s.database.settings.get(historyId))?.name);
          const rows=[record,...existing].slice(0,100);await s.database.settings.put({...stamp(historyId),name:JSON.stringify(rows)});s.guard();return rows;
        });
        s.guard();download(file,"ぽす_仕訳_"+settings.format+"_"+period.start+"_"+period.end+".csv");setHistory(next);notify("仕訳CSVを出力しました");
      },"dialog");
    }catch(e){failed(e);}finally{lock.current=false;setBusy(false);}
  }
  const accountFields=(label:string,v:JournalAccount,update:(a:JournalAccount)=>void,needed:boolean)=><div className="stack accounting-account"><b>{label}</b><label>勘定科目 {needed&&<RequiredMark/>}<input aria-required={needed||undefined} aria-label={label+"の勘定科目"} value={v.account} onChange={e=>update({...v,account:e.target.value})}/></label><label>補助科目（任意）<input aria-label={label+"の補助科目"} value={v.sub} onChange={e=>update({...v,sub:e.target.value})}/></label></div>;
  return <>
    <Button variant="outline" className="w-full" onClick={()=>void open()}><FileSpreadsheet size={20} aria-hidden="true"/>会計ソフト向け仕訳CSV</Button>
    <dialog ref={dialog} className="receipt-preview receipt-editor accounting-export" aria-label="会計ソフト向け仕訳CSV" onCancel={e=>{e.preventDefault();if(editingGeneric)setEditingGeneric(false);else close();}} onClose={()=>{setOpened(false);scope.current=undefined;presetKey.current=undefined;setEvents(undefined);setEditingGeneric(false);setGeneric(genericDefaults());setRemembered(false);}}>
      {opened&&(editingGeneric?<GenericCsvEditor initial={generic} remembered={remembered} entries={entries} onApply={applyGeneric} onBack={()=>setEditingGeneric(false)} scrollTop={scrollTop}/>:<div className="stack"><div className="between"><h2>{reviewing?"仕訳CSVの出力内容":"会計ソフト向け仕訳CSV"}</h2><Button size="icon" variant="ghost" aria-label="閉じる" disabled={busy} onClick={close}><X/></Button></div>
        {!reviewing&&<p>確定した商品売上・返品・取消を仕訳として書き出します。入出金や手数料、口座への振込は含みません。</p>}
        <div inert={busy} className="stack">
        {!reviewing?<><h3>出力形式を選択</h3><small>お使いの会計ソフトに合わせて選べます。</small>
        <fieldset className="generic-format-cards" aria-label="出力形式">
          {formatCards.map(([id,title,description])=><label className="generic-format-card" data-selected={settings.format===id||undefined} key={id}>
            <input type="radio" name="accounting-format" value={id} checked={settings.format===id} onChange={()=>change(journalDefaults(id,settings.mode))}/>
            <span><strong>{title}</strong><small>{description}</small></span>
          </label>)}
        </fieldset>
        <small>他社サービスへの自動連携ではありません。</small>
        <RequiredLegend/><label>集計期間<select value={periodMode} onChange={e=>{setPeriodMode(e.target.value);invalidate();}}>{["日次","月次","年間","任意期間"].map(x=><option key={x}>{x}</option>)}</select></label>
        {periodMode==="日次"?<label>対象日 <RequiredMark/><input aria-required="true" type="date" value={date} onChange={e=>{setDate(e.target.value);invalidate();}}/></label>:periodMode==="月次"?<label>対象月 <RequiredMark/><input aria-required="true" type="month" value={month} onChange={e=>{setMonth(e.target.value);invalidate();}}/></label>:periodMode==="年間"?<label>対象年 <RequiredMark/><input aria-required="true" type="number" min="1900" max="9999" value={year} onChange={e=>{setYear(e.target.value);invalidate();}}/></label>:<div className="sales-export-dates"><label>開始日 <RequiredMark/><input aria-required="true" type="date" value={start} onChange={e=>{setStart(e.target.value);invalidate();}}/></label><label>終了日 <RequiredMark/><input aria-required="true" type="date" value={end} onChange={e=>{setEnd(e.target.value);invalidate();}}/></label></div>}
        <small>日本時間で集計。返品は返品日、取消は操作日。共有店舗は同期済みの記録が対象です。別の端末に未同期会計がないことも確認してください。</small>
        <ActionReason id={id+"-journal-period-reason"} reason={!valid&&!busy&&"集計期間を正しく入力してください。"}/><Button aria-describedby={!valid&&!busy?id+"-journal-period-reason":undefined} disabled={!valid||busy} onClick={()=>void preview()}>集計・出力内容を確認</Button>
        </>:<>
          {genericSelected?<div className="between"><strong>汎用CSV</strong><Button variant="ghost" onClick={invalidate}>形式・期間を変更</Button></div>:<>
            <label>出力形式<select value={settings.format} onChange={e=>change(journalDefaults(e.target.value as JournalFormat,settings.mode))}>{Object.entries(names).map(([id,name])=><option key={id} value={id}>{name}</option>)}</select></label>
            <Button variant="ghost" onClick={invalidate}>集計期間を変更</Button>
          </>}
        {summary&&events&&<>
          <div className="accounting-summary"><b>対象 {summary.count.toLocaleString("ja-JP")} 件</b><div className="between"><span>売上・返品取消</span><b>{yen(summary.sold)}</b></div><div className="between"><span>返品・取消</span><b>{yen(summary.returned)}</b></div><div className="between"><strong>差引合計</strong><strong>{yen(summary.net)}</strong></div><small>0円の取引 {summary.zero} 件は仕訳行を出力しません。内税額（元の保存税率で算出）{yen(summary.tax)}。</small></div>
          {genericSelected&&<><small>{period.start}〜{period.end}</small>
            <h3>出力項目</h3>
            <div className="accounting-account generic-output-list"><b>日付・伝票番号</b><div className="line"><span>借方・貸方</span><small>科目・金額</small></div><small>補助科目・税区分・税率・税額・摘要・取引IDは列設定で変更できます。</small><small>{generic.columns.length}列・{generic.header?"列名あり":"列名なし"}・{generic.encoding==="sjis"?"Shift-JIS":generic.encoding==="utf8-bom"?"UTF-8（BOM付き）":"UTF-8（BOMなし）"}</small></div>
            <h3>会計設定</h3>
            <Button variant="outline" className="generic-settings-row" onClick={()=>setAccountOpen(!accountOpen)} aria-expanded={accountOpen||!entries}><span><b>勘定科目・税区分</b><small>{entries?"通常は初期値のまま、必要に応じて変更":"必要な項目を入力してください"}</small></span><ChevronRight size={18}/></Button>
            <Button variant="outline" className="generic-settings-row" onClick={()=>{setChecked(false);setEditingGeneric(true);}}><span><b>CSV形式のカスタマイズ（任意）</b><small>{generic.name||"列名・並び順・文字コード"}</small></span><ChevronRight size={18}/></Button>
          </>}
          {(!genericSelected||accountOpen||!entries)&&<><h3>会計ソフトの設定に合わせる</h3><RequiredLegend/>
          <label>仕訳のまとめ方<select value={settings.granularity} onChange={e=>change({...settings,granularity:e.target.value as JournalSettings["granularity"]})}><option value="transaction">会計ごと</option><option value="daily">日別・決済方法・税率ごと</option></select></label>
          <label>経理方式<select value={settings.mode} onChange={e=>change({...settings,mode:e.target.value as JournalSettings["mode"],tax:journalDefaults(settings.format,e.target.value as JournalSettings["mode"]).tax})}><option value="gross">税込経理</option><option value="net-included">税抜経理（内税入力）</option></select></label>
          <small>販売価格の税込額を出力します。税抜別記方式の仕訳には対応していません。{settings.format==="freee"&&"freeeでの取込設定は「全ての金額が内税（税込）」を選びます。"}</small>
          <label><input type="checkbox" checked={settings.taxExempt} onChange={e=>change({...settings,taxExempt:e.target.checked,tax:e.target.checked?{0:{sale:"",refund:""},1:{sale:"",refund:""},8:{sale:"",refund:""},10:{sale:"",refund:""}}:journalDefaults(settings.format,settings.mode).tax})}/>免税事業者として税額を0円にする（各税区分は会計ソフト設定に合わせる）</label>
          {accountFields("売上",settings.revenue,v=>change({...settings,revenue:v}),events.some(e=>!returnTax(e.kind)&&e.parts.length>0))}
          {events.some(e=>returnTax(e.kind))&&accountFields("返品・取消",settings.refund,v=>change({...settings,refund:v}),events.some(e=>returnTax(e.kind)&&e.parts.length>0))}
          {distinctMethods.map(e=>{const key=methodKey(e);return <div key={key}>{accountFields(e.method,settings.settlements[key]??defaultSettlement(e.cash),v=>change({...settings,settlements:{...settings.settlements,[key]:v}}),events.some(event=>methodKey(event)===key&&event.parts.length>0))}</div>;})}
          <h3>税区分</h3><TaxCategoryGuide format={settings.format}/>
          {usedRates.map(rate=><div className="accounting-account" key={rate}><b>{rate===0?"税設定なし":rate+"%"}</b>{rate===0&&<small>ぽすで税率が未設定です。非課税・対象外とは限りません。取引に合った税区分を入力してください（0をそのまま入力する必要はありません）。</small>}{events.some(e=>e.kind==="sale"&&e.parts.some(p=>p.rate===rate))&&<label>売上の税区分 <RequiredMark/><input aria-required="true" value={settings.tax[rate].sale} onChange={e=>change({...settings,tax:{...settings.tax,[rate]:{...settings.tax[rate],sale:e.target.value}}})}/></label>}{events.some(e=>returnTax(e.kind)&&e.parts.some(p=>p.rate===rate))&&<label>返品の税区分 <RequiredMark/><input aria-required="true" value={settings.tax[rate].refund} onChange={e=>change({...settings,tax:{...settings.tax,[rate]:{...settings.tax[rate],refund:e.target.value}}})}/></label>}</div>)}
          {!genericSelected&&<label>文字コード<select value={settings.encoding} onChange={e=>change({...settings,encoding:e.target.value as JournalSettings["encoding"]})}><option value="utf8">UTF-8</option><option value="sjis">Shift-JIS（Windows・弥生会計）</option></select></label>}</>}
          {entries?<div className="accounting-summary"><b>仕訳プレビュー（{entries.length.toLocaleString("ja-JP")} 件）</b>{entries.slice(0,3).map(e=><div key={e.id} className="accounting-preview-entry"><small>{e.date}</small>{e.rows.map((row,i)=><div key={i} className="between"><span>{row.debit.account} / {row.credit.account} <small>{row.rate}%</small></span><b>{yen(row.debit.gross)}</b></div>)}</div>)}</div>:<p role="alert">必要な科目名と税区分を入力するとプレビューを表示できます。</p>}
          {genericSelected&&<small>その他の会計ソフトで取り込む際は列の対応をご確認ください。無加工での取り込みは保証しません。会計ごとの摘要には保存済み会計メモ・値引き理由を含みます（摘要列を外すこともできます）。</small>}
          {settings.format==="mf"&&<small>マネーフォワードは取込時に税額を計算するため、丸め設定、日別集約により税額が異なることがあります。取込後に照合してください。</small>}
          {overlap.length>0&&<p role="alert">この期間は出力履歴と重複しています。会計ソフト側で二重登録しないよう確認してください。</p>}
          {genericSelected&&!accountOpen&&entries&&<RequiredLegend/>}<label><input type="checkbox" aria-required="true" checked={checked} onChange={e=>setChecked(e.target.checked)}/>科目・税区分・期間を確認しました <RequiredMark/></label>
          <ActionReason id={id+"-journal-save-reason"} reason={saveReason}/><Button aria-describedby={saveReason?id+"-journal-save-reason":undefined} disabled={!entries?.length||!checked||busy||genericSelected&&!!genericFormatError(generic)} onClick={()=>void save()}>仕訳CSVを保存</Button>
          {settings.format!=="generic"&&<a href={guides[settings.format]} target="_blank" rel="noreferrer">公式の取り込み方法を見る</a>}
        </>}</>}
        {error&&<p role="alert">{error}</p>}
        {!!history.length&&<details><summary>出力履歴（端末内）</summary><small>ファイルを出力した記録であり、会計ソフトへの取込済みを示すものではありません。</small>{history.slice(0,10).map((h,i)=><div className="line" key={h.at+"-"+i}><span>{h.start}〜{h.end}<br/><small>{names[h.format]}</small></span><b>{yen(h.net)}</b></div>)}</details>}
        </div>
      </div>)}
      {busy&&visible?.presentation==="dialog"&&<LoadingOverlay label={visible.label}/>}
    </dialog>
  </>;
}
