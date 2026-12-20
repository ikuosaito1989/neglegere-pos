import { ChevronLeft } from "lucide-react";
import { Button } from "./button";

export function BackHeading({
  title,
  onBack,
  disabled,
}: {
  title?: string;
  onBack: () => void;
  disabled?: boolean;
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
        onClick={onBack}
      >
        <ChevronLeft />
      </Button>
      {title && <h2>{title}</h2>}
    </div>
  );
}
