// Loaded as a classic script in <head>, so the right theme is set before first paint.
(() => {
  const KEY = "theme";
  const root = document.documentElement;
  const system = matchMedia("(prefers-color-scheme: dark)");
  let saved = null;
  try { saved = localStorage.getItem(KEY); } catch { /* storage is blocked: follow the system */ }
  if (saved === "dark" || saved === "light") root.dataset.theme = saved;

  const isDark = () => (root.dataset.theme ? root.dataset.theme === "dark" : system.matches);

  function label() {
    for (const button of document.querySelectorAll("[data-theme-toggle]")) {
      button.setAttribute("aria-label", isDark() ? "Switch to light theme" : "Switch to black theme");
    }
  }

  addEventListener("DOMContentLoaded", label);
  system.addEventListener("change", label);
  new MutationObserver(label).observe(root, { attributeFilter: ["data-theme"] });
  addEventListener("click", (event) => {
    if (!event.target.closest?.("[data-theme-toggle]")) return;
    root.dataset.theme = isDark() ? "light" : "dark";
    try { localStorage.setItem(KEY, root.dataset.theme); } catch { /* lasts for this page only */ }
  });
})();
