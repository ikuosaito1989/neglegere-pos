import { useRef, useState, type ComponentProps } from "react";
import { X, LoaderCircle } from "lucide-react";

export function ClearableInput({
  defaultValue = "",
  value,
  onValueChange,
  loading = false,
  ...props
}: Omit<ComponentProps<"input">, "onChange"> & {
  onValueChange?: (value: string) => void;
  loading?: boolean;
}) {
  const input = useRef<HTMLInputElement>(null);
  const [text, setText] = useState(defaultValue);
  const current = value ?? text;
  const clearable = Boolean(String(current) && !props.disabled && !props.readOnly);
  return (
    <span className="clearable-input" data-loading={loading || undefined} data-clearable={clearable || undefined}>
      <input
        {...props}
        ref={input}
        aria-busy={loading || props["aria-busy"]}
        value={current}
        onChange={(event) => {
          setText(event.target.value);
          onValueChange?.(event.target.value);
        }}
      />
      {loading && <LoaderCircle aria-hidden="true" className="clearable-spinner" size={18} />}
      {clearable && (
        <button
          type="button"
          aria-label="入力を消去"
          onClick={(event) => {
            event.preventDefault();
            setText("");
            onValueChange?.("");
            input.current?.focus();
          }}
        >
          <X size={16} />
        </button>
      )}
    </span>
  );
}
