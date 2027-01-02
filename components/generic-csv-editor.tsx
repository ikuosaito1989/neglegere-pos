import {useEffect,useLayoutEffect,useRef,useState} from "react";
import {ArrowDown,ArrowUp,ChevronLeft,GripVertical,Plus,RotateCcw,X} from "lucide-react";
import {Button} from "./button";
import {genericDefaults,genericFields,genericField,genericFormatError,moveGenericColumn,requiredGenericField,genericCsvRows,type GenericCsvFormat,type GenericField} from "../lib/generic-accounting-csv";
import {encodeAccountingSjis} from "../lib/accounting-csv";
import type {JournalEntry} from "../lib/accounting-journal";

const sample:JournalEntry[]=[{id:"sample-01",date:"2026-12-30",kind:"sale",rows:[{debit:{account:"現金",sub:"",gross:500,tax:0,taxCode:"対象外"},credit:{account:"売上高",sub:"",gross:500,tax:45,taxCode:"課税売上10%"},rate:10}]},{id:"sample-02",date:"2026-12-30",kind:"sale",rows:[{debit:{account:"売掛金",sub:"",gross:1200,tax:0,taxCode:"対象外"},credit:{account:"売上高",sub:"",gross:1200,tax:109,taxCode:"課税売上10%"},rate:10}]}];

