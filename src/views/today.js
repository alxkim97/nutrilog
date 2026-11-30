import { MEAL_CATEGORIES, MEAL_ICON, guessCategory } from '../categories.js'
import { logEntry, deleteEntry, updateEntry } from '../mealOps.js'
import { icon } from '../icons.js'
import { todayStr, nowTime, addDays, longDateLabel, confirmDialog, toast, escapeHtml, fmtNum, round1, sumMacros } from '../helpers.js'
import { MACROS, macroOrder, goalFor, macroStatus, ringSvg, dailyTotals, streak, frequentFoods } from '../nutrition.js'
import { enableSwipeRows } from '../swipe.js'
import { openEditSheet } from './editEntry.js'
import { photoInboxHtml, bindPhotoInbox } from './photoInbox.js'

// "By meal" (grouped, current default) vs "By time" (flat, like desktop) —
// a per-device preference, not per-profile, since it's just a viewing choice.
const SORT_KEY = 'nutrilog_today_sort'
function readSortMode() {
  try { return localStorage.getItem(SORT_KEY) === 'time' ? 'time' : 'meal' } catch { return 'meal' }
}
function writeSortMode(mode) {
  try { localStorage.setItem(SORT_KEY, mode) } catch { /* preference lost this session only */ }
}

export function renderToday(container, opts) {
  const { profile, profiles, settings, todayMeals, history, photos = [], offline, foodLibrary = [], onChanged, onAdd, onOpenSettings } = opts
  const totals = sumMacros(todayMeals)
  const frequent = frequentFoods(history)
  const byDate = dailyTotals(history, todayMeals)
  const sortMode = readSortMode()

  container.innerHTML = `
    <header class="top-bar">
      <div>
        <div class="eyebrow">${escapeHtml(longDateLabel())}</div>
        <h1>Today</h1>
      </div>
      ${profiles.length > 1 ? `<button class="profile-chip" id="profileChip" type="button">${icon('user', 14)}<span>${escapeHtml(profile.name)}</span></button>` : ''}
    </header>
    ${offline ? `<div class="offline-banner">${icon('cloudOff', 16)}<span>Offline — showing your last synced data</span></div>` : ''}
    ${heroHtml(totals, settings, todayMeals.length)}
    <div class="macro-grid">${macroOrder(settings).map(k => macroTileHtml(k, totals[k], settings)).join('')}</div>
    ${photoInboxHtml(photos, { offline })}
    ${frequent.length ? `
      <h2>Quick log</h2>
      <div class="chip-scroll" id="quickChips">
        ${frequent.map((f, i) => `
          <button class="food-chip" type="button" data-i="${i}">
            <span class="food-chip-name">${escapeHtml(f.name)}</span>
            <span class="food-chip-kcal">${fmtNum(f.latest.kcal)} kcal</span>
          </button>`).join('')}
      </div>` : ''}
    <h2>This week</h2>
    ${weekHtml(byDate, settings)}
    ${todayMeals.length ? `
    <div class="section-row">
      <h2>Logged today</h2>
      <div class="segmented sm" id="sortToggle" role="tablist">
        <button type="button" role="tab" data-sort="meal" aria-selected="${sortMode === 'meal'}" class="${sortMode === 'meal' ? 'active' : ''}">By meal</button>
        <button type="button" role="tab" data-sort="time" aria-selected="${sortMode === 'time'}" class="${sortMode === 'time' ? 'active' : ''}">By time</button>
      </div>
    </div>` : '<h2>Logged today</h2>'}
    ${mealsHtml(todayMeals, sortMode)}
  `

  container.querySelector('#profileChip')?.addEventListener('click', onOpenSettings)
  container.querySelector('#emptyAdd')?.addEventListener('click', onAdd)
  const entriesById = new Map([...todayMeals, ...history.flatMap(d => d.meals)].map(e => [e.id, e]))
  bindPhotoInbox(container, { profile, photos, entriesById, foodLibrary, offline, onChanged })
  container.querySelectorAll('#sortToggle button').forEach(btn => {
    btn.onclick = () => {
      if (btn.dataset.sort === sortMode) return
      writeSortMode(btn.dataset.sort)
      renderToday(container, opts)
    }
  })

  container.querySelectorAll('#quickChips .food-chip').forEach(chip => {
    chip.onclick = async () => {
      if (chip.disabled) return
      chip.disabled = true
      const base = frequent[Number(chip.dataset.i)].latest
      const date = todayStr()
      const entry = { ...base, date, time: nowTime(), cat: guessCategory() }
      try {
        await logEntry(profile.id, date, entry)
        toast(`Logged ${entry.name}`)
        onChanged()
      } catch (e) {
        toast(e.message || 'Failed to log')
        chip.disabled = false
      }
    }
  })

  container.querySelectorAll('.swipe-action').forEach(btn => {
    btn.onclick = async () => {
      const meal = todayMeals[Number(btn.dataset.i)]
      if (btn.dataset.act === 'edit') {
        openEditSheet(meal, {
          onSave: async (updated) => {
            await updateEntry(profile.id, todayStr(), meal, updated)
            toast('Updated')
            onChanged()
          },
        })
        return
      }
      if (!(await confirmDialog(`Delete "${meal.name}"?`))) return
      try {
        await deleteEntry(profile.id, todayStr(), meal)
        toast('Deleted')
        onChanged()
      } catch (e) {
        toast(e.message || 'Failed to delete')
      }
    }
  })
  enableSwipeRows(container)
}

