import { icon } from '../icons.js'
import { todayStr, addDays, escapeHtml, fmtNum, round1 } from '../helpers.js'
import { MACROS, macroOrder, goalFor, dailyTotals, streak } from '../nutrition.js'
import { learnMaintenance, maintenanceOf } from '../goalCalc.js'
import { reviewMaintenance } from './settings.js'

const RANGES = [7, 30, 90]
let range = 30

// Averages use completed days only (today is still in progress) and only days
// that have entries — an unlogged day is missing data, not a 0-calorie day.
export function renderTrends(container, opts) {
  const { history, todayMeals, settings, checkins, onSaveSettings } = opts
  const totals = dailyTotals(history, todayMeals)
  const today = todayStr()
  const dates = Array.from({ length: range }, (_, i) => addDays(today, i - range))
  const logged = dates.filter(d => totals.has(d))
  const avg = key => logged.length ? logged.reduce((s, d) => s + totals.get(d)[key], 0) / logged.length : 0

  const kcalGoal = goalFor(settings, 'kcal')
  const proteinGoal = goalFor(settings, 'protein')
  const fiberGoal = goalFor(settings, 'fiber')
  const proteinFloor = proteinGoal.min ?? proteinGoal.target
  const fiberFloor = fiberGoal.min ?? fiberGoal.target
  const rate = test => logged.length ? Math.round((logged.filter(d => test(totals.get(d))).length / logged.length) * 100) : 0
  const inRange = t => (kcalGoal.min == null || t.kcal >= kcalGoal.min) && (kcalGoal.max == null || t.kcal <= kcalGoal.max)
  const logStreak = streak(totals, t => t.kcal > 0)
  const proteinStreak = proteinFloor ? streak(totals, t => t.protein >= proteinFloor) : null
  const avgKcal = avg('kcal')
  const diff = kcalGoal.target != null ? Math.round(avgKcal - kcalGoal.target) : null

  container.innerHTML = `
    <header class="top-bar"><h1>Trends</h1></header>
    ${maintCardHtml(totals, checkins, settings, today)}
    <div class="segmented track" id="rangeToggle">
      ${RANGES.map(r => `<button type="button" data-r="${r}" class="${r === range ? 'active' : ''}">${r} days</button>`).join('')}
    </div>
    ${!logged.length ? `<div class="card"><div class="empty-state">No completed days logged in this period.</div></div>` : `
    <section class="dark-block">
      <div class="dark-top">
        <div>
          <div class="dark-k">Average calories, last ${range} days</div>
          <div class="dark-big">${fmtNum(avgKcal)}<small> kcal</small></div>
        </div>
        ${kcalGoal.target != null ? `<div class="dark-side">target<br><b>${fmtNum(kcalGoal.target)}</b></div>` : ''}
      </div>
      <div class="dark-note">${diff == null ? '' : diff === 0 ? 'Right on target. ' : `${fmtNum(Math.abs(diff))} kcal a day ${diff > 0 ? 'above' : 'below'} target. `}Completed days only; days with nothing logged are left out.</div>
      <div class="dark-stats">
        <div><span>Protein</span><b>${Math.round(avg('protein'))} g</b></div>
        <div><span>Days logged</span><b>${logged.length} / ${range}</b></div>
      </div>
    </section>

    <section class="card">
      <div class="card-head"><span>Daily calories</span><span class="muted-sm">${range} days</span></div>
      ${chartHtml(dates, totals, kcalGoal)}
    </section>

    <div class="tile-grid">
      ${tileHtml('flame', 'Logged in a row', `${logStreak} day${logStreak === 1 ? '' : 's'}`, true)}
      ${tileHtml('target', 'Protein in a row', proteinStreak == null ? '—' : `${proteinStreak} day${proteinStreak === 1 ? '' : 's'}`, proteinStreak != null)}
      ${tileHtml('check', 'Calories in range', rate(inRange) + '%', kcalGoal.min != null || kcalGoal.max != null)}
      ${tileHtml('zap', 'Protein goal hit', rate(t => t.protein >= proteinFloor) + '%', proteinFloor != null)}
      ${tileHtml('award', 'Fiber floor met', rate(t => t.fiber >= fiberFloor) + '%', fiberFloor != null)}
      ${tileHtml('clock', 'Days logged', Math.round((logged.length / range) * 100) + '%', true)}
    </div>

    <section class="card">
      <div class="card-head"><span>Average vs target</span></div>
      ${['kcal', ...macroOrder(settings)].map(k => avgRowHtml(k, avg(k), goalFor(settings, k))).join('')}
    </section>

    <h2>Most logged</h2>
    <section class="card list">${topFoodsHtml(history, dates)}</section>
    `}
  `
  container.querySelectorAll('#rangeToggle button').forEach(b => {
    b.onclick = () => { range = Number(b.dataset.r); renderTrends(container, opts) }
  })
  bindMaintCard(container, { totals, checkins, settings, today, onSaveSettings, rerender: () => renderTrends(container, opts) })
}

