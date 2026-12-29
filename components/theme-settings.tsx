import { Moon, Palette, Smartphone, Sun } from "lucide-react";
import { useId, useSyncExternalStore } from "react";
import { BackHeading } from "./back-heading";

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

function useThemeMode() {
  return useSyncExternalStore(
    subscribe,
    () => document.documentElement.dataset.themePreference ?? "system",
    () => "system",
  );
}

export function useThemeLabel() {
  const mode = useThemeMode();
  return themes.find(theme => theme.value === mode)?.label ?? "自動";
}

export function ThemeSettings({ onBack }: {onBack?: () => void} = {}) {
  const id = useId();
  const mode = useThemeMode();
  return (
    <section className="theme-settings">
      {onBack ? <BackHeading title="画面テーマ" onBack={onBack} /> : <h2 id={id}><Palette size={21} aria-hidden="true" />画面テーマ</h2>}
      <div className="theme-options" role="radiogroup" aria-label="画面テーマ">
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
