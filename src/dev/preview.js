// Dev-only phone preview (preview.html): every phone screen with sample data,
// no sign-in, nothing saved. For screenshots of look changes before a push.
// Supabase reads for Claude access are answered from the sample below; any
// write is refused, so a stray tap can't reach the real database.
import phoneCss from '../style.css?inline'

const params = new URLSearchParams(location.search)
const view = params.get('v') || 'today'
const iso = (d, h, m) => { const x = new Date(d); x.setHours(h, m, 0, 0); return x.toISOString() }
const now = new Date()
const ymd = d => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
const dayOffset = n => { const d = new Date(now); d.setDate(d.getDate() + n); return d }

const DELEGATE = [{ delegate_id: 'd1', delegate_email: 'helper@example.com', profile_id: 'alex', edit_until: iso(now, 23, 59), edit_note: null, created_at: iso(dayOffset(-8), 9, 0) }]
const LOG = [
  { id: 'l1', created_at: iso(now, 9, 41), action: 'update', tbl: 'nutrilog_settings', profile_id: 'alex', before: { kcalTarget: 2232, protein: 150 }, after: { kcalTarget: 2532, protein: 160 } },
  { id: 'l2', created_at: iso(dayOffset(-1), 12, 37), action: 'insert', tbl: 'nutrilog_entries', after: { name: 'Spicy crispy chicken salad (from photo)', kcal: 304, date: ymd(dayOffset(-1)) } },
  { id: 'l3', created_at: iso(dayOffset(-1), 15, 10), action: 'update', tbl: 'nutrilog_foods', before: { name: 'Chicken Veggie Blend - Leg', kcal: 480 }, after: { name: 'Chicken Veggie Blend - Leg', kcal: 562 } },
  { id: 'l4', created_at: iso(dayOffset(-2), 20, 5), action: 'update', tbl: 'nutrilog_entries', before: { name: 'Gala apple', unit: '' }, after: { name: 'Gala apple', unit: 'piece' }, undone_at: iso(dayOffset(-2), 21, 0) },
]
const realFetch = window.fetch.bind(window)
window.fetch = async (input, init = {}) => {
  const url = typeof input === 'string' ? input : input.url
  if (url.includes('/rest/v1/')) {
    if ((init.method || 'GET') !== 'GET') return new Response(JSON.stringify({ message: 'Preview: nothing is saved' }), { status: 400, headers: { 'content-type': 'application/json' } })
    const body = url.includes('nutrilog_delegate_log') ? LOG : url.includes('nutrilog_delegates') ? DELEGATE : []
    return new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json', 'content-range': `0-${body.length}/*` } })
  }
  if (url.includes('/auth/v1/')) return new Response('{}', { status: 401, headers: { 'content-type': 'application/json' } })
  return realFetch(input, init)
}

