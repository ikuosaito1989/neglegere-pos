export const themeInitialization = `
  (() => {
    const root = document.documentElement;
    const dark = matchMedia("(prefers-color-scheme: dark)");
    const apply = () => {
      const mode = root.dataset.themePreference;
      root.dataset.theme = mode === "light" || mode === "dark"
        ? mode
        : dark.matches ? "dark" : "light";
    };
    try {
      const mode = localStorage.getItem("pos.theme");
      if (mode === "light" || mode === "dark") root.dataset.themePreference = mode;
    } catch {}
    dark.addEventListener("change", apply);
    window.addEventListener("pos-theme-change", apply);
    apply();
  })();
`;