export function GenericCsvEditor({initial,remembered,entries,onApply,onBack,scrollTop}:{initial:GenericCsvFormat;remembered:boolean;entries?:JournalEntry[];onApply:(format:GenericCsvFormat,remember:boolean)=>void;onBack:()=>void;scrollTop:()=>void}){
  const [draft,setDraft]=useState(initial),[remember,setRemember]=useState(remembered),[step,setStep]=useState<"columns"|"file">("columns");
  const [adding,setAdding]=useState(false),[candidate,setCandidate]=useState<GenericField|undefined>(),[dragTarget,setDragTarget]=useState<number|undefined>();
  const [error,setError]=useState("");
  const drag=useRef<{id:number;from:number;to:number}|undefined>(undefined);
  const heading=useRef<HTMLHeadingElement>(null);
  useLayoutEffect(()=>{scrollTop();heading.current?.focus({preventScroll:true});},[step,scrollTop]);
  useEffect(()=>()=>{drag.current=undefined;},[]);
  const missing=genericFields.filter(([field])=>!draft.columns.some(c=>c.field===field));
  const validation=genericFormatError(draft);
  let rows:ReturnType<typeof genericCsvRows>|undefined,encodingError="";
  if(step==="file"&&!validation)try{
    rows=genericCsvRows(entries?.length?entries.slice(0,2):sample,draft);
    if(draft.encoding==="sjis")try{encodeAccountingSjis(rows.map(row=>row.join(",")).join("\r\n"));}catch{encodingError="Shift-JISで保存できない文字があります。列名・科目名を確認するかUTF-8を選んでください。";}
  }catch{encodingError="CSVの見本を表示できません。入力内容を確認してください。";}
  function edit(next:GenericCsvFormat){setDraft(next);setError("");}
  function reorder(from:number,to:number){edit({...draft,columns:moveGenericColumn(draft.columns,from,to)});}
  function pointerTarget(x:number,y:number){
    const node=document.elementFromPoint(x,y)?.closest<HTMLElement>("[data-generic-column]");
    return node?Number(node.dataset.genericColumn):-1;
  }
  return <div className="stack generic-csv-editor">
    <div className="between generic-csv-title"><h2 ref={heading} tabIndex={-1}>CSV形式を編集</h2><Button size="icon" variant="ghost" aria-label="編集を閉じる" onClick={onBack}><X/></Button></div>
    {step==="columns"?<>
      <div className="between"><h3>出力する列</h3><Button variant="ghost" onClick={()=>{edit(genericDefaults());setRemember(remembered);setAdding(false);}}><RotateCcw size={16}/>初期値に戻す</Button></div>
      <small>列名を変更し、取っ手をドラッグするか上下ボタンで並べ替えられます。必須の列は削除できません。</small>
      <small>元の項目・CSVに出す列名（入力必須）</small>
      <ol className="generic-column-list" aria-label="出力する列">{draft.columns.map((column,index)=>{
        const [,label]=genericField(column.field),required=requiredGenericField(column.field);
        return <li className="generic-column" data-generic-column={index} data-drag-target={dragTarget===index||undefined} key={column.field}>
          <div className="generic-column-fields">
            <Button type="button" size="icon" variant="ghost" className="generic-drag" aria-label={label+"をドラッグして並べ替え"} title="ドラッグして並べ替え"
              onPointerDown={e=>{if(e.button!==0||!e.isPrimary)return;drag.current={id:e.pointerId,from:index,to:index};e.currentTarget.setPointerCapture(e.pointerId);setDragTarget(index);}}
              onPointerMove={e=>{const d=drag.current;if(!d||d.id!==e.pointerId)return;const target=pointerTarget(e.clientX,e.clientY);if(target>=0){d.to=target;setDragTarget(target);}}}
              onPointerUp={e=>{const d=drag.current;if(!d||d.id!==e.pointerId)return;drag.current=undefined;setDragTarget(undefined);reorder(d.from,d.to);}}
              onPointerCancel={()=>{drag.current=undefined;setDragTarget(undefined);}}
              onKeyDown={e=>{if(e.key==="ArrowUp"||e.key==="ArrowDown"){e.preventDefault();reorder(index,index+(e.key==="ArrowUp"?-1:1));}}}><GripVertical size={20}/></Button>
            <label><span>{label}{required&&<small className="generic-required"> 必須</small>}</span><input aria-required="true" aria-label={label+"の列名"} maxLength={60} value={column.name} onChange={e=>edit({...draft,columns:draft.columns.map(c=>c.field===column.field?{...c,name:e.target.value}:c)})}/></label>
            <Button type="button" size="icon" variant="ghost" aria-label={label+"を削除"} disabled={required} title={required?"必須列は削除できません":"列を削除"} onClick={()=>edit({...draft,columns:draft.columns.filter(c=>c.field!==column.field)})}><X size={20}/></Button>
          </div>
          <div className="generic-column-order"><Button size="icon" variant="outline" aria-label={label+"を上へ"} disabled={index===0} onClick={()=>reorder(index,index-1)}><ArrowUp size={18}/></Button><Button size="icon" variant="outline" aria-label={label+"を下へ"} disabled={index===draft.columns.length-1} onClick={()=>reorder(index,index+1)}><ArrowDown size={18}/></Button></div>
        </li>;
      })}</ol>
      <small>全{genericFields.length}列のうち{draft.columns.length}列を出力</small>
      {adding&&missing.length>0?<div className="stack"><label>追加する項目<select aria-label="追加する項目" value={candidate??missing[0][0]} onChange={e=>setCandidate(e.target.value as GenericField)}>{missing.map(([field,label])=><option key={field} value={field}>{label}</option>)}</select></label>
        <Button variant="outline" onClick={()=>{const row=missing.find(([field])=>field===candidate)??missing[0];edit({...draft,columns:[...draft.columns,{field:row[0],name:row[2]}]});setAdding(false);setCandidate(undefined);}}>追加する</Button></div>:
        <Button variant="outline" disabled={!missing.length} onClick={()=>{setCandidate(undefined);setAdding(true);}}><Plus size={18}/>出力する項目を追加</Button>}
      <small>補助科目・税区分・摘要などを追加できます。</small>
      {validation&&<p id="generic-column-reason" role="alert" className="danger">{validation}</p>}
      <Button aria-describedby={validation?"generic-column-reason":undefined} disabled={!!validation} onClick={()=>setStep("file")}>次へ：ファイル設定</Button>
    </>:<>
      <h3>ファイル設定</h3>
      <label className="generic-switch"><span>1行目に列名を出力</span><input type="checkbox" checked={draft.header} onChange={e=>edit({...draft,header:e.target.checked})}/></label>
      <label>文字コード<select value={draft.encoding} onChange={e=>edit({...draft,encoding:e.target.value as GenericCsvFormat["encoding"]})}><option value="utf8-bom">UTF-8（BOM付き）</option><option value="utf8">UTF-8（BOMなし）</option><option value="sjis">Shift-JIS（CP932）</option></select></label>
      <label>日付形式<select value={draft.date} onChange={e=>edit({...draft,date:e.target.value as GenericCsvFormat["date"]})}><option value="slash">2026/12/30（年/月/日）</option><option value="iso">2026-12-30（年-月-日）</option><option value="compact">20261230（年月日）</option></select></label>
      <div className="between"><h3>CSVの見本</h3><small>横にスクロール →</small></div>
      {rows&&<div className="generic-csv-table" tabIndex={0} role="region" aria-label="CSVの見本を横スクロール"><table>{draft.header&&<thead><tr>{rows[0]?.map((cell,i)=><th scope="col" key={i}>{cell}</th>)}</tr></thead>}<tbody>{rows.slice(draft.header?1:0).map((row,i)=><tr key={i}>{row.map((cell,j)=><td key={j}>{cell}</td>)}</tr>)}</tbody></table></div>}
      <small>{entries?.length?"対象仕訳の一部を表示しています。":"合成サンプルを表示しています。"} 残りの列は横にスクロールできます。</small>
      <h3>設定を保存</h3>
      <label className="generic-switch"><span>次回もこの設定を使う</span><input type="checkbox" checked={remember} onChange={e=>setRemember(e.target.checked)}/></label>
      <small>この端末・現在の店舗と権限にのみ保存します。クラウドには送信しません。</small>
      <label>設定名（任意）<input maxLength={60} placeholder="税理士さん指定の形式" value={draft.name} onChange={e=>edit({...draft,name:e.target.value})}/></label>
      {(validation||encodingError||error)&&<p id="generic-file-reason" role="alert" className="danger">{validation||encodingError||error}</p>}
      <Button aria-describedby={validation||encodingError?"generic-file-reason":undefined} disabled={!!validation||!!encodingError} onClick={()=>{try{onApply(draft,remember);}catch(e){setError(e instanceof Error?e.message:"形式を保存できませんでした。");}}}>この形式を使う</Button>
      <Button variant="ghost" onClick={()=>setStep("columns")}><ChevronLeft size={18}/>列名・並び順に戻る</Button>
    </>}
  </div>;
}