// Use → the Settings review sheet; Keep → remembered (see maintCardHtml).
// Shared with the desktop Trends page (src/desktop/v3.js).
export function bindMaintCard(container, { totals, checkins, settings, today, onSaveSettings, rerender }) {
  const use = container.querySelector('#maintUse')
  if (use) use.onclick = () => reviewMaintenance(settings, learnedFor(totals, checkins, settings, today), onSaveSettings)
  const keep = container.querySelector('#maintKeep')
  if (keep) keep.onclick = () => {
    try { localStorage.setItem(KEPT_KEY, keep.dataset.learned) } catch { /* asked again next time */ }
    rerender()
  }
}

// Solid bars: in range purple, under light purple, over navy (History's colours).
function chartHtml(dates, totals, goal) {
  const W = 320, H = 150
  const vals = dates.map(d => totals.get(d)?.kcal || 0)
  const scale = Math.max(goal.max || 0, (goal.target || 0) * 1.15, ...vals, 1)
  const bw = W / dates.length
  const gap = dates.length > 40 ? 0.2 : 0.18
  const y = v => H - (v / scale) * H
  const bars = vals.map((v, i) => {
    if (!v) return ''
    const cls = goal.max != null && v > goal.max ? 'over' : goal.min != null && v < goal.min ? 'under' : 'in'
    return `<rect class="cbar ${cls}" x="${(i * bw + bw * gap / 2).toFixed(1)}" y="${y(v).toFixed(1)}" width="${(bw * (1 - gap)).toFixed(1)}" height="${(H - y(v)).toFixed(1)}" rx="${Math.min(4, bw * 0.25).toFixed(1)}"><title>${dates[i]}: ${fmtNum(v)} kcal</title></rect>`
  }).join('')
  const target = goal.target != null ? `<line class="ctarget" x1="0" x2="${W}" y1="${y(goal.target).toFixed(1)}" y2="${y(goal.target).toFixed(1)}"/>` : ''
  const fmt = d => new Date(d + 'T00:00:00').toLocaleDateString('en-GB', { day: 'numeric', month: 'short' })
  return `
    <svg class="chart" viewBox="0 0 ${W} ${H}" preserveAspectRatio="none" role="img" aria-label="Daily calories">${bars}${target}</svg>
    <div class="chart-axis"><span>${fmt(dates[0])}</span><span>${goal.target != null ? `Dashed: target ${fmtNum(goal.target)}` : ''}</span><span>${fmt(dates[dates.length - 1])}</span></div>
    <div class="cal-legend"><span><i class="in"></i>In range</span><span><i class="under"></i>Under</span><span><i class="over"></i>Over</span></div>`
}

function avgRowHtml(key, value, goal) {
  const d = MACROS[key]
  const pct = goal.target ? Math.min(100, (value / goal.target) * 100) : 0
  const over = goal.max != null && value > goal.max
  return `
    <div class="bar-row">
      <div class="bar-row-top"><span class="bar-label"><i style="background:${d.color}"></i>${d.label}</span>
        <span class="bar-nums">${key === 'kcal' ? fmtNum(value) : round1(value) + d.unit}${goal.target != null ? ` / ${key === 'kcal' ? fmtNum(goal.target) : round1(goal.target) + d.unit}` : ''}</span></div>
      <div class="bar"><div style="width:${pct}%;background:${over ? 'var(--over)' : d.color}"></div></div>
    </div>`
}