function heroHtml(totals, settings, count) {
  const goal = goalFor(settings, 'kcal')
  const target = goal.target
  const st = macroStatus(totals.kcal, goal, ' kcal')
  const pct = target ? totals.kcal / target : 0
  const remaining = target != null ? Math.round(target - totals.kcal) : null
  const range = goal.min != null && goal.max != null ? `${fmtNum(goal.min)}–${fmtNum(goal.max)}` : '—'
  return `
    <section class="card hero" aria-label="Calories today">
      <div class="hero-ring">
        ${ringSvg(pct, { size: 132, stroke: 12, color: 'var(--mk)', over: st.state === 'over' })}
        <div class="hero-ring-label">
          <div class="hero-kcal">${fmtNum(totals.kcal)}</div>
          <div class="hero-of">${target != null ? `of ${fmtNum(target)} kcal` : 'kcal'}</div>
        </div>
      </div>
      <div class="hero-side">
        <div class="hero-stat">
          <div class="k">${remaining != null && remaining < 0 ? 'Over target' : 'Remaining'}</div>
          <div class="v ${st.state}">${remaining != null ? fmtNum(Math.abs(remaining)) : '—'}</div>
        </div>
        <div class="hero-stat"><div class="k">Target range</div><div class="v sm">${range}</div></div>
        <div class="hero-stat"><div class="k">Entries</div><div class="v sm">${count}</div></div>
      </div>
    </section>`
}

function macroTileHtml(key, consumed, settings) {
  const d = MACROS[key]
  const goal = goalFor(settings, key)
  const st = macroStatus(consumed, goal, d.unit)
  const pct = goal.target ? consumed / goal.target : 0
  return `
    <div class="macro-tile">
      <div class="macro-ring">
        ${ringSvg(pct, { size: 46, stroke: 5, color: d.color, over: st.state === 'over' })}
        <span>${goal.target ? Math.min(999, Math.round(pct * 100)) + '%' : ''}</span>
      </div>
      <div class="macro-info">
        <div class="macro-label"><i style="background:${d.color}"></i>${d.label}</div>
        <div class="macro-val">${round1(consumed)}<small>${goal.target != null ? ` / ${round1(goal.target)}${d.unit}` : d.unit}</small></div>
        <div class="macro-status ${st.state}">${escapeHtml(st.text)}</div>
      </div>
    </div>`
}