// ── sample data (Alex-like numbers; the v2.21 targets) ──
let settings = {
  gender: 'M', age: 28, height: 191, weight: 75.7, bodyfat: 15, activity: 1.2, goal: '300', goalwt: 80, weeks: 20,
  kcalTarget: 2532, kcalMin: 2400, kcalMax: 2700,
  protein: 160, proteinMin: 136, proteinMax: null, carbs: 331, carbsMin: 291, carbsMax: 358,
  fat: 63, fatMin: 56, fatMax: 70, fiber: 35, fiberMin: 28, fiberMax: 44,
  satFatPct: 6, addedSugarCap: 25, macroCustomized: true, cholesterolManagement: true, reminderEnabled: false, reminderTime: '20:00',
}
// &saved = as it looks after the first v3 save (new keys + preV3)
if (params.has('saved')) {
  settings = { ...settings, preV3: { ...settings }, goalType: 'build', maintKcal: 2232, maintWeeks: 0, macroCustomized: false,
    proteinMin: 121, carbsMin: 285, carbsMax: 411, fatMax: 98, fiberMin: 25, fiberMax: null, addedSugarCap: 36 }
}
// Weigh-ins every ~9 days over the sampled 13 weeks, creeping up ~0.1 kg/wk
// so the learned-maintenance card has something to suggest.
const checkins = Array.from({ length: 10 }, (_, i) => ({
  date: iso(dayOffset(-92 + i * 9), 8, 30), weight: Math.round((75 + i * 0.13 + Math.sin(i * 1.7) * 0.3) * 20) / 20,
  timing: i % 3 ? 'postworkout' : 'morning',
}))
const FOODS = [
  ['Homemade Muesli Mix', 'tbsp', 4, 128, 3, 20, 4, 2, 'breakfast'],
  ['Meiji milk, no added sugar', 'ml', 250, 160, 9, 12, 8, 0, 'breakfast'],
  ['Banana', 'piece', 1, 105, 1, 27, 0.4, 3, 'breakfast'],
  ['Chicken Veggie Blend - Leg', 'g', 250, 351, 34, 6, 20, 3, 'lunch'],
  ['Jasmine rice, cooked', 'cup', 1, 205, 4, 45, 0.4, 0.6, 'lunch'],
  ['Stir-fried morning glory', 'plate', 1, 140, 4, 8, 10, 4, 'dinner'],
  ['Fried egg', 'egg', 2, 180, 12, 1, 14, 0, 'dinner'],
  ['Sticky rice', 'g', 150, 290, 6, 63, 0.6, 1.5, 'dinner'],
  ['Greek yogurt', 'cup', 1, 190, 18, 9, 9, 0, 'snack'],
  ['Gala apple', 'piece', 1, 95, 0.5, 25, 0.3, 4, 'snack'],
  ['Oreo bar', 'bar', 1, 140, 1.5, 19, 7, 0.5, 'snack'],
]
const entry = (f, date, time, k = 1) => ({
  id: `${date}-${time}-${f[0]}`, date, time, cat: f[8], name: f[0], unit: f[1], serving: f[2] * k,
  kcal: f[3] * k, protein: f[4] * k, carbs: f[5] * k, fat: f[6] * k, fiber: f[7] * k,
  satFat: f[0].includes('Oreo') ? 3.5 * k : f[0].includes('egg') ? 4 * k : f[0].includes('Chicken') ? 5 * k : undefined,
  addedSugar: f[0].includes('Oreo') ? 11 * k : f[0].includes('yogurt') ? 0 : undefined,
})
// Deterministic "random" day totals around 2,100–2,600 kcal.
let seed = 7
const rnd = () => (seed = (seed * 9301 + 49297) % 233280) / 233280
const history = []
for (let n = -95; n <= -1; n++) {
  const date = ymd(dayOffset(n))
  if (rnd() < 0.05) continue // a few unlogged days
  const meals = [entry(FOODS[0], date, '08:10', 1.5), entry(FOODS[1], date, '08:10'), entry(FOODS[2], date, '08:12'),
    entry(FOODS[3], date, '12:40', 1 + Math.round(rnd() * 4) / 4), entry(FOODS[4], date, '12:40', rnd() > 0.5 ? 1.5 : 1),
    entry(FOODS[7], date, '19:10', 1), entry(FOODS[6], date, '19:10'), entry(FOODS[5], date, '19:10')]
  if (rnd() > 0.35) meals.push(entry(FOODS[8], date, '16:05'))
  if (rnd() > 0.5) meals.push(entry(FOODS[10], date, '21:00', rnd() > 0.7 ? 2 : 1))
  if (rnd() > 0.6) meals.push(entry(FOODS[9], date, '15:00'))
  meals.push(entry(FOODS[7], date, '19:15', Math.round(rnd() * 8) / 4)) // seconds of rice: 0–2 servings
  if (rnd() < 0.15) meals.splice(5, 4) // a light day
  history.push({ date, meals })
}
const today = ymd(now)
const todayMeals = [
  entry(FOODS[0], today, '08:10'), entry(FOODS[1], today, '08:10'), entry(FOODS[2], today, '08:12'),
  entry(FOODS[3], today, '12:40'), entry(FOODS[4], today, '12:40'),
  entry(FOODS[8], today, '16:05'), entry(FOODS[10], today, '16:20'),
]
const foodLibrary = FOODS.map(f => ({ name: f[0], unit: f[1], serving: f[2], kcal: f[3], protein: f[4], carbs: f[5], fat: f[6], fiber: f[7] }))
  .concat(Array.from({ length: 410 }, (_, i) => ({ name: `Food ${i}`, unit: 'g', serving: 100, kcal: 100, protein: 1, carbs: 1, fat: 1, fiber: 0 })))
const photos = params.has('photos') ? [
  { id: 'p1', status: 'pending', taken_at: iso(now, 12, 35), expires_at: iso(dayOffset(6), 12, 0), url: '' },
  { id: 'p2', status: 'logged', taken_at: iso(dayOffset(-1), 19, 2), expires_at: iso(dayOffset(5), 12, 0), url: '' },
] : []

const profile = { id: 'alex', name: 'Alex' }
const session = { user: { email: 'you@example.com' } }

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