function tileHtml(ic, label, value, enabled) {
  return `<div class="stat-tile">
    <span class="stat-ico">${icon(ic, 16)}</span>
    <div class="stat-v">${enabled ? value : '—'}</div>
    <div class="stat-k">${label}</div>
  </div>`
}

function topFoodsHtml(history, dates) {
  const inRange = new Set(dates)
  const counts = new Map()
  for (const day of history) {
    if (!inRange.has(day.date)) continue
    for (const m of day.meals || []) {
      if (!m.name) continue
      const c = counts.get(m.name) || { n: 0, kcal: 0 }
      c.n++; c.kcal += Number(m.kcal) || 0
      counts.set(m.name, c)
    }
  }
  const top = [...counts.entries()].sort((a, b) => b[1].n - a[1].n).slice(0, 8)
  if (!top.length) return '<div class="empty-state">Nothing logged in this period.</div>'
  return top.map(([name, c], i) => `
    <div class="meal-row static">
      <span class="rank">${i + 1}</span>
      <div class="meal-main"><div class="meal-name">${escapeHtml(name)}</div><div class="meal-sub">${fmtNum(c.kcal / c.n)} kcal avg</div></div>
      <div class="meal-right"><div class="meal-kcal">×${c.n}</div></div>
    </div>`).join('')
}

/* ── learned maintenance (Hall & Chow 2011; goalCalc.js learnMaintenance) ── */

const KEPT_KEY = 'nutrilog_maint_kept' // the learned value the user chose to keep the plan over
export const learnedFor = (totals, checkins, settings, today) =>
  learnMaintenance(totals, checkins, { today, bodyfat: settings.bodyfat })

// A suggestion only: Use opens the Settings review sheet, Keep hides the
// buttons until the learned value moves 50+ kcal from the one kept.
export function maintCardHtml(totals, checkins, settings, today) {
  const m = learnedFor(totals, checkins, settings, today)
  if (!m) return ''
  const plan = maintenanceOf(settings)
  const diff = m.kcal - plan
  let kept = null
  try { kept = Number(localStorage.getItem(KEPT_KEY)) || null } catch { /* none */ }
  const matches = Math.abs(diff) < 50
  const wasKept = kept != null && Math.abs(kept - m.kcal) < 50
  const since = new Date(m.since + 'T00:00:00').toLocaleDateString('en-GB', { day: 'numeric', month: 'short' })
  const slope = Math.abs(m.slopeKgWeek) < 0.005 ? 'held steady' : `moved ${m.slopeKgWeek > 0 ? '+' : '−'}${Math.abs(m.slopeKgWeek).toFixed(2)} kg a week`
  return `
    <section class="dark-block maint-card">
      <div class="dark-top">
        <div>
          <div class="dark-k">Maintenance, learned from your log</div>
          <div class="dark-big">≈${fmtNum(m.kcal)}<small> kcal</small></div>
        </div>
        <div class="dark-side">plan uses<br><b>${fmtNum(plan)}</b></div>
      </div>
      <div class="dark-note">Since ${since} you logged ${fmtNum(m.avgKcal)} a day (${m.days} of ${m.span} days) and your weight trend ${slope}.
        ${m.weighIns} weigh-ins${m.mixedTiming ? ' at mixed times, so treat this as rough' : ''}.${m.lowDays ? ` ${m.lowDays} logged day${m.lowDays === 1 ? '' : 's'} under 1,200 kcal may be part-logged.` : ''}</div>
      ${matches ? `<div class="maint-status">Matches your plan.</div>`
        : wasKept ? `<div class="maint-status">You kept ${fmtNum(plan)}. Asked again if this moves 50+ kcal.</div>`
        : `<div class="maint-actions">
            <button type="button" class="maint-use" id="maintUse">Use ${fmtNum(m.kcal)}</button>
            <button type="button" class="maint-keep" id="maintKeep" data-learned="${m.kcal}">Keep ${fmtNum(plan)}</button>
          </div>`}
    </section>`
}
