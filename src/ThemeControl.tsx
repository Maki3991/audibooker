import { Moon, Sun } from "lucide-react";
import { useEffect, useLayoutEffect, useState } from "react";

const THEME_KEY = "audibooker-theme";
const SYSTEM_THEME_QUERY = "(prefers-color-scheme: dark)";
type Theme = "light" | "dark";

const loadThemeOverride = (): Theme | undefined => {
  try {
    const stored = window.localStorage.getItem(THEME_KEY);
    if (stored === "light" || stored === "dark") return stored;
  } catch {
    // The system theme is still available when browser storage is unavailable.
  }
};

export default function ThemeControl() {
  const [override, setOverride] = useState(loadThemeOverride);
  const [systemTheme, setSystemTheme] = useState<Theme>(() =>
    window.matchMedia(SYSTEM_THEME_QUERY).matches ? "dark" : "light",
  );
  const theme = override ?? systemTheme;

  useLayoutEffect(() => {
    const root = document.documentElement;
    root.dataset.colorScheme = theme;
    const canvas = getComputedStyle(root).getPropertyValue("--canvas").trim();
    document.querySelector('meta[name="theme-color"]')?.setAttribute("content", canvas);
  }, [theme]);

  useEffect(() => {
    const system = window.matchMedia(SYSTEM_THEME_QUERY);
    const syncSystemTheme = () => setSystemTheme(system.matches ? "dark" : "light");
    system.addEventListener("change", syncSystemTheme);
    syncSystemTheme();
    return () => system.removeEventListener("change", syncSystemTheme);
  }, []);

  const toggleTheme = () => {
    const nextTheme = theme === "dark" ? "light" : "dark";
    const nextOverride = nextTheme === systemTheme ? undefined : nextTheme;
    setOverride(nextOverride);
    try {
      if (nextOverride) window.localStorage.setItem(THEME_KEY, nextOverride);
      else window.localStorage.removeItem(THEME_KEY);
    } catch {
      // An explicit theme can still be used in the current page.
    }
  };

  const label = theme === "dark" ? "切换到浅色模式" : "切换到深色模式";
  const ThemeIcon = theme === "dark" ? Sun : Moon;

  return (
    <button className="theme-control" type="button" aria-label={label} title={label} onClick={toggleTheme}>
      <ThemeIcon size={21} aria-hidden="true" />
    </button>
  );
}
