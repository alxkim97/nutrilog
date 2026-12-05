// Desktop v3 pages (Phase 3a, 2026-12-04): Settings and the top of Trends, built
// from the phone's shared pieces (views/settings.js, views/trends.js, goalCalc.js)
// and styled by the phone stylesheet, scoped to `.v3` (see mount.js).
//
// The rest of the desktop (Today, History, Foods, the charts under Trends) is
// still legacy-app.js. The two talk through a few window hooks:
//   legacy → v3: v3RenderSettings, v3RenderTrends (showPage), v3SettingsChanged
//                (settings re-read from the cloud), v3AfterCheckin (weigh-in saved)
//   v3 → legacy: loadSettings, buildRings, buildSidebarRows, render, switchProfile,
//                signOutFromApp, openCheckin (classic-script globals)
//
// Settings are saved with supabase.js saveSettingsPatch, exactly like the phone
// (read-modify-write, freezes preV3 once), then adopted by the cloud store so the
// legacy script's own later saves merge on top of them.
import { saveSettingsPatch } from '../supabase.js'
import { renderSettings, reviewWith } from '../views/settings.js'
import { maintCardHtml, bindMaintCard, learnedFor } from '../views/trends.js'
import { goalFor, macroOrder } from '../nutrition.js'
import { greeting, heroHtml, macroCardHtml, capsHtml } from '../views/today.js'
import { renderQuickAdd } from '../views/quickAdd.js'
import { goalTypeOf, goalOffset, weeklyChange, weighIns } from '../goalCalc.js'
import { escapeHtml, fmtNum, todayStr, addDays, sumMacros, toast } from '../helpers.js'
import { NutriCloud } from './cloudStore.js'

const hooks = { openClaudeLog: () => {}, banner: null }

const settingsNow = () => NutriCloud.get('nutrilog_settings') || {}
const checkinsNow = () => NutriCloud.get('nutrilog_checkins') || []
const isActive = page => document.getElementById('page-' + page)?.classList.contains('active')

// Every logged day → its totals (the desktop keeps all days in memory).
function totalsMap() {
  const days = NutriCloud.get('nutrilog_history') || {}
  const map = new Map()
  for (const [date, list] of Object.entries(days)) if (Array.isArray(list) && list.length) map.set(date, sumMacros(list))
  return map
}

async function saveSettings(patch) {
  const pid = NutriCloud.profileId
  const next = await saveSettingsPatch(pid, patch)
  await NutriCloud.adoptSettings(pid, next)
  await window.loadSettings?.()
  window.buildRings?.(); window.buildSidebarRows?.(); window.render?.()
  refreshVisible()
}

function refreshVisible() {
  queueToday()
  if (isActive('settings')) renderSettingsPage()
  if (isActive('analysis')) renderTrendsTop()
}

/* ─────────────────────────── Settings ─────────────────────────── */

function renderSettingsPage() {
  const el = document.getElementById('v3Settings')
  if (!el) return
  const pid = NutriCloud.profileId
  const profiles = NutriCloud.profiles
  renderSettings(el, {
    session: { user: NutriCloud.user },
    profiles,
    profile: profiles.find(p => p.id === pid) || { id: pid, name: pid },
    settings: settingsNow(),
    offline: !navigator.onLine,
    onSaveSettings: saveSettings,
    onSwitchProfile: id => window.switchProfile?.(id),
    onSignOut: () => window.signOutFromApp?.(),
    onSignedOut: () => location.reload(),
    onOpenClaudeLog: () => hooks.openClaudeLog(),
    onClaudeAccessChanged: () => hooks.banner?.refresh(),
  })
  fillSettingsSide()
}

