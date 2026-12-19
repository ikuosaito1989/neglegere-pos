import { useRef, useState, type ComponentProps } from "react";
import { X } from "lucide-react";

export function ClearableInput({
  defaultValue = "",
  value,
  onValueChange,
  ...props
}: Omit<ComponentProps<"input">, "onChange"> & {
  onValueChange?: (value: string) => void;
}) {
  const input = useRef<HTMLInputElement>(null);
  const [text, setText] = useState(defaultValue);
  const current = value ?? text;
  return (
    <span className="clearable-input">
      <input
        {...props}
        ref={input}
        value={current}
        onChange={(event) => {
          setText(event.target.value);
          onValueChange?.(event.target.value);
        }}
      />
      {String(current) && !props.disabled && !props.readOnly && (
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
