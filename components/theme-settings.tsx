import { useId, useSyncExternalStore } from "react";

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
    <section>
      <h2>表示</h2>
      <label htmlFor={id}>テーマ</label>
      <select
          id={id}
          value={mode}
          onChange={({ target }) => {
            const value = target.value;
            document.documentElement.dataset.themePreference = value;
            try {
              localStorage.setItem("pos.theme", value);
            } catch {}
            window.dispatchEvent(new Event(event));
          }}
        >
          <option value="system">端末に合わせる</option>
          <option value="light">ライト</option>
          <option value="dark">ダーク</option>
      </select>
    </section>
  );
}
