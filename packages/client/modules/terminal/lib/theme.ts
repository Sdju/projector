/** Цвета xterm из CSS-переменных оболочки. */
export function terminalTheme() {
  const styles = getComputedStyle(document.documentElement);
  const token = (name: string) => styles.getPropertyValue(name).trim();
  return {
    background: token("--bg-2"),
    foreground: token("--text-2"),
    cursor: token("--text-2"),
    selectionBackground: token("--line-strong"),
  };
}
