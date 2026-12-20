import { LoaderCircle } from "lucide-react";

export function LoadingOverlay({
  label,
  visible = true,
}: {
  label: string;
  visible?: boolean;
}) {
  return (
    <div role="status" className="loading-overlay" data-loading={visible ? "" : undefined}>
      <div className="loading-card">
        <LoaderCircle aria-hidden="true" className="size-8 motion-safe:animate-spin" />
        <span>{label}</span>
      </div>
    </div>
  );
}