// Right-hand column ("On this computer"): static markup in shell.html, values here.
let sideBound = false
function fillSettingsSide() {
  const s = settingsNow()
  const freq = document.getElementById('v3CheckinFreq')
  const time = document.getElementById('v3ReminderTime')
  const last = document.getElementById('v3LastCheckin')
  if (!freq || !time) return
  const f = String(+s.checkinFreq || 7)
  freq.value = [...freq.options].some(o => o.value === f) ? f : '7'
  time.value = s.reminderTime || '20:00'
  const ver = document.getElementById('update-version-label')
  if (ver && !/\d/.test(ver.textContent)) ver.textContent = 'v' + NutriCloud.appVersion // the Electron build fills in its own
  const w = weighIns(checkinsNow()).at(-1)
  if (last) last.textContent = w
    ? `Last: ${fmtDate(w.date)}, ${w.weight} kg. Morning, before eating, 3–4 times a week.`
    : 'Morning, before eating, 3–4 times a week'
  if (sideBound) return
  sideBound = true
  const quick = async (patch, msg) => {
    try { await saveSettings(patch); toast(msg) } catch (e) { toast(e.message || 'Save failed'); fillSettingsSide() }
  }
  freq.onchange = () => quick({ checkinFreq: +freq.value }, 'Check-in frequency saved')
  time.onchange = () => { if (time.value) quick({ reminderTime: time.value }, 'Reminder time saved') }
}

// A weigh-in 0.5 kg+ away from the weight the targets use: offer it, with every
// target it moves, in the review sheet. Never applied on its own.
function afterCheckin(kg) {
  const s = settingsNow()
  const used = +s.weight
  if (!(kg > 0) || (used && Math.abs(kg - used) < 0.5)) { refreshVisible(); return }
  refreshVisible()
  setTimeout(() => reviewWith(s, { weight: Math.round(kg * 10) / 10 }, saveSettings, 'Body weight updated'), 300)
}

/* ─────────────────────────── Trends (top) ─────────────────────────── */

const RANGES = [[4, '4 weeks'], [13, '3 months'], [26, '6 months']]
let weeks = 13

const fmtDate = ymd => new Date(ymd + 'T00:00:00').toLocaleDateString('en-GB', { day: 'numeric', month: 'short' })
const monthPart = dt => `${dt.getDate() <= 10 ? 'early' : dt.getDate() <= 20 ? 'mid' : 'late'} ${dt.toLocaleDateString('en-GB', { month: 'short', year: 'numeric' })}`
const signed = (v, dp = 2) => (v > 0 ? '+' : v < 0 ? '−' : '±') + Math.abs(v).toFixed(dp)

// Monday of the week `ymd` is in.
function weekStart(ymd) {
  const d = new Date(ymd + 'T00:00:00')
  return addDays(ymd, -((d.getDay() + 6) % 7))
}

function renderTrendsTop() {
  const el = document.getElementById('v3TrendsTop')
  if (!el) return
  const s = settingsNow(), cks = checkinsNow(), totals = totalsMap(), today = todayStr()
  el.innerHTML = `
    <div class="tt-head">
      <div class="segmented" role="tablist" aria-label="Range">
        ${RANGES.map(([w, l]) => `<button type="button" data-w="${w}" class="${w === weeks ? 'active' : ''}" aria-selected="${w === weeks}">${l}</button>`).join('')}
      </div>
    </div>
    ${maintCardHtml(totals, cks, s, today)}
    ${projectionHtml(s, cks, totals, today)}
    <div class="tt-grid">
      ${weeklyKcalHtml(s, totals, today)}
      ${weightHtml(s, cks, today)}
    </div>
    ${tilesHtml(s, cks, totals, today)}`
  el.querySelectorAll('[data-w]').forEach(b => { b.onclick = () => { weeks = +b.dataset.w; renderTrendsTop() } })
  bindMaintCard(el, { totals, checkins: cks, settings: s, today, onSaveSettings: saveSettings, rerender: renderTrendsTop })
}

