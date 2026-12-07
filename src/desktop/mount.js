// Desktop layout: the v2.12 desktop UI (markup, stylesheet and script copied
// into this folder), started on top of the cloud store instead of local files,
// and being rebuilt page by page in the v3 look (Phase 3; v3.js, v3.css).
// Its script is a classic (non-module) script on purpose — its ~300 inline
// onclick="…" handlers call top-level functions, which must stay global.
import Chart from 'chart.js/auto'
import desktopCss from './styles.css?inline'
import tokensCss from '../tokens.css?inline'
import v3Css from './v3.css?inline'
import phoneCss from '../style.css?inline'
import shellHtml from './shell.html?raw'
import legacyAppUrl from './legacy-app.js?url'
import { NutriCloud } from './cloudStore.js'
import { escapeHtml } from '../helpers.js'
import { createClaudeBanner, renderClaudeLog } from '../claudeAccess.js'
import { mountV3 } from './v3.js'
import { mountPhotosPage, photosProfileChanged } from './photos.js'

function loadScript(src) {
  return new Promise((resolve, reject) => {
    const s = document.createElement('script')
    s.src = src
    s.onload = resolve
    s.onerror = () => reject(new Error('Could not load the desktop app script'))
    document.body.appendChild(s)
  })
}

function bootScreen(html) {
  document.body.innerHTML = `<div class="desk-boot">${html}</div>`
}

// The phone stylesheet, limited to `.v3` elements (the v3 pages and the sheets
// they open), so the shared Settings/Trends markup looks as it does on the phone
// without touching the legacy pages. @keyframes can't sit inside @scope: they
// stay global (their names don't clash with the legacy sheet's).
function scopedPhoneCss(css) {
  const keyframes = []
  const body = css.replace(/@keyframes\s+[\w-]+\s*\{(?:[^{}]*\{[^{}]*\})*[^{}]*\}/g, m => { keyframes.push(m); return '' })
  return `${keyframes.join('\n')}\n@scope (.v3) {\n${body}\n}`
}

// Sheets and dialogs from the shared views are appended to <body>. Inside
// @scope a plain selector matches only descendants of the .v3 element, so they
// are moved into a .v3 container that stays in <body> (handlers and the views'
// own references to the overlay keep working; .remove() still closes them).
function scopeOverlays() {
  const portal = document.createElement('div')
  portal.className = 'v3 v3-portal'
  document.body.appendChild(portal)
  const move = el => { if (el.nodeType === 1 && ['sheet-overlay', 'confirm-overlay', 'toast'].some(c => el.classList.contains(c))) portal.appendChild(el) }
  new MutationObserver(list => { for (const m of list) m.addedNodes.forEach(move) }).observe(document.body, { childList: true })
}

export async function mountDesktop() {
  window.Chart = Chart
  window.NutriCloud = NutriCloud
  const style = document.createElement('style')
  style.textContent = desktopCss + '\n' + tokensCss + '\n' + v3Css + '\n' + scopedPhoneCss(phoneCss) + `
    .desk-boot { position:fixed; inset:0; display:flex; flex-direction:column; gap:14px; align-items:center; justify-content:center;
      background:var(--page); color:var(--muted); font-family:var(--font); font-size:14px; text-align:center; padding:24px; }
    .desk-boot button { font:inherit; font-weight:700; padding:9px 18px; border-radius:12px; border:none; background:var(--accent); color:#fff; cursor:pointer; }`
  document.head.appendChild(style)
  bootScreen('Loading your log…')

  try {
    await NutriCloud.init()
  } catch (e) {
    bootScreen(`<div>Couldn't load your data from the cloud.</div><div style="color:var(--text3)">${escapeHtml(e.message || String(e))}</div><button type="button" id="deskRetry">Try again</button>`)
    document.getElementById('deskRetry').onclick = () => location.reload()
    return
  }

  document.body.innerHTML = shellHtml
  // Signing in happens before this layout loads; the old in-page sign-in and
  // first-run screens are never needed.
  for (const id of ['authScreen', 'firstRunScreen']) {
    const el = document.getElementById(id)
    if (el) el.style.display = 'none'
  }
  scopeOverlays()
  // v3 hooks first: the legacy script calls them while it starts.
  const banner = createClaudeBanner({ onOpenLog: openClaudeLogPage, toast: desktopToast })
  mountV3({ openClaudeLog: openClaudeLogPage, banner })
  await loadScript(legacyAppUrl)
  mountClaudeBanner(banner)
  mountClaudeLogPage()
  window.v3PhotosProfileChanged = photosProfileChanged
  mountPhotosPage()
}

const desktopToast = msg => window.toast?.(msg)

// Bottom of the sidebar on every page while Claude may edit — never a silent
// window. Re-checked every minute and whenever the window regains focus.
function mountClaudeBanner(banner) {
  document.getElementById('sidebarFooter')?.prepend(banner.el)
  banner.refresh()
  setInterval(() => banner.refresh(), 60_000)
  window.addEventListener('focus', () => banner.refresh())
}

// Sidebar → Claude activity: every change the helper made, with Undo. Undo
// writes straight to the cloud; the store's realtime feed brings it in.
function mountClaudeLogPage() {
  const main = document.getElementById('main')
  const settingsNav = document.getElementById('nav-settings')
  if (!main || !settingsNav) return
  const page = document.createElement('div')
  page.className = 'page'
  page.id = 'page-claude'
  page.innerHTML = '<div class="settings-section"><div id="claudeLogBody"></div></div>'
  main.appendChild(page)

  const nav = document.createElement('div')
  nav.className = 'nav-item'
  nav.id = 'nav-claude'
  nav.dataset.page = 'claude'
  nav.innerHTML = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><path d="M12 8v4l3 2"/><circle cx="12" cy="12" r="9"/></svg> <span class="nav-label">Claude activity</span>'
  nav.onclick = openClaudeLogPage
  settingsNav.after(nav)
}

function openClaudeLogPage() {
  window.showPage('claude', document.getElementById('nav-claude'))
  document.getElementById('pageTitle').textContent = 'Claude activity'
  renderClaudeLog(document.getElementById('claudeLogBody'), { toast: desktopToast })
}
