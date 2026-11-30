// Desktop layout: the v2.12 desktop UI (markup, stylesheet and script copied
// into this folder), started on top of the cloud store instead of local files.
// Its script is a classic (non-module) script on purpose — its ~300 inline
// onclick="…" handlers call top-level functions, which must stay global.
import Chart from 'chart.js/auto'
import desktopCss from './styles.css?inline'
import shellHtml from './shell.html?raw'
import legacyAppUrl from './legacy-app.js?url'
import { NutriCloud } from './cloudStore.js'
import { escapeHtml } from '../helpers.js'
import { renderClaudeAccess, createClaudeBanner, renderClaudeLog } from '../claudeAccess.js'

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

export async function mountDesktop() {
  window.Chart = Chart
  window.NutriCloud = NutriCloud
  const style = document.createElement('style')
  style.textContent = desktopCss + `
    .desk-boot { position:fixed; inset:0; display:flex; flex-direction:column; gap:14px; align-items:center; justify-content:center;
      background:var(--bg); color:var(--text2); font-family:var(--fb); font-size:14px; text-align:center; padding:24px; }
    .desk-boot button { font:inherit; font-weight:600; padding:9px 18px; border-radius:10px; border:1px solid var(--border); background:var(--bg3); color:var(--text); cursor:pointer; }`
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
  await loadScript(legacyAppUrl)
  const banner = mountClaudeBanner()
  mountClaudeLogPage()
  mountClaudeAccess(banner)
}

const desktopToast = msg => window.toast?.(msg)

// Top of the main area on every page while Claude may edit — never a silent
// window. Re-checked every minute and whenever the window regains focus.
function mountClaudeBanner() {
  const banner = createClaudeBanner({ onOpenLog: openClaudeLogPage, toast: desktopToast })
  document.getElementById('main')?.prepend(banner.el)
  banner.refresh()
  setInterval(() => banner.refresh(), 60_000)
  window.addEventListener('focus', () => banner.refresh())
  return banner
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
  nav.innerHTML = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><path d="M12 8v4l3 2"/><circle cx="12" cy="12" r="9"/></svg> Claude activity'
  nav.onclick = openClaudeLogPage
  settingsNav.parentNode.insertBefore(nav, settingsNav)
}

function openClaudeLogPage() {
  window.showPage('claude', document.getElementById('nav-claude'))
  document.getElementById('pageTitle').textContent = 'Claude activity'
  renderClaudeLog(document.getElementById('claudeLogBody'), { toast: desktopToast })
}

// Settings → Claude access (shared with the phone, see ../claudeAccess.js).
// Re-rendered whenever Settings is opened so the activity log is current.
function mountClaudeAccess(banner) {
  const anchor = document.getElementById('account-section')
  if (!anchor) return
  const section = document.createElement('div')
  section.className = 'settings-section'
  section.style.gridColumn = '1/-1'
  section.innerHTML = '<div class="settings-title">Claude access</div><div id="claudeAccessBody" style="margin-top:12px"></div>'
  anchor.parentNode.insertBefore(section, anchor)
  const render = () => {
    const pid = NutriCloud.profileId
    renderClaudeAccess(section.querySelector('#claudeAccessBody'), {
      profileId: pid,
      profileName: NutriCloud.profiles.find(p => p.id === pid)?.name || pid,
      toast: desktopToast,
      onOpenLog: openClaudeLogPage,
      onChanged: () => banner.refresh(),
      // the desktop's own dialog; Cancel just closes it (the promise is dropped)
      confirm: (msg, label) => new Promise(resolve => window.showConf(label, msg, label, () => resolve(true))),
    })
  }
  render()
  document.addEventListener('click', e => { if (e.target.closest?.('[data-page="settings"]')) render() })
}
