import { MEAL_CATEGORIES, MEAL_ICON } from '../categories.js'
import { icon } from '../icons.js'
import { deleteEntry, updateEntry } from '../mealOps.js'
import { addDays, confirmDialog, dateHeaderLabel, escapeHtml, fmtNum, round1, sumMacros, toast, todayStr } from '../helpers.js'
import { goalFor } from '../nutrition.js'
import { enableSwipeRows } from '../swipe.js'
import { openEditSheet } from './editEntry.js'

// Kept across re-renders within the session.
let query = ''
let page = 0       // 0 = the 5 weeks ending this week, 1 = the 5 before, ...
let selDate = null // day open under the calendar

const WEEKDAYS = ['M', 'T', 'W', 'T', 'F', 'S', 'S']
const SPAN = 35 // five Monday-to-Sunday weeks

const shortDay = d => new Date(d + 'T00:00:00').toLocaleDateString('en-GB', { day: 'numeric', month: 'short' })
const longDay = d => new Date(d + 'T00:00:00').toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'short' })
// Sunday closing the week `date` falls in.
const weekEnd = date => addDays(date, (7 - new Date(date + 'T00:00:00').getDay()) % 7)

// History = five weeks of solid day blocks (in range purple, under light
// purple, over navy), measured against the range in Settings today. Tap a
// day to open its totals and entries below. Searching swaps the calendar for
// every matching day across the whole log.
export function renderHistory(container, { history, todayMeals = [], settings, profile, onChanged }) {
  const today = todayStr()
  const byDate = new Map()
  for (const day of history) if (day.meals?.length) byDate.set(day.date, day.meals)
  if (todayMeals.length) byDate.set(today, todayMeals) // history can lag behind today
  const dates = [...byDate.keys()].sort()
  const firstDate = dates[0] || today
  const lastEnd = weekEnd(today)
  const maxPage = Math.max(0, Math.ceil((Math.round((new Date(lastEnd) - new Date(firstDate)) / 864e5) + 1) / SPAN) - 1)
  page = Math.min(page, maxPage)
  if (!selDate || !byDate.has(selDate)) selDate = byDate.has(today) ? today : dates[dates.length - 1] || today

  container.innerHTML = `
    <header class="top-bar"><h1>History</h1></header>
    <div class="search-field">${icon('search', 18)}<input id="historySearch" type="search" placeholder="Search past meals" value="${escapeHtml(query)}" autocomplete="off" /></div>
    <div id="historyBody"></div>
  `
  container.querySelector('#historySearch').oninput = e => { query = e.target.value; draw() }
  draw()

  function draw() {
    const body = container.querySelector('#historyBody')
    const q = query.trim().toLowerCase()
    let shown // [{ date, meals }] the rows on screen, for the swipe handlers
    if (q) {
      shown = dates.slice().reverse()
        .map(date => ({ date, meals: byDate.get(date).filter(m => m.name?.toLowerCase().includes(q)) }))
        .filter(d => d.meals.length)
      body.innerHTML = shown.length
        ? shown.map(d => `<h2 class="day-title">${escapeHtml(dateHeaderLabel(d.date))}</h2>${dayMealsHtml(d.date, d.meals)}`).join('')
        : '<div class="empty-state">No meals match your search.</div>'
    } else {
      const meals = byDate.get(selDate) || []
      shown = [{ date: selDate, meals }]
      body.innerHTML = `
        ${calendarHtml(addDays(lastEnd, -page * SPAN), byDate, settings, today, page, maxPage)}
        <div class="section-row day-head">
          <h2>${escapeHtml(longDay(selDate))}</h2>
          <span class="muted-sm">${meals.length} ${meals.length === 1 ? 'entry' : 'entries'}</span>
        </div>
        ${meals.length ? `${totalsHtml(meals, settings)}${dayMealsHtml(selDate, meals)}` : '<div class="card"><div class="empty-state">Nothing logged this day.</div></div>'}
      `
      body.querySelector('#olderMonth')?.addEventListener('click', () => { if (page < maxPage) { page++; draw() } })
      body.querySelector('#newerMonth')?.addEventListener('click', () => { if (page > 0) { page--; draw() } })
      body.querySelectorAll('.cal-day[data-date]').forEach(b => {
        b.onclick = () => { selDate = b.dataset.date; draw() }
      })
    }

    const mealsOf = new Map(shown.map(d => [d.date, d.meals]))
    body.querySelectorAll('.swipe-action').forEach(btn => {
      btn.onclick = async () => {
        const date = btn.dataset.date
        const meal = mealsOf.get(date)?.[Number(btn.dataset.i)]
        if (!meal) return
        if (btn.dataset.act === 'edit') {
          openEditSheet(meal, {
            onSave: async (updated) => {
              await updateEntry(profile.id, date, meal, updated)
              toast('Updated')
              onChanged()
            },
          })
          return
        }
        if (!(await confirmDialog(`Delete "${meal.name}"?`))) return
        try {
          await deleteEntry(profile.id, date, meal)
          toast('Deleted')
          onChanged()
        } catch (e) {
          toast(e.message || 'Failed to delete')
        }
      }
    })
    enableSwipeRows(body)
  }
}

