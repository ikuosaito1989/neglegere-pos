import {CloudCheck} from "lucide-react";
import {BenefitArt} from "./benefit-art";
import {Button} from "./button";

export function CloudStoreGuide({action,compact=false,busy=false,label="共有店舗に切り替える"}:{action:()=>void;compact?:boolean;busy?:boolean;label?:string}) {
  return <aside className="cloud-store-guide" data-compact={compact||undefined}>
    <strong className="cloud-store-guide-title">大切なデータを、クラウドに。</strong>
    <ul className="cloud-benefits">
      <li><span className="cloud-benefit-art" aria-hidden="true"><BenefitArt kind="transfer"/></span><b>機種変更も安心</b></li>
      <li><span className="cloud-benefit-art" aria-hidden="true"><BenefitArt kind="devices"/></span><b>複数端末で使える</b></li>
      <li><span className="cloud-benefit-art" aria-hidden="true"><BenefitArt kind="team"/></span><b>スタッフと使える</b></li>
    </ul>
    <small>クラウド保存済みのデータは引き継げます。端末内のデータは消えることがあります。</small>
    <Button type="button" disabled={busy} onClick={action}><CloudCheck size={20} aria-hidden="true"/>{label}</Button><small className="cloud-store-footer">共有店舗はアカウント登録が必要です。</small>
  </aside>;
}
