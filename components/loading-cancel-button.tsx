import { X } from "lucide-react";
import { Button } from "./button";

/** Only use this affordance for work which can safely be interrupted. */
export function LoadingCancelButton({onCancel,label="中止",className}:{onCancel:()=>void;label?:string;className?:string}){
  return <Button type="button" variant="ghost" size="icon" className={"loading-cancel-button "+(className??"")} aria-label={label} title={label} onClick={onCancel}><X size={22} aria-hidden="true"/></Button>;
}
