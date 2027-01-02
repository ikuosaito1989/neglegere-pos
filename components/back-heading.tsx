import {guardUnsaved} from "../lib/unsaved-drafts";
import {detailTransition} from "../lib/detail-transition";
import { ChevronLeft } from "lucide-react";
import { Button } from "./button";

export function BackHeading({
  title,
  onBack,
  disabled,
  slide = true,
  protect = guardUnsaved,
}: {
  title?: string;
  onBack: () => void;
  disabled?: boolean;
  slide?: boolean;
  protect?: (action:()=>void)=>void;
}) {
  return (
    <div className="flex items-center gap-1">
      <Button
        type="button"
        size="icon"
        variant="ghost"
        data-back="screen"
        disabled={disabled}
        aria-label="戻る"
        onClick={() => slide ? protect(() => void detailTransition("back", onBack,{interactiveBack:true})) : onBack()}
      >
        <ChevronLeft />
      </Button>
      {title && <h2>{title}</h2>}
    </div>
  );
}