// Where the plan goes: the planned pace, and (when the log can say) the pace the
// learned maintenance implies, since the two may differ (end-Dec re-check).
function projectionHtml(s, cks, totals, today) {
  const goalType = goalTypeOf(s)
  const goalwt = +s.goalwt || null
  const last = weighIns(cks).at(-1)
  const now = last?.weight || +s.weight || null
  if (!now) return ''
  const target = +s.kcalTarget || null
  const planPace = weeklyChange(goalOffset(goalType, s), s)
  const m = learnedFor(totals, cks, s, today)
  const realPace = m && target ? weeklyChange(target - m.kcal, s) : null
  const eta = pace => {
    if (!goalwt || !pace) return null
    const wk = (goalwt - now) / pace
    if (!(wk > 0) || wk > 520) return null
    const at = new Date(); at.setDate(at.getDate() + Math.round(wk * 7))
    return monthPart(at)
  }
  const goalLabel = { build: 'Build', lose: 'Lose', maintain: 'Maintain' }[goalType]
  const row = (k, v, sub) => `<div class="tt-proj-cell"><span>${k}</span><b>${v}</b>${sub ? `<small>${sub}</small>` : ''}</div>`
  const planEta = eta(planPace)
  const realEta = eta(realPace)
  return `
    <section class="card tt-proj">
      <div class="card-head"><span>Where this plan goes</span><span class="muted-sm">${goalLabel}${goalwt ? ` to ${goalwt} kg` : ''}</span></div>
      <div class="tt-proj-row">
        ${row('Now', `${now} kg`, last ? `weigh-in ${fmtDate(last.date)}` : 'from Settings')}
        ${row('Goal', goalwt ? `${goalwt} kg` : '—', goalwt ? `${signed(goalwt - now, 1)} kg to go` : 'set it in Settings')}
        ${row('Plan pace', goalType === 'maintain' ? 'hold' : `${signed(planPace)} kg/wk`, planEta ? `about ${planEta}` : '')}
        ${realPace != null ? row('If maintenance is ≈' + fmtNum(m.kcal), `${signed(realPace)} kg/wk`, realEta ? `about ${realEta}` : `at ${fmtNum(target)} kcal a day`) : ''}
      </div>
      ${m ? `<div class="tt-note">Weight has actually moved ${signed(m.slopeKgWeek)} kg a week since ${fmtDate(m.since)}. Pace = kcal over maintenance × 7 ÷ ${fmtNum(m.perKg)} kcal per kg (Hall 2008).</div>` : ''}
    </section>`
}

// One solid bar per week: average of the logged, finished days; coloured by the
// calorie range (in = purple, under = light purple, over = navy).
function weeklyKcalHtml(s, totals, today) {
  const goal = goalFor(s, 'kcal')
  const first = addDays(weekStart(today), -7 * (weeks - 1))
  const rows = []
  for (let i = 0; i < weeks; i++) {
    const ws = addDays(first, 7 * i)
    let sum = 0, n = 0
    for (let d = 0; d < 7; d++) {
      const day = addDays(ws, d)
      if (day >= today) break
      const t = totals.get(day)
      if (t?.kcal > 0) { sum += t.kcal; n++ }
    }
    rows.push({ ws, avg: n ? sum / n : null, n })
  }
  const vals = rows.map(r => r.avg).filter(v => v != null)
  if (!vals.length) return `<section class="card"><div class="card-head"><span>Weekly average calories</span></div><div class="empty-state">Nothing logged in this range.</div></section>`
  const lo = Math.min(...vals, goal.min ?? Infinity, goal.target ?? Infinity) * 0.85
  const hi = Math.max(...vals, goal.max ?? 0, goal.target ?? 0) * 1.04
  const pos = v => Math.max(4, Math.round(((v - lo) / (hi - lo)) * 100))
  const cls = v => goal.max != null && v > goal.max ? 'over' : goal.min != null && v < goal.min ? 'under' : 'in'
  return `
    <section class="card tt-chart">
      <div class="card-head"><span>Weekly average calories</span><span class="muted-sm">${goal.target != null ? `dashed: target ${fmtNum(goal.target)}` : ''}</span></div>
      <div class="tt-bars" style="--cols:${weeks}">
        ${rows.map(r => r.avg == null ? '<div class="tt-bar empty"></div>'
          : `<div class="tt-bar ${cls(r.avg)}" style="height:${pos(r.avg)}%" title="Week of ${fmtDate(r.ws)}: ${fmtNum(r.avg)} kcal a day (${r.n} day${r.n === 1 ? '' : 's'})">${weeks <= 13 ? `<span>${(r.avg / 1000).toFixed(1)}</span>` : ''}</div>`).join('')}
        ${goal.target != null ? `<div class="tt-target" style="bottom:${pos(goal.target)}%"></div>` : ''}
      </div>
      <div class="tt-axis"><span>week of ${fmtDate(rows[0].ws)}</span><span>week of ${fmtDate(rows.at(-1).ws)}${rows.at(-1).n < 7 ? ` (${rows.at(-1).n} day${rows.at(-1).n === 1 ? '' : 's'})` : ''}</span></div>
      <div class="cal-legend"><span><i class="in"></i>In range</span><span><i class="under"></i>Under</span><span><i class="over"></i>Over</span></div>
    </section>`
}

