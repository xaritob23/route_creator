export type Theme = 'light' | 'dark'
const key = 'transit-theme'
export function loadTheme(): Theme {
  try { return localStorage.getItem(key) === 'dark' ? 'dark' : 'light' } catch { return 'light' }
}
export function saveTheme(theme: Theme) {
  try { localStorage.setItem(key, theme) } catch { /* Theme remains active for this session. */ }
}
