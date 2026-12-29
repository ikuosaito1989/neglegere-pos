import {LoaderCircle} from "lucide-react";
import {cancelNavigationPreparation,useNavigationPreparation} from "../lib/navigation-preparation";
export function NavigationOverlay(){
  const visible=useNavigationPreparation(s=>s.visible);
  if(!visible)return null;
  return <div className="navigation-preparation-overlay"><div className="navigation-preparation-card" role="status" aria-live="polite"><LoaderCircle aria-hidden="true" size={24}/><strong>読み込み中…</strong><button type="button" onClick={cancelNavigationPreparation}>中止</button></div></div>;
}
