// Dev-only phone preview (preview.html): every phone screen with sample data,
// no sign-in, nothing saved. For screenshots of look changes before a push.
// Sample data and the Supabase stub: sample.js.
import phoneCss from '../style.css?inline'
import { installFetchStub, params, view, settings, checkins, history, todayMeals, foodLibrary, photos, profile, session } from './sample.js'

installFetchStub()

async function main() {
  window.__APP_VERSION__ = 'preview'
  const style = document.createElement('style')
  style.textContent = phoneCss
  document.head.appendChild(style)

  const { renderToday } = await import('../views/today.js')
  const { renderQuickAdd } = await import('../views/quickAdd.js')
  const { renderHistory } = await import('../views/history.js')
  const { renderTrends } = await import('../views/trends.js')
  const { renderSettings } = await import('../views/settings.js')
  const { openEditSheet } = await import('../views/editEntry.js')
  const { createClaudeBanner, renderClaudeLog } = await import('../claudeAccess.js')
  const { icon } = await import('../icons.js')
  const { toast } = await import('../helpers.js')

  const app = document.getElementById('app')
  const screen = document.createElement('main')
  screen.className = 'screen view-' + (view === 'log' ? 'add' : view === 'claude' ? 'claudeLog' : view)
  app.appendChild(screen)
  const noop = () => {}
  const refuse = async () => { throw new Error('Preview: nothing is saved') }

  if (view === 'today' || view === 'edit') {
    renderToday(screen, { profile, profiles: [profile], settings, todayMeals, history, photos, offline: false, foodLibrary, onChanged: noop, onAdd: noop, onOpenSettings: noop })
    if (view === 'edit') openEditSheet(todayMeals[3], { onSave: noop })
  } else if (view === 'log') {
    renderQuickAdd(screen, { profile, foodLibrary, history, category: 'dinner', time: '18:45', onSaved: noop, onClose: noop })
    if (params.has('pick')) screen.querySelector('.food-row')?.click()
  } else if (view === 'history') {
    renderHistory(screen, { history, todayMeals, settings, profile, onChanged: noop })
  } else if (view === 'trends') {
    renderTrends(screen, { history, todayMeals, settings, checkins, onSaveSettings: refuse })
    if (params.has('review')) screen.querySelector('#maintUse')?.click()
  } else if (view === 'settings') {
    renderSettings(screen, { session, profiles: [profile], profile, settings, onSaveSettings: refuse, onSwitchProfile: noop, onSignedOut: noop, onOpenClaudeLog: noop, onClaudeAccessChanged: noop })
    if (params.has('custom')) screen.querySelector('#toggleCustom')?.click()
    if (params.has('sources')) screen.querySelector('#toggleSources')?.click()
    if (params.has('lose')) screen.querySelector('[data-goal="lose"]')?.click()
    if (params.has('review')) screen.querySelector('#reviewSave')?.click()
  } else if (view === 'claude') {
    screen.innerHTML = `
      <header class="log-head">
        <button class="icon-btn sq" type="button" aria-label="Back to Settings"><span class="flip">${icon('chevronRight', 20)}</span></button>
        <h1>Claude activity</h1>
      </header>
      <div id="claudeLogBody"></div>`
    renderClaudeLog(screen.querySelector('#claudeLogBody'), { toast, onDataChanged: noop })
  }

  if (params.has('banner')) {
    const banner = createClaudeBanner({ onOpenLog: noop, toast })
    screen.prepend(banner.el)
    banner.refresh()
  }

  if (view !== 'log') {
    const active = view === 'claude' ? 'settings' : view === 'edit' ? 'today' : view
    const tab = (v, ic, label) => `<button class="tab ${active === v ? 'active' : ''}" type="button">${icon(ic, 21)}<span>${label}</span></button>`
    const tabbar = document.createElement('nav')
    tabbar.className = 'tabbar'
    tabbar.innerHTML = `${tab('today', 'today', 'Today')}${tab('history', 'history', 'History')}
      <button class="tab tab-add" type="button" aria-label="Log food"><span class="tab-add-circle">${icon('plus', 28)}</span></button>
      ${tab('trends', 'trends', 'Trends')}${tab('settings', 'settings', 'Settings')}`
    app.appendChild(tabbar)
  }
}
main()
