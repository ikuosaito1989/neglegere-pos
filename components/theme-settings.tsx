import { Moon, Palette, Smartphone, Sun } from "lucide-react";
import { useId, useSyncExternalStore } from "react";

const themes = [
  { value: "light", label: "ライト", Icon: Sun },
  { value: "dark", label: "ダーク", Icon: Moon },
  { value: "system", label: "自動", Icon: Smartphone },
];

const event = "pos-theme-change";
function subscribe(update: () => void) {
  window.addEventListener(event, update);
  return () => window.removeEventListener(event, update);
}

export function ThemeSettings() {
  const id = useId();
  const mode = useSyncExternalStore(
    subscribe,
    () => document.documentElement.dataset.themePreference ?? "system",
    () => "system",
  );
  return (
    <section className="theme-settings">
      <h2 id={id}><Palette size={21} aria-hidden="true" />画面テーマ</h2>
      <div className="theme-options" role="radiogroup" aria-labelledby={id}>
        {themes.map(({ value, label, Icon }) => (
          <label key={value}>
            <input
              type="radio"
              className="sr-only"
              name={id}
              value={value}
              checked={mode === value}
              onChange={() => {
                document.documentElement.dataset.themePreference = value;
                try {
                  localStorage.setItem("pos.theme", value);
                } catch {}
                window.dispatchEvent(new Event(event));
              }}
            />
            <span>
              <Icon size={22} aria-hidden="true" />
              {label}
            </span>
          </label>
        ))}
      </div>
    </section>
  );
}
