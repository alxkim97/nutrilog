import { MEAL_CATEGORIES, MEAL_ICON, MEAL_LABEL, guessCategory } from '../categories.js'
import { logEntry, deleteEntry, updateEntry } from '../mealOps.js'
import { icon } from '../icons.js'
import { todayStr, nowTime, longDateLabel, confirmDialog, toast, escapeHtml, fmtNum, round1, sumMacros } from '../helpers.js'
import { MACROS, macroOrder, goalFor, frequentFoods, capLimits, capTotals } from '../nutrition.js'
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

const HERO_CELLS = 25
const CAP_CELLS = 10

export function greeting(d = new Date()) {
  const h = d.getHours()
  return h < 12 ? 'Good morning' : h < 17 ? 'Good afternoon' : 'Good evening'
}

export function renderToday(container, opts) {
  const { profile, profiles, settings, todayMeals, history, photos = [], offline, foodLibrary = [], onChanged, onAdd, onOpenSettings } = opts
  const totals = sumMacros(todayMeals)
  const frequent = frequentFoods(history)
  const sortMode = readSortMode()
  const name = profile.name || ''

  container.innerHTML = `
    <header class="greet">
      <span class="avatar" aria-hidden="true">${escapeHtml((name[0] || '?').toUpperCase())}</span>
      <div class="greet-text">
        <div class="eyebrow">${escapeHtml(longDateLabel())}</div>
        <h1 class="greet-title">${greeting()}${name ? `, ${escapeHtml(name)}` : ''}</h1>
      </div>
      ${profiles.length > 1 ? `<button class="icon-btn" id="profileChip" type="button" aria-label="Switch profile">${icon('user', 18)}</button>` : ''}
    </header>
    ${offline ? `<div class="offline-banner">${icon('cloudOff', 16)}<span>Offline, showing your last synced data</span></div>` : ''}
    ${heroHtml(totals, settings, todayMeals.length)}
    <div class="macro-grid">${macroOrder(settings).map(k => macroCardHtml(k, totals[k], settings)).join('')}</div>
    ${capsHtml(todayMeals, settings)}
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
    <div class="section-row">
      <h2>Today's meals</h2>
      ${todayMeals.length ? `
      <div class="segmented sm" id="sortToggle" role="tablist">
        <button type="button" role="tab" data-sort="meal" aria-selected="${sortMode === 'meal'}" class="${sortMode === 'meal' ? 'active' : ''}">By meal</button>
        <button type="button" role="tab" data-sort="time" aria-selected="${sortMode === 'time'}" class="${sortMode === 'time' ? 'active' : ''}">By time</button>
      </div>` : ''}
    </div>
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

// Calorie hero: one solid purple block, the day as 25 cells. Past the top of
// the range the block turns navy (the same "over" colour History uses).
export function heroHtml(totals, settings, count) {
  const goal = goalFor(settings, 'kcal')
  const target = goal.target
  const eaten = totals.kcal
  const left = target != null ? Math.round(target - eaten) : null
  const over = goal.max != null ? eaten > goal.max : left != null && left < 0
  const filled = target ? Math.min(HERO_CELLS, Math.round((eaten / target) * HERO_CELLS)) : 0
  const cells = Array.from({ length: HERO_CELLS }, (_, i) => `<i class="${i < filled ? 'on' : ''}"></i>`).join('')
  const range = goal.min != null && goal.max != null ? `Aim for ${fmtNum(goal.min)}–${fmtNum(goal.max)}` : 'No range set'
  return `
    <section class="hero ${over ? 'over' : ''}" aria-label="Calories today">
      <div class="hero-top">
        <div class="hero-main">
          <div class="hero-k">${left != null && left < 0 ? 'Calories over' : 'Calories left'}</div>
          <div class="hero-big">${left != null ? fmtNum(Math.abs(left)) : fmtNum(eaten)}</div>
        </div>
        <div class="hero-side">
          <span>Eaten <b>${fmtNum(eaten)}</b></span>
          <span>Target <b>${target != null ? fmtNum(target) : '—'}</b></span>
        </div>
      </div>
      <div class="hero-cells" aria-hidden="true">${cells}</div>
      <div class="hero-foot">${range} · ${count} ${count === 1 ? 'entry' : 'entries'}</div>
    </section>`
}

export function macroCardHtml(key, consumed, settings) {
  const d = MACROS[key]
  const goal = goalFor(settings, key)
  const pct = goal.target ? Math.min(100, (consumed / goal.target) * 100) : 0
  const g = v => Math.round(v)
  let note = '', cls = ''
  if (goal.max != null && consumed > goal.max) { note = `${g(consumed - goal.max)} g over max`; cls = 'over' }
  else if (goal.target != null) {
    const left = g(goal.target - consumed)
    if (left > 0) note = `${left} g to go`
    else { note = 'Target met'; cls = 'ok' }
    if (key === 'protein' && goal.min != null && consumed < goal.min) note += ` · floor ${g(goal.min)}`
  }
  return `
    <div class="macro-card">
      <div class="macro-label"><i style="background:${d.color}"></i>${d.label}</div>
      <div class="macro-val">${g(consumed)}<small>${goal.target != null ? ` / ${g(goal.target)} g` : ' g'}</small></div>
      <div class="bar"><div style="width:${pct}%;background:${d.color}"></div></div>
      <div class="macro-note ${cls}">${escapeHtml(note)}</div>
    </div>`
}

// Sat fat + added sugar as 10-cell meters against the profile's limits.
// Entries without the field are unknown, not 0, so the total is a floor.
export function capsHtml(meals, settings) {
  const lim = capLimits(settings)
  const t = capTotals(meals)
  const one = (label, used, limit, unknown) => {
    const f = limit ? Math.min(CAP_CELLS, Math.round((used / limit) * CAP_CELLS)) : 0
    const over = limit && used > limit
    return `
      <div class="cap-card ${over ? 'over' : ''}">
        <div class="cap-top"><span>${label}</span><b>${round1(used)} / ${limit ? round1(limit) : '—'} g</b></div>
        <div class="cap-cells" aria-hidden="true">${Array.from({ length: CAP_CELLS }, (_, i) => `<i class="${i < f ? 'on' : ''}"></i>`).join('')}</div>
        ${unknown ? `<div class="cap-unk">${unknown} item${unknown === 1 ? '' : 's'} without data</div>` : ''}
      </div>`
  }
  if (!meals.length) return ''
  return `<div class="cap-grid">
    ${one('Sat fat', t.satFat, lim.satFat, t.satFatUnknown)}
    ${one('Added sugar', t.addedSugar, lim.addedSugar, t.addedSugarUnknown)}
  </div>`
}

function timeSpan(rows) {
  const times = rows.map(({ m }) => m.time).filter(Boolean).sort()
  if (!times.length) return ''
  return times[0] === times[times.length - 1] ? times[0] : `${times[0]}–${times[times.length - 1]}`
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
      <section class="meal-card cat-${c.id}">
        <div class="meal-card-head">
          <span class="meal-badge">${icon(c.icon, 18)}</span>
          <div class="meal-card-title">${c.label}<span>${escapeHtml(timeSpan(rows))}</span></div>
          <span class="meal-card-kcal">${fmtNum(kcal)}<small> kcal</small></span>
        </div>
        ${rows.map(({ m, i }) => swipeRowHtml(m, i)).join('')}
      </section>`
  }).join('')
}

