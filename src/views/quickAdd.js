import { MEAL_CATEGORIES, guessCategory } from '../categories.js'
import { logEntry } from '../mealOps.js'
import { addToFoodLibrary } from '../supabase.js'
import { icon } from '../icons.js'
import { todayStr, nowTime, round1, toast, escapeHtml, fmtNum } from '../helpers.js'

// Optional diet-quality fields (desktop v2.12): carried over from a library
// item when it has them, scaled like the macros. Never shown or asked for here.
const DQ_KEYS = ['sugar', 'addedSugar', 'satFat']
const isNum = v => typeof v === 'number' && isFinite(v)

// Also used inside a sheet (Photo inbox → Log food): then `date`/`time`/
// `category` start from the photo, `notes` is stamped on each entry, `onLogged`
// gets every saved entry, and `inSheet` drops the page header (the sheet has its own).
// `panel` (desktop Today, Phase 3b): a standing panel, no close button, the
// actions not docked; after Add it stays on the same meal for the next item,
// and the time follows the clock until it is edited. `logFn`/`addToLibraryFn`
// let the desktop save through its own store (undo + autosave).
// The foods logged most often in one meal, each as it was last logged (so the
// amount is the usual one). Feeds the "Usual for dinner" list on Log.
function usualFor(history, cat, limit = 6) {
  const byName = new Map()
  for (const day of history || []) {
    for (const m of day.meals || []) {
      if (!m.name || (m.cat || 'snack') !== cat) continue
      const stamp = `${m.date || day.date}${m.time || ''}`
      const f = byName.get(m.name)
      if (!f) byName.set(m.name, { n: 1, latest: m, stamp })
      else { f.n++; if (stamp > f.stamp) { f.latest = m; f.stamp = stamp } }
    }
  }
  return [...byName.values()].filter(f => f.n > 1).sort((a, b) => b.n - a.n).slice(0, limit).map(f => f.latest)
}