// Weigh-ins in range as solid bars (latest navy), goal weight noted.
function weightHtml(s, cks, today) {
  const from = addDays(today, -7 * weeks)
  const pts = weighIns(cks).filter(p => p.date >= from)
  const goalwt = +s.goalwt || null
  if (pts.length < 2) {
    return `<section class="card"><div class="card-head"><span>Weight</span>${goalwt ? `<span class="muted-sm">goal ${goalwt} kg</span>` : ''}</div>
      <div class="empty-state">${pts.length ? 'One weigh-in in this range.' : 'No weigh-ins in this range.'} Settings → Weigh in.</div></section>`
  }
  const ws = pts.map(p => p.weight)
  const lo = Math.min(...ws) - 1, hi = Math.max(...ws) + 0.5
  const last = pts.at(-1), firstPt = pts[0]
  const diff = last.weight - firstPt.weight
  return `
    <section class="card tt-chart">
      <div class="card-head"><span>Weight</span>${goalwt ? `<span class="muted-sm">goal ${goalwt} kg</span>` : ''}</div>
      <div class="tt-weight-now"><b>${last.weight} kg</b><span class="tt-chip">${signed(diff, 1)} since ${fmtDate(firstPt.date)}</span></div>
      <div class="tt-bars wt" style="--cols:${pts.length}">
        ${pts.map((p, i) => `<div class="tt-bar ${i === pts.length - 1 ? 'last' : 'wt'}" style="height:${Math.max(4, Math.round(((p.weight - lo) / (hi - lo)) * 100))}%" title="${fmtDate(p.date)}: ${p.weight} kg${p.timing ? ` (${escapeHtml(p.timing)})` : ''}"></div>`).join('')}
      </div>
      <div class="tt-axis"><span>${fmtDate(firstPt.date)} · ${firstPt.weight}</span><span>${fmtDate(last.date)} · ${last.weight}</span></div>
    </section>`
}

function tilesHtml(s, cks, totals, today) {
  const from = addDays(today, -7 * weeks)
  const days = [...totals.entries()].filter(([d, t]) => d >= from && d < today && t.kcal > 0)
  const span = 7 * weeks
  const avgP = days.length ? days.reduce((a, [, t]) => a + t.protein, 0) / days.length : null
  const floor = goalFor(s, 'protein').min ?? goalFor(s, 'protein').target
  const pHit = floor ? days.filter(([, t]) => t.protein >= floor).length : null
  const wIns = weighIns(cks).filter(p => p.date >= from).length
  const label = RANGES.find(([w]) => w === weeks)[1]
  const tile = (k, v) => `<div class="stat-tile"><div class="stat-v">${v}</div><div class="stat-k">${k}</div></div>`
  return `
    <div class="tt-tiles">
      ${tile(`Protein a day, ${label}`, avgP == null ? '—' : `${Math.round(avgP)} g`)}
      ${tile(`Days at protein floor${floor ? ` (${fmtNum(floor)} g)` : ''}`, pHit == null ? '—' : `${pHit} / ${days.length}`)}
      ${tile('Days logged', `${days.length} / ${span}`)}
      ${tile('Weigh-ins', String(wIns))}
    </div>`
}

