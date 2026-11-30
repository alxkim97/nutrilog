import { MEAL_CATEGORIES } from '../categories.js'
import { icon } from '../icons.js'
import { escapeHtml, toast, round1 } from '../helpers.js'

const MACRO_KEYS = ['kcal', 'protein', 'carbs', 'fat', 'fiber']
const DQ_KEYS = ['sugar', 'addedSugar', 'satFat']
const isNum = v => typeof v === 'number' && isFinite(v)

// What one `serving` of this entry contains: the stored per-serving base when
// the entry has one (logged from the library), else the entry's own values at
// its current amount. Changing the amount scales everything from this.
function baseOf(entry) {
  const b = entry._base
  if (b && Number(b.serving) > 0) return { ...b, serving: Number(b.serving) }
  const base = { serving: Number(entry.serving) > 0 ? Number(entry.serving) : 1 }
  for (const k of [...MACRO_KEYS, ...DQ_KEYS]) if (isNum(Number(entry[k])) && entry[k] !== '' && entry[k] != null) base[k] = Number(entry[k])
  return base
}

// A bottom sheet for editing one already-logged entry — opened from a
// swiped row's Edit button. Mirrors Quick Add's custom-entry fields
// (same classes, so it reads as the same form) but pre-filled, single-
// purpose, and edits in place instead of appending a new entry.
export function openEditSheet(entry, { onSave }) {
  let category = entry.cat || 'snack'
  let time = entry.time || ''
  const base = baseOf(entry)
  const startAmount = Number(entry.serving) > 0 ? Number(entry.serving) : base.serving
  let amount = String(startAmount)
  let amountChanged = false
  const fields = {
    name: entry.name || '',
    kcal: entry.kcal ?? '',
    protein: entry.protein ?? '',
    carbs: entry.carbs ?? '',
    fat: entry.fat ?? '',
    fiber: entry.fiber ?? '',
  }

  const overlay = document.createElement('div')
  overlay.className = 'sheet-overlay'
  overlay.innerHTML = `
    <div class="sheet-box" role="dialog" aria-modal="true" aria-label="Edit entry">
      <h2>Edit entry</h2>
      <label for="eName">Food name</label>
      <input id="eName" type="text" value="${escapeHtml(fields.name)}" />
      <label for="eAmount">Amount <span class="opt">${escapeHtml(entry.unit || 'serving')} · macros follow</span></label>
      <input id="eAmount" type="number" inputmode="decimal" min="0" step="any" value="${escapeHtml(amount)}" />
      <div class="field-row">
        <div><label for="eKcal">Calories</label><input id="eKcal" type="number" inputmode="decimal" value="${escapeHtml(String(fields.kcal))}" /></div>
        <div><label for="eProtein">Protein</label><input id="eProtein" type="number" inputmode="decimal" value="${escapeHtml(String(fields.protein))}" /></div>
      </div>
      <div class="field-row">
        <div><label for="eCarbs">Carbs</label><input id="eCarbs" type="number" inputmode="decimal" value="${escapeHtml(String(fields.carbs))}" /></div>
        <div><label for="eFat">Fat</label><input id="eFat" type="number" inputmode="decimal" value="${escapeHtml(String(fields.fat))}" /></div>
      </div>
      <label for="eFiber">Fiber <span class="opt">optional</span></label>
      <input id="eFiber" type="number" inputmode="decimal" value="${escapeHtml(String(fields.fiber))}" />
      <label>Meal</label>
      <div class="cat-grid" id="eCatGrid">
        ${MEAL_CATEGORIES.map(c => `<button type="button" class="cat-chip cat-${c.id} ${c.id === category ? 'active' : ''}" data-cat="${c.id}">${icon(c.icon, 18)}<span>${c.label}</span></button>`).join('')}
      </div>
      <label for="eTime">Time</label>
      <input id="eTime" type="time" value="${escapeHtml(time)}" />
      <div class="sheet-actions">
        <button class="btn secondary" id="eCancel" type="button">Cancel</button>
        <button class="btn" id="eSave" type="button">${icon('check', 18)} Save changes</button>
      </div>
    </div>
  `
  document.body.appendChild(overlay)

  const bind = (id, key) => { overlay.querySelector(id).oninput = e => { fields[key] = e.target.value } }
  bind('#eName', 'name'); bind('#eKcal', 'kcal'); bind('#eProtein', 'protein')
  bind('#eCarbs', 'carbs'); bind('#eFat', 'fat'); bind('#eFiber', 'fiber')
  // Amount → rescale the macro fields from the per-serving base. Typing a macro
  // afterwards still overrides it, as before.
  overlay.querySelector('#eAmount').oninput = e => {
    amount = e.target.value
    const amt = Number(amount)
    if (!(amt > 0)) return
    amountChanged = amt !== startAmount
    const scale = amt / base.serving
    const ids = { kcal: '#eKcal', protein: '#eProtein', carbs: '#eCarbs', fat: '#eFat', fiber: '#eFiber' }
    for (const k of MACRO_KEYS) {
      if (!isNum(base[k])) continue
      fields[k] = String(round1(base[k] * scale))
      overlay.querySelector(ids[k]).value = fields[k]
    }
  }
  overlay.querySelector('#eTime').oninput = e => { time = e.target.value }
  overlay.querySelectorAll('#eCatGrid .cat-chip').forEach(chip => {
    chip.onclick = () => {
      category = chip.dataset.cat
      overlay.querySelectorAll('#eCatGrid .cat-chip').forEach(c => c.classList.toggle('active', c === chip))
    }
  })

  const close = () => overlay.remove()
  overlay.querySelector('#eCancel').onclick = close
  overlay.onclick = (e) => { if (e.target === overlay) close() }

  overlay.querySelector('#eSave').onclick = async () => {
    const name = fields.name.trim()
    if (!name) { toast('Enter a food name'); overlay.querySelector('#eName').focus(); return }
    if (String(fields.kcal).trim() === '') { toast('Enter calories (0 is fine)'); return }
    const amt = Number(amount)
    if (!(amt > 0)) { toast('Enter a valid amount'); overlay.querySelector('#eAmount').focus(); return }
    const updated = {
      ...entry,
      cat: category,
      time: time || entry.time,
      name,
      kcal: parseFloat(fields.kcal) || 0,
      protein: parseFloat(fields.protein) || 0,
      carbs: parseFloat(fields.carbs) || 0,
      fat: parseFloat(fields.fat) || 0,
      fiber: parseFloat(fields.fiber) || 0,
      serving: amt,
    }
    // Sugar / sat fat aren't on this form: scale them with the amount too.
    if (amountChanged) for (const k of DQ_KEYS) if (isNum(base[k])) updated[k] = round1(base[k] * amt / base.serving)
    // Macros typed by hand (not what the amount gives) become the new base, so
    // a later amount change scales the corrected numbers instead of undoing them.
    const expected = k => round1(base[k] * amt / base.serving)
    const overridden = MACRO_KEYS.some(k => isNum(base[k]) ? Math.abs(expected(k) - updated[k]) > 0.05 : updated[k] !== 0)
    if (overridden && entry._base) {
      updated._base = { serving: amt }
      for (const k of MACRO_KEYS) updated._base[k] = updated[k]
      for (const k of DQ_KEYS) if (isNum(updated[k])) updated._base[k] = updated[k]
    }
    const btn = overlay.querySelector('#eSave')
    btn.disabled = true
    btn.textContent = 'Saving…'
    try {
      await onSave(updated)
      close()
    } catch (e) {
      toast(e.message || 'Failed to save')
      btn.disabled = false
      btn.innerHTML = `${icon('check', 18)} Save changes`
    }
  }

  overlay.querySelector('#eName').focus()
}
