// Light / dark (v3 Phase 5, 2026-12-06). Settings → Appearance: Auto (follows
// the phone / Windows setting), Light or Dark. Kept per device in localStorage,
// never synced: the phone and the PC may differ. Applied as
// <html data-theme="light|dark">; tokens.css holds both palettes.
//
// The v2 keys (`nutrilog_theme`, `nutrilog_variant`, settings.theme/variant)
// are left alone and ignored: the old default was dark, which would have
// switched everyone to dark on update.
const KEY = 'nutrilog_appearance'
export const APPEARANCES = [['auto', 'Auto'], ['light', 'Light'], ['dark', 'Dark']]

const media = typeof matchMedia === 'function' ? matchMedia('(prefers-color-scheme: dark)') : null

export function getAppearance() {
  let v = null
  try { v = localStorage.getItem(KEY) } catch { /* private mode */ }
  return v === 'light' || v === 'dark' ? v : 'auto'
}

export function resolvedTheme(pref = getAppearance()) {
  return pref === 'auto' ? (media?.matches ? 'dark' : 'light') : pref
}

export function applyTheme() {
  const theme = resolvedTheme()
  const root = document.documentElement
  const changed = root.dataset.theme !== theme
  root.dataset.theme = theme
  root.style.colorScheme = theme // native controls (date pickers, scrollbars) follow
  // browser chrome + overscroll area = the page colour of this theme
  const page = getComputedStyle(root).getPropertyValue('--page').trim() || (theme === 'dark' ? '#0E0C1C' : '#EEEDF5')
  root.style.background = page
  const meta = document.querySelector('meta[name="theme-color"]')
  if (meta) meta.content = page
  if (changed) window.dispatchEvent(new CustomEvent('nutrilog-theme', { detail: { theme } }))
  return theme
}

export function setAppearance(pref) {
  try {
    if (pref === 'light' || pref === 'dark') localStorage.setItem(KEY, pref)
    else localStorage.removeItem(KEY)
  } catch { /* private mode: applies for this session only */ }
  applyTheme()
}

// Auto follows the system while the app is open.
media?.addEventListener?.('change', () => { if (getAppearance() === 'auto') applyTheme() })

// Kept so older call sites keep working; the profile no longer decides the theme.
export function applyThemeFromSettings() { applyTheme() }