/* ─────────────────────────── Today (Phase 3b) ─────────────────────────── */
// Top of Today = the phone's calorie block, macro cards and limit meters, drawn
// from the legacy day (window.v3TodayState) after every legacy render(). Right
// panel = the phone's Log food screen in panel mode, saving through the legacy
// day (v3LogEntries: undo/redo + autosave), plus the templates.

let todayQueued = false
function queueToday() {
  // render() can run while legacy-app.js is still being evaluated (its later
  // `let`s not yet initialised): draw once the stack is empty, and only once.
  if (todayQueued) return
  todayQueued = true
  queueMicrotask(() => { todayQueued = false; try { renderToday() } catch (e) { console.warn('v3 Today', e) } })
}

function profileName() {
  const pid = NutriCloud.profileId
  return NutriCloud.profiles.find(p => p.id === pid)?.name || ''
}

let panelSig = ''
function renderToday() {
  const st = window.v3TodayState?.()
  const top = document.getElementById('v3TodayTop')
  if (!st || !top) return
  const s = settingsNow()
  const meals = st.meals || []
  const totals = sumMacros(meals)
  top.innerHTML = `
    ${heroHtml(totals, s, meals.length)}
    <div class="macro-grid">${macroOrder(s).map(k => macroCardHtml(k, totals[k], s)).join('')}</div>
    ${capsHtml(meals, s)}`
  if (isActive('today')) {
    const t = document.getElementById('pageTitle')
    const name = profileName()
    if (t) t.textContent = `${greeting()}${name ? `, ${name}` : ''}`
  }
  // The panel holds what is being typed: rebuild it only when what it lists
  // changed (foods/templates arrived, profile switched) and it isn't in use.
  const panel = document.getElementById('v3LogPanel')
  const sig = [NutriCloud.profileId, st.foodLib.length, Object.keys(st.histIdx).length, st.templates.map(t => t.id + t.name).join(',')].join('|')
  if (panel && sig !== panelSig && !panel.contains(document.activeElement)) {
    panelSig = sig
    renderLogPanel(panel, st)
  }
}

function renderLogPanel(panel, st) {
  const history = Object.entries(st.histIdx).map(([date, meals]) => ({ date, meals: meals || [] }))
  history.push({ date: todayStr(), meals: st.meals })
  panel.innerHTML = '<div id="v3LogBody"></div><div id="v3LogTpl"></div>'
  renderQuickAdd(panel.querySelector('#v3LogBody'), {
    panel: true,
    profile: { id: NutriCloud.profileId },
    foodLibrary: st.foodLib,
    history,
    logFn: async (_pid, _date, entry) => { window.v3LogEntries([entry], `Add "${entry.name}"`); return entry },
    addToLibraryFn: f => window.v3AddToFoodLib?.(f),
    onSaved: () => {},
  })
  const tpl = panel.querySelector('#v3LogTpl')
  if (!st.templates.length) return
  tpl.innerHTML = `
    <h2>Templates</h2>
    <div class="dt-tpls">
      ${st.templates.map((t, i) => {
        const tot = sumMacros(t.meals)
        return `<button type="button" class="dt-tpl ${i === 0 ? 'dark' : ''}" data-id="${escapeHtml(t.id)}">
          <b>${escapeHtml(t.name)}</b><span>${fmtNum(tot.kcal)} kcal · P ${Math.round(tot.protein)}</span></button>`
      }).join('')}
    </div>`
  tpl.querySelectorAll('.dt-tpl').forEach(b => { b.onclick = () => window.v3ApplyTemplate?.(b.dataset.id) })
}

/* ─────────────────────────── mount ─────────────────────────── */

export function mountV3({ openClaudeLog, banner }) {
  hooks.openClaudeLog = openClaudeLog
  hooks.banner = banner
  window.v3RenderToday = queueToday
  window.v3RenderSettings = renderSettingsPage
  window.v3RenderTrends = renderTrendsTop
  window.v3SettingsChanged = refreshVisible
  window.v3AfterCheckin = afterCheckin
  window.addEventListener('online', refreshVisible)
  window.addEventListener('offline', refreshVisible)
}
