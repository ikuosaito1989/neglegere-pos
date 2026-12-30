import {CloudCheck,Smartphone,Users,CheckCircle2} from "lucide-react";
import {Button} from "./button";

export function CloudStoreGuide({action,compact=false,busy=false,label="共有店舗に切り替える"}:{action:()=>void;compact?:boolean;busy?:boolean;label?:string}) {
  return <aside className="cloud-store-guide" data-compact={compact||undefined}>
    <span className="cloud-store-guide-title"><span className="cloud-store-icon"><CloudCheck size={25} aria-hidden="true"/></span><strong>大切な店舗データを、クラウドに。</strong></span>
    {compact?<p>機種変更や複数の端末、スタッフと一緒に使うときにも便利です。</p>:<><p>1人で使うお店にもおすすめです。</p>
    <ul><li><CheckCircle2 size={18}/>機種変更しても保存済みの商品・売上を引き継げる</li><li><Smartphone size={18}/>スマホやPCなど複数の端末で使える</li><li><Users size={18}/>スタッフとも一緒に使える</li></ul></>}
    <small>クラウド保存が完了したデータを引き継げます。端末内のデータは端末の消去などで失われる場合があります。</small>
    <Button type="button" disabled={busy} onClick={action}><CloudCheck size={20} aria-hidden="true"/>{label}</Button><small className="cloud-store-footer">共有店舗はアカウント登録が必要です。</small>
  </aside>;
}