function dayState(kcal, goal) {
  if (goal.max != null && kcal > goal.max) return 'over'
  if (goal.min != null && kcal < goal.min) return 'under'
  return 'in'
}

// Five full weeks ending on `end` (a Sunday), Monday first.
function calendarHtml(end, byDate, settings, today, page, maxPage) {
  const goal = goalFor(settings, 'kcal')
  const start = addDays(end, -(SPAN - 1))
  const cells = []
  for (let i = 0; i < SPAN; i++) {
    const date = addDays(start, i)
    const day = Number(date.slice(8))
    const meals = byDate.get(date)
    const kcal = meals ? sumMacros(meals).kcal : 0
    const st = date > today ? 'future' : date === today ? 'today' : !meals ? 'empty' : dayState(kcal, goal)
    const sel = date === selDate ? ' sel' : ''
    const label = `${date}: ${meals ? fmtNum(kcal) + ' kcal' : 'nothing logged'}`
    cells.push(meals
      ? `<button type="button" class="cal-day ${st}${sel}" data-date="${date}" aria-label="${label}" aria-pressed="${!!sel}"><b>${day}</b><span>${(kcal / 1000).toFixed(1)}k</span></button>`
      : `<span class="cal-day ${st}${sel}" aria-label="${label}"><b>${day}</b></span>`)
  }
  const range = goal.min != null && goal.max != null ? `${fmtNum(goal.min)}–${fmtNum(goal.max)}` : ''
  return `
    <section class="card cal">
      <div class="month-nav">
        <button class="icon-btn" id="olderMonth" type="button" ${page >= maxPage ? 'disabled' : ''} aria-label="Older weeks"><span class="flip">${icon('chevronRight', 18)}</span></button>
        <div class="month-label">${escapeHtml(`${shortDay(start)} – ${shortDay(end)}`)}</div>
        <button class="icon-btn" id="newerMonth" type="button" ${page <= 0 ? 'disabled' : ''} aria-label="Newer weeks">${icon('chevronRight', 18)}</button>
      </div>
      <div class="cal-grid cal-wd">${WEEKDAYS.map(d => `<span>${d}</span>`).join('')}</div>
      <div class="cal-grid">${cells.join('')}</div>
      <div class="cal-legend">
        <span><i class="in"></i>In range</span><span><i class="under"></i>Under</span><span><i class="over"></i>Over</span>
        ${range ? `<span class="muted-sm">${range} kcal</span>` : ''}
      </div>
    </section>`
}

export function totalsHtml(meals, settings) {
  const t = sumMacros(meals)
  const st = dayState(t.kcal, goalFor(settings, 'kcal'))
  const tile = (label, val, cls = '') => `<div class="tot ${cls}"><span>${label}</span><b>${val}</b></div>`
  return `<div class="tot-grid">
    ${tile('kcal', fmtNum(t.kcal), `kcal ${st}`)}
    ${tile('Protein', Math.round(t.protein), 'p')}
    ${tile('Carbs', Math.round(t.carbs), 'c')}
    ${tile('Fat', Math.round(t.fat), 'f')}
    ${tile('Fiber', Math.round(t.fiber), 'fi')}
  </div>`
}

// One card per meal, rows swipe to Edit/Delete. data-date + data-i (index into
// this day's meals array) tell the handler which entry a tap belongs to.
function dayMealsHtml(date, meals) {
  return MEAL_CATEGORIES.map(c => {
    const rows = meals.map((m, i) => ({ m, i })).filter(({ m }) => (MEAL_ICON[m.cat] ? m.cat : 'snack') === c.id)
    if (!rows.length) return ''
    const kcal = rows.reduce((s, { m }) => s + (Number(m.kcal) || 0), 0)
    return `
      <section class="meal-card cat-${c.id}">
        <div class="meal-card-head">
          <span class="meal-badge">${icon(c.icon, 18)}</span>
          <div class="meal-card-title">${c.label}</div>
          <span class="meal-card-kcal">${fmtNum(kcal)}<small> kcal</small></span>
        </div>
        ${rows.map(({ m, i }) => `
          <div class="swipe-row">
            <div class="swipe-actions">
              <button type="button" class="swipe-action edit" data-date="${date}" data-i="${i}" data-act="edit">${icon('pen', 16)}<span>Edit</span></button>
              <button type="button" class="swipe-action delete" data-date="${date}" data-i="${i}" data-act="delete">${icon('x', 16)}<span>Delete</span></button>
            </div>
            <div class="swipe-front meal-row">
              <div class="meal-main">
                <div class="meal-name">${escapeHtml(m.name)}</div>
                <div class="meal-sub">${escapeHtml(`${round1(m.serving)} ${m.unit || ''}`.trim())} · ${escapeHtml(m.time || '')}</div>
              </div>
              <div class="meal-right"><div class="meal-kcal">${fmtNum(m.kcal)}</div></div>
            </div>
          </div>`).join('')}
      </section>`
  }).join('')
}