// Swiping a row reveals the Edit/Delete buttons behind it. data-i points at
// the entry's index in the original `meals` array, which the handlers in
// renderToday read from — stable however the row is grouped or sorted.
function swipeRowHtml(m, i, { showIco = false } = {}) {
  const cat = MEAL_ICON[m.cat] ? m.cat : 'snack'
  return `
    <div class="swipe-row">
      <div class="swipe-actions">
        <button type="button" class="swipe-action edit" data-i="${i}" data-act="edit">${icon('pen', 16)}<span>Edit</span></button>
        <button type="button" class="swipe-action delete" data-i="${i}" data-act="delete">${icon('x', 16)}<span>Delete</span></button>
      </div>
      <div class="swipe-front meal-row cat-${cat}">
        ${showIco ? `<span class="meal-ico" title="${MEAL_LABEL[cat]}">${icon(MEAL_ICON[cat], 15)}</span>` : ''}
        <div class="meal-main">
          <div class="meal-name">${escapeHtml(m.name)}</div>
          <div class="meal-sub">${escapeHtml(`${round1(m.serving)} ${m.unit || ''}`.trim())} · ${escapeHtml(m.time || '')}</div>
        </div>
        <div class="meal-right">
          <div class="meal-kcal">${fmtNum(m.kcal)}</div>
          <div class="meal-macros"><i class="p">P${Math.round(m.protein || 0)}</i><i class="c">C${Math.round(m.carbs || 0)}</i><i class="f">F${Math.round(m.fat || 0)}</i></div>
        </div>
      </div>
    </div>`
}

// Flat, time-ordered list (like the desktop table): one card, every entry in
// the order it was eaten, a small meal badge standing in for the group header.
function mealsByTimeHtml(meals) {
  const rows = meals.map((m, i) => ({ m, i })).sort((a, b) => (a.m.time || '').localeCompare(b.m.time || ''))
  return `<section class="meal-card">${rows.map(({ m, i }) => swipeRowHtml(m, i, { showIco: true })).join('')}</section>`
}