export function renderQuickAdd(container, { profile, foodLibrary, history = [], onSaved, onLoggedStay, onClose, date: fixedDate, time: startTime, category: startCategory, notes: entryNotes = '', inSheet = false, onLogged, panel = false, logFn = logEntry, addToLibraryFn = addToFoodLibrary }) {
  let mode = 'search' // 'search' | 'custom'
  let query = ''
  let picked = null
  let amount = 1
  let category = startCategory || guessCategory()
  let time = startTime || nowTime()
  let timeTouched = !!startTime
  const custom = { name: '', kcal: '', protein: '', carbs: '', fat: '', fiber: '' }

  function scaled() {
    const scale = (Number(amount) || 0) / (Number(picked.serving) || 1)
    const s = {
      kcal: round1(picked.kcal * scale),
      protein: round1(picked.protein * scale),
      carbs: round1(picked.carbs * scale),
      fat: round1(picked.fat * scale),
      fiber: round1((picked.fiber || 0) * scale),
    }
    DQ_KEYS.forEach(k => { if (isNum(picked[k])) s[k] = round1(picked[k] * scale) })
    return s
  }

  const mealLabel = () => MEAL_CATEGORIES.find(c => c.id === category)?.label || 'Meal'

  function draw() {
    container.innerHTML = `
      ${inSheet ? '' : `
      <header class="log-head">
        ${panel ? '' : `<button class="icon-btn sq" id="logClose" type="button" aria-label="Close">${icon('x', 20)}</button>`}
        <h1>Log food</h1>
        <input id="timeInput" class="time-pill" type="time" value="${time}" aria-label="Time" />
      </header>`}
      <div class="meal-tabs" id="catGrid" role="tablist" aria-label="Meal">
        ${MEAL_CATEGORIES.map(c => `<button type="button" role="tab" class="meal-tab ${c.id === category ? 'active' : ''}" aria-selected="${c.id === category}" data-cat="${c.id}">${c.label}</button>`).join('')}
      </div>
      <div class="segmented sm mode-toggle" id="modeToggle" role="tablist">
        <button type="button" role="tab" data-mode="search" aria-selected="${mode === 'search'}" class="${mode === 'search' ? 'active' : ''}">${icon('search', 14)} Library</button>
        <button type="button" role="tab" data-mode="custom" aria-selected="${mode === 'custom'}" class="${mode === 'custom' ? 'active' : ''}">${icon('pen', 14)} Custom</button>
      </div>
      <div id="modeBody"></div>
      ${inSheet ? `<label for="timeInput">Time</label><input id="timeInput" type="time" value="${time}" />` : ''}
      <div class="log-actions ${inSheet || panel ? '' : 'docked'}">
        <button class="btn" id="saveBtn" type="button"></button>
        ${panel ? '' : `<button class="btn secondary" id="saveStayBtn" type="button">${icon('plus', 18)} Save &amp; add another</button>`}
      </div>
    `
    container.querySelector('#logClose')?.addEventListener('click', () => onClose?.())
    container.querySelectorAll('#modeToggle button').forEach(btn => {
      btn.onclick = () => { if (mode !== btn.dataset.mode) { mode = btn.dataset.mode; picked = null; draw() } }
    })
    container.querySelectorAll('#catGrid .meal-tab').forEach(tab => {
      tab.onclick = () => {
        if (category === tab.dataset.cat) return
        category = tab.dataset.cat
        container.querySelectorAll('#catGrid .meal-tab').forEach(t => {
          t.classList.toggle('active', t === tab)
          t.setAttribute('aria-selected', String(t === tab))
        })
        if (mode === 'search' && !picked && !query.trim()) updateResults() // the usual list follows the meal
        updateSummary()
      }
    })
    container.querySelector('#timeInput').oninput = e => { time = e.target.value; timeTouched = true }
    container.querySelector('#saveBtn').onclick = () => save(panel)
    const stay = container.querySelector('#saveStayBtn')
    if (stay) stay.onclick = () => save(true)
    drawModeBody()
    updateSummary()
  }

  function drawModeBody() {
    const body = container.querySelector('#modeBody')
    if (mode === 'search') {
      body.innerHTML = `
        <div class="search-field strong">${icon('search', 18)}<input id="foodSearch" type="search" placeholder="Search ${fmtNum(foodLibrary.length)} foods" value="${escapeHtml(query)}" autocomplete="off" enterkeyhint="search" /></div>
        <div id="searchResults"></div>
        <div id="pickedBox"></div>
      `
      const input = body.querySelector('#foodSearch')
      input.oninput = e => { query = e.target.value; picked = null; renderPicked(); updateResults(); updateSummary() }
      // No auto-focus: the keyboard would cover the "Usual for …" list below.
      updateResults()
      renderPicked()
    } else {
      body.innerHTML = `
        <label for="cName">Food name</label>
        <input id="cName" type="text" placeholder="e.g. Som tam" value="${escapeHtml(custom.name)}" />
        <div class="field-row">
          <div><label for="cKcal">Calories</label><input id="cKcal" type="number" inputmode="decimal" placeholder="kcal" value="${escapeHtml(custom.kcal)}" /></div>
          <div><label for="cProtein">Protein</label><input id="cProtein" type="number" inputmode="decimal" placeholder="g" value="${escapeHtml(custom.protein)}" /></div>
        </div>
        <div class="field-row">
          <div><label for="cCarbs">Carbs</label><input id="cCarbs" type="number" inputmode="decimal" placeholder="g" value="${escapeHtml(custom.carbs)}" /></div>
          <div><label for="cFat">Fat</label><input id="cFat" type="number" inputmode="decimal" placeholder="g" value="${escapeHtml(custom.fat)}" /></div>
        </div>
        <label for="cFiber">Fiber <span class="opt">optional</span></label>
        <input id="cFiber" type="number" inputmode="decimal" placeholder="g" value="${escapeHtml(custom.fiber)}" />
      `
      const bind = (id, key) => { body.querySelector(id).oninput = e => { custom[key] = e.target.value; if (key === 'kcal') updateSummary() } }
      bind('#cName', 'name'); bind('#cKcal', 'kcal'); bind('#cProtein', 'protein')
      bind('#cCarbs', 'carbs'); bind('#cFat', 'fat'); bind('#cFiber', 'fiber')
      body.querySelector('#cName').focus()
    }
  }

  // Typed query → library matches. Empty query → the usual foods for the
  // meal picked above, each as last logged (a library food when the name is
  // still in the library, else the past entry itself, which scales the same way).
  function updateResults() {
    const box = container.querySelector('#searchResults')
    if (!box) return
    if (picked) { box.innerHTML = ''; return }
    const q = query.trim().toLowerCase()
    let items, title = ''
    if (q) {
      items = foodLibrary.filter(f => f.name?.toLowerCase().includes(q)).slice(0, 8)
        .map(f => ({ food: f, amount: Number(f.serving) || 1, meta: `per ${`${f.serving} ${f.unit || ''}`.trim()}`, kcal: f.kcal }))
    } else {
      title = `Usual for ${mealLabel().toLowerCase()}`
      const libByName = new Map(foodLibrary.map(f => [f.name, f]))
      items = usualFor(history, category).map(m => {
        const lib = libByName.get(m.name)
        const food = lib || { name: m.name, unit: m.unit, serving: m.serving, kcal: m.kcal, protein: m.protein, carbs: m.carbs, fat: m.fat, fiber: m.fiber,
          ...Object.fromEntries(DQ_KEYS.filter(k => isNum(m[k])).map(k => [k, m[k]])), ...(m.nEst ? { nEst: true } : {}) }
        return { food, amount: round1(Number(m.serving) || Number(food.serving) || 1), meta: `${round1(m.serving)} ${m.unit || ''} · P ${Math.round(m.protein || 0)}`, kcal: m.kcal }
      })
    }
    box.innerHTML = items.length ? `
      ${title ? `<h2>${escapeHtml(title)}</h2>` : ''}
      <div class="food-list">
        ${items.map((it, i) => `
          <button class="food-row" type="button" data-i="${i}">
            <div class="result-main">
              <div class="result-name">${escapeHtml(it.food.name)}</div>
              <div class="result-meta">${escapeHtml(it.meta)}</div>
            </div>
            <div class="result-kcal">${fmtNum(it.kcal)}<small> kcal</small></div>
            <span class="add-sq" aria-hidden="true">${icon('plus', 18)}</span>
          </button>`).join('')}
      </div>` : (q ? '<div class="empty-state">No food in your library matches. Try Custom.</div>' : '')
    box.querySelectorAll('.food-row').forEach(row => {
      row.onclick = () => {
        const it = items[Number(row.dataset.i)]
        picked = it.food
        amount = it.amount
        query = ''
        drawModeBody()
        updateSummary()
      }
    })
  }

  // Built once per pick: typing in the amount field must not rebuild that
  // input (recreating a focused input dismisses the phone keyboard).
  function renderPicked() {
    const box = container.querySelector('#pickedBox')
    if (!box) return
    if (!picked) { box.innerHTML = ''; return }
    box.innerHTML = `
      <div class="picked">
        <div class="picked-head">
          <div class="picked-name">${escapeHtml(picked.name)}</div>
          <button id="unpick" type="button" class="icon-btn" aria-label="Clear selection">${icon('x', 18)}</button>
        </div>
        <label for="amountInput">Amount <span class="opt">${escapeHtml(picked.unit || 'serving')}</span></label>
        <input id="amountInput" type="number" inputmode="decimal" value="${amount}" />
        <div class="mini-macros" id="pickedSummary"></div>
      </div>
    `
    box.querySelector('#unpick').onclick = () => { picked = null; drawModeBody(); updateSummary() }
    box.querySelector('#amountInput').oninput = e => { amount = e.target.value; updateSummary() }
  }

  // The picked food's macros + the save button's label ("Add to lunch · 351 kcal").
  function updateSummary() {
    const s = mode === 'search' && picked ? scaled() : null
    const el = container.querySelector('#pickedSummary')
    if (el && s) {
      el.innerHTML = `
        <div class="k"><b>${s.kcal}</b><span>kcal</span></div>
        <div class="p"><b>${s.protein}</b><span>protein g</span></div>
        <div class="c"><b>${s.carbs}</b><span>carbs g</span></div>
        <div class="f"><b>${s.fat}</b><span>fat g</span></div>
      `
    }
    const kcal = s ? s.kcal : mode === 'custom' && String(custom.kcal).trim() !== '' ? parseFloat(custom.kcal) || 0 : null
    const btn = container.querySelector('#saveBtn')
    if (btn && !btn.disabled) btn.innerHTML = `${icon('check', 18)} Add to ${escapeHtml(mealLabel().toLowerCase())}${kcal != null ? ` · ${fmtNum(kcal)} kcal` : ''}`
  }

  // Clears the picked food / custom fields for the next entry but keeps the
  // meal category and time — logging a few items for the same meal shouldn't
  // mean re-picking the category or re-typing the time for each one.
  function resetForAnother() {
    picked = null
    query = ''
    amount = 1
    custom.name = ''; custom.kcal = ''; custom.protein = ''; custom.carbs = ''; custom.fat = ''; custom.fiber = ''
    draw()
  }

  async function save(stay) {
    const date = fixedDate || todayStr()
    if (panel && !timeTouched) time = nowTime()
    let entry
    if (mode === 'search') {
      if (!picked) { toast('Search and pick a food first'); return }
      // Validate the amount, not the kcal — a zero-calorie food is legitimate.
      const amt = Number(amount)
      if (!amt || amt <= 0) { toast('Enter a valid amount'); return }
      const s = scaled()
      const base = { kcal: picked.kcal, protein: picked.protein, carbs: picked.carbs, fat: picked.fat, fiber: picked.fiber || 0, serving: picked.serving }
      DQ_KEYS.forEach(k => { if (isNum(picked[k])) base[k] = picked[k] })
      if (picked.nEst && DQ_KEYS.some(k => isNum(picked[k]))) { s.nEst = true; base.nEst = true }
      entry = { cat: category, date, time, name: picked.name, unit: picked.unit || 'serving', serving: amt, ...s, notes: entryNotes, _base: base }
    } else {
      if (!custom.name.trim()) { toast('Enter a food name'); return }
      // Empty means missing; an explicit 0 (black coffee) is a real value.
      if (String(custom.kcal).trim() === '') { toast('Enter calories (0 is fine)'); return }
      const macros = {
        kcal: parseFloat(custom.kcal) || 0,
        protein: parseFloat(custom.protein) || 0,
        carbs: parseFloat(custom.carbs) || 0,
        fat: parseFloat(custom.fat) || 0,
        fiber: parseFloat(custom.fiber) || 0,
      }
      entry = { cat: category, date, time, name: custom.name.trim(), unit: 'serving', serving: 1, ...macros, notes: entryNotes, _base: { ...macros, serving: 1 } }
    }

    const saveBtn = container.querySelector('#saveBtn')
    const stayBtn = container.querySelector('#saveStayBtn')
    const btn = stay && stayBtn ? stayBtn : saveBtn
    const restoreLabel = btn.innerHTML
    saveBtn.disabled = true
    if (stayBtn) stayBtn.disabled = true
    btn.textContent = 'Saving…'
    try {
      const saved = await logFn(profile.id, date, entry)
      await onLogged?.(saved)
      // A custom food goes into the shared library too, so search finds it next time.
      if (mode === 'custom') {
        addToLibraryFn({ name: entry.name, serving: 1, unit: 'serving', kcal: entry.kcal, protein: entry.protein, fat: entry.fat, carbs: entry.carbs, fiber: entry.fiber })
      }
      if (stay) {
        toast(panel ? `Logged ${entry.name}` : `Logged ${entry.name} — add another`)
        onLoggedStay?.()
        resetForAnother()
      } else {
        toast(`Logged ${entry.name}`)
        onSaved()
      }
    } catch (e) {
      toast(e.message || 'Failed to save')
      saveBtn.disabled = false
      if (stayBtn) stayBtn.disabled = false
      btn.innerHTML = restoreLabel
    }
  }

  draw()
}