function weekHtml(byDate, settings) {
  const today = todayStr()
  const goal = goalFor(settings, 'kcal')
  const days = Array.from({ length: 7 }, (_, i) => addDays(today, i - 6))
  const vals = days.map(d => byDate.get(d)?.kcal || 0)
  const scale = Math.max(goal.max || 0, (goal.target || 0) * 1.15, ...vals, 1)
  const proteinGoal = goalFor(settings, 'protein')
  const proteinFloor = proteinGoal.min ?? proteinGoal.target
  const logStreak = streak(byDate, t => t.kcal > 0)
  const proteinStreak = proteinFloor ? streak(byDate, t => t.protein >= proteinFloor) : 0
  const bars = days.map((d, i) => {
    const v = vals[i]
    let cls = 'empty'
    if (v > 0) cls = d === today ? 'today' : (goal.max != null && v > goal.max) ? 'over' : (goal.min != null && v < goal.min) ? 'under' : 'ok'
    return `<div class="wbar" title="${d}: ${fmtNum(v)} kcal"><div class="wbar-fill ${cls}" style="height:${(v / scale) * 100}%"></div></div>`
  }).join('')
  const labels = days.map(d => `<span class="${d === today ? 'is-today' : ''}">${new Date(d + 'T00:00:00').toLocaleDateString('en-GB', { weekday: 'narrow' })}</span>`).join('')
  return `
    <section class="card week">
      <div class="week-plot">
        ${goal.target ? `<div class="week-target" style="bottom:${(goal.target / scale) * 100}%"><span>${fmtNum(goal.target)}</span></div>` : ''}
        ${bars}
      </div>
      <div class="week-days">${labels}</div>
      <div class="streak-row">
        <div class="streak-item">
          <div class="streak-icon${logStreak ? '' : ' idle'}">${icon('flame', 22)}</div>
          <div><div class="streak-value">${logStreak}</div><div class="streak-label">day${logStreak === 1 ? '' : 's'} logged in a row</div></div>
        </div>
        ${proteinFloor ? `
        <div class="streak-item">
          <div class="streak-icon${proteinStreak ? '' : ' idle'}">${icon('target', 22)}</div>
          <div><div class="streak-value">${proteinStreak}</div><div class="streak-label">day${proteinStreak === 1 ? '' : 's'} hitting protein</div></div>
        </div>` : ''}
      </div>
    </section>`
}

function mealsHtml(meals, sortMode) {
  if (!meals.length) {
    return `<div class="card empty-card">
      <div class="empty-state">Nothing logged yet today.</div>
      <button class="btn" id="emptyAdd" type="button">${icon('plus', 18)} Log food</button>
    </div>`
  }
  if (sortMode === 'time') return mealsByTimeHtml(meals)
  return MEAL_CATEGORIES.map(c => {
    const rows = meals.map((m, i) => ({ m, i })).filter(({ m }) => (m.cat || 'snack') === c.id)
    if (!rows.length) return ''
    const kcal = rows.reduce((s, { m }) => s + (Number(m.kcal) || 0), 0)
    return `
      <div class="meal-group cat-${c.id}">
        <div class="meal-group-head"><span class="meal-group-ico">${icon(c.icon, 15)}</span>${c.label}<span class="meal-group-kcal">${fmtNum(kcal)} kcal</span></div>
        <div class="card list">
          ${rows.map(({ m, i }) => swipeRowHtml(m, i)).join('')}
        </div>
      </div>`
  }).join('')
}

// Front content shared by both layouts: swiping (or tapping) reveals the
// Edit/Delete buttons behind it. data-i points at the entry's index in the
// original `meals` array, which the handlers in renderToday read from —
// stable regardless of how this row is grouped or sorted on screen.
function swipeRowHtml(m, i, { showIco = false } = {}) {
  const cat = MEAL_ICON[m.cat] ? m.cat : 'snack'
  return `
    <div class="swipe-row">
      <div class="swipe-actions">
        <button type="button" class="swipe-action edit" data-i="${i}" data-act="edit">${icon('pen', 16)}<span>Edit</span></button>
        <button type="button" class="swipe-action delete" data-i="${i}" data-act="delete">${icon('x', 16)}<span>Delete</span></button>
      </div>
      <div class="swipe-front meal-row ${showIco ? `cat-${cat}` : ''}">
        ${showIco ? `<span class="meal-ico">${icon(MEAL_ICON[m.cat] || 'snack', 15)}</span>` : ''}
        <div class="meal-main">
          <div class="meal-name">${escapeHtml(m.name)}</div>
          <div class="meal-sub">${escapeHtml(`${round1(m.serving)} ${m.unit || ''}`.trim())} · ${escapeHtml(m.time || '')}</div>
        </div>
        <div class="meal-right">
          <div class="meal-kcal">${fmtNum(m.kcal)}</div>
          <div class="meal-macros">P${Math.round(m.protein || 0)} · C${Math.round(m.carbs || 0)} · F${Math.round(m.fat || 0)}</div>
        </div>
      </div>
    </div>`
}

// Flat, time-ordered list (like the desktop table) — one card, every entry in
// the order it was eaten, with a small coloured icon standing in for the
// group header.
function mealsByTimeHtml(meals) {
  const rows = meals.map((m, i) => ({ m, i })).sort((a, b) => (a.m.time || '').localeCompare(b.m.time || ''))
  return `
    <div class="card list">
      ${rows.map(({ m, i }) => swipeRowHtml(m, i, { showIco: true })).join('')}
    </div>`
}
