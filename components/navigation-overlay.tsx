import {LoadingOverlay} from "./loading-overlay";
import {cancelNavigationPreparation,useNavigationPreparation} from "../lib/navigation-preparation";
export function NavigationOverlay(){
  const visible=useNavigationPreparation(s=>s.visible);
  const label=useNavigationPreparation(s=>s.label);
  return visible?<LoadingOverlay label={label} navigation cancel={cancelNavigationPreparation}/>:null;
}
