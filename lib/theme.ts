// Browser chrome and launch background share the paper palette. A persisted
// explicit theme applies before hydration and is restored on resume.
export const launchBackground = "#faf8f3";
export const darkBackground = "#211c18";

export const themeInitialization = `
  (() => {
    const root = document.documentElement;
    const dark = matchMedia("(prefers-color-scheme: dark)");
    const isLP = () => location.pathname === "/lp" || location.pathname === "/lp/";
    const updateChrome = () => {
      if (isLP()) return;
      const color = root.dataset.theme === "dark" ? "${darkBackground}" : "${launchBackground}";
      for (const meta of document.querySelectorAll('meta[name="theme-color"]')) {
        if (meta.content !== color) meta.content = color;
      }
    };
    const apply = () => {
      const mode = root.dataset.themePreference;
      root.dataset.theme = isLP() ? "light" : mode === "light" || mode === "dark"
        ? mode : dark.matches ? "dark" : "light";
      updateChrome();
    };
    const restore = () => {
      const previous = root.dataset.themePreference;
      try {
        const mode = localStorage.getItem("pos.theme");
        root.dataset.themePreference = mode === "light" || mode === "dark" ? mode : "system";
      } catch {}
      apply();
      if (previous !== root.dataset.themePreference) window.dispatchEvent(new Event("pos-theme-change"));
    };
    const observer = new MutationObserver(updateChrome);
    observer.observe(document.head, { childList: true, subtree: true, attributes: true, attributeFilter: ["content"] });
    document.addEventListener("DOMContentLoaded", updateChrome, { once: true });
    dark.addEventListener("change", apply);
    window.addEventListener("pos-theme-change", apply);
    window.addEventListener("pageshow", restore);
    document.addEventListener("visibilitychange", () => { if (!document.hidden) restore(); });
    window.addEventListener("storage", event => { if (event.key === "pos.theme" || event.key === null) restore(); });
    restore();
  })();
`;
