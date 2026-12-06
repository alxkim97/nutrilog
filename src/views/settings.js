import { signOut } from '../supabase.js'
import { icon } from '../icons.js'
import { confirmDialog, escapeHtml, fmtNum, toast } from '../helpers.js'
import { renderClaudeAccess } from '../claudeAccess.js'
import { MACROS } from '../nutrition.js'
import { APPEARANCES, getAppearance, setAppearance, resolvedTheme } from '../theme.js'
import {
  targetsFor, targetKeys, goalTypeOf, maintenanceOf, goalOffset, weeklyChange,
  LEGACY_GOAL, SOURCES,
} from '../goalCalc.js'

// v3 Settings (Phase 2): goal Lose / Maintain / Build + goal weight + optional
// date + Cholesterol care, and the targets that follow from them (goalCalc.js
// targetsFor, every number with a source). "Adjust numbers myself" (off by
// default) gives one field per number instead. Nothing is written until Save,
// and Save first lists every change as old → new. The first save also freezes
// the old blob as `preV3` (supabase.js saveSettingsPatch).

const TARGET_FIELDS = [
  ['kcal', 'Calories', [['kcalTarget', 'target'], ['kcalMin', 'min'], ['kcalMax', 'max']], ''],
  ['protein', 'Protein', [['protein', 'target'], ['proteinMin', 'floor']], 'g'],
  ['carbs', 'Carbs', [['carbs', 'target'], ['carbsMin', 'min'], ['carbsMax', 'max']], 'g'],
  ['fat', 'Fat', [['fat', 'target'], ['fatMin', 'min'], ['fatMax', 'max']], 'g'],
  ['fiber', 'Fibre', [['fiber', 'target'], ['fiberMin', 'floor']], 'g'],
]
const LABELS = {
  weight: 'Body weight', goalType: 'Goal', goal: 'Goal (old desktop value)', goalwt: 'Goal weight', goalDate: 'By date',
  maintKcal: 'Maintenance', maintWeeks: 'Maintenance learned over', macroCustomized: 'Adjust numbers myself',
  cholesterolManagement: 'Cholesterol care', cholesterolPct: 'Cholesterol care: sat fat', reminderEnabled: 'Log reminder (desktop)',
  kcalTarget: 'Calories', kcalMin: 'Calories min', kcalMax: 'Calories max',
  protein: 'Protein', proteinMin: 'Protein floor', proteinMax: 'Protein max',
  carbs: 'Carbs', carbsMin: 'Carbs min', carbsMax: 'Carbs max',
  fat: 'Fat', fatMin: 'Fat min', fatMax: 'Fat max',
  fiber: 'Fibre', fiberMin: 'Fibre floor', fiberMax: 'Fibre max',
  satFatPct: 'Sat fat limit', addedSugarCap: 'Added sugar limit',
}
const UNITS = { cholesterolPct: '% of kcal', weight: ' kg', goalwt: ' kg', maintKcal: ' kcal', maintWeeks: ' wk', kcalTarget: ' kcal', kcalMin: ' kcal', kcalMax: ' kcal', satFatPct: '% of kcal', addedSugarCap: ' g' }
const GOALS = [['lose', 'Lose'], ['maintain', 'Maintain'], ['build', 'Build']]
const NUM_KEYS = Object.keys(targetKeys(targetsFor({})))

// The draft survives re-renders (live updates) until it is saved or dropped.
let draft = null

function draftFrom(s, profileId) {
  // Before the first v3 save, "Adjust numbers myself" starts off even if the
  // old desktop had custom macros on: that is how the v3 limits apply.
  const custom = s.goalType ? !!s.macroCustomized : false
  const d = {
    profileId, custom, showSources: false,
    goalType: goalTypeOf(s), goalwt: +s.goalwt || null, goalDate: s.goalDate || null,
    cholesterolManagement: !!s.cholesterolManagement, cholesterolPct: cholPct(s), reminderEnabled: !!s.reminderEnabled,
    nums: {},
  }
  d.nums = custom ? pickNums(s) : targetKeys(targetsFor({ ...s, ...goalPart(s, d) }))
  return d
}
const cholPct = s => (+s.cholesterolPct === 7 ? 7 : 6)
const pickNums = s => Object.fromEntries(NUM_KEYS.map(k => [k, s[k] == null || s[k] === '' ? null : +s[k]]))
const goalPart = (s, d) => ({
  goalType: d.goalType, goal: LEGACY_GOAL[d.goalType], goalwt: d.goalwt, goalDate: d.goalDate,
  cholesterolManagement: d.cholesterolManagement, reminderEnabled: d.reminderEnabled,
  // 6 is the default: only written once someone picks 7 (or it was saved before)
  cholesterolPct: s.cholesterolPct == null && d.cholesterolPct === 6 ? undefined : d.cholesterolPct,
  maintKcal: maintenanceOf(s), maintWeeks: s.maintWeeks ?? 0, macroCustomized: d.custom,
})

// Everything Save would write, then only what differs from the saved blob `s`.
// `base` = s, or s with a learned maintenance swapped in (Trends card).
function patchFor(s, d, base = s) {
  const goal = goalPart(base, d)
  const nums = d.custom ? d.nums : targetKeys(targetsFor({ ...base, ...goal }))
  return Object.fromEntries(Object.entries({ ...goal, ...nums }).filter(([k, v]) => !same(s[k], v)))
}
function same(a, b) {
  a = a === '' ? null : a ?? null
  b = b ?? null
  if (a === null || b === null) return a === b
  return typeof b === 'number' ? +a === b : a === b
}

export function renderSettings(container, opts) {
  const { session, profiles, profile, settings: s, offline, onSaveSettings, onSwitchProfile, onSignedOut, onSignOut, onOpenClaudeLog, onClaudeAccessChanged } = opts
  if (!draft || draft.profileId !== profile.id) draft = draftFrom(s, profile.id)
  const d = draft
  const rerender = () => renderSettings(container, opts)
  const t = targetsFor({ ...s, ...goalPart(s, d) })
  const nums = d.custom ? d.nums : targetKeys(t)
  const patch = patchFor(s, d)
  const changes = Object.keys(patch)
  const satG = nums.kcalTarget && nums.satFatPct ? Math.round((nums.satFatPct / 100) * nums.kcalTarget / 9) : null
  const why = d.custom ? 'Your own numbers. "Use the worked-out numbers" goes back.'
    : d.goalType === 'maintain' ? `Your maintenance, ${fmtNum(t.maint)}`
    : `Maintenance ${fmtNum(t.maint)} ${t.offset > 0 ? '+' : '−'} ${fmtNum(Math.abs(t.offset))} to ${d.goalType === 'build' ? 'build' : 'lose'}`

  container.innerHTML = `
    <header class="top-bar"><h1>Settings</h1></header>

    <section class="card set-goal">
      <div class="set-title">Your goal</div>
      <div class="goal-pick" role="radiogroup" aria-label="Goal">
        ${GOALS.map(([id, label]) => `
          <button type="button" role="radio" data-goal="${id}" aria-checked="${d.goalType === id}" class="${d.goalType === id ? 'on' : ''}">
            <b>${label}</b><span>${paceLabel(id, s)}</span>
          </button>`).join('')}
      </div>
      <div class="set-row">
        <span class="set-row-main">Goal weight</span>
        <button class="step-btn" type="button" data-wt="-0.5" aria-label="Less">−</button>
        <span class="step-val">${d.goalwt ? `${fmtWt(d.goalwt)} kg` : '—'}</span>
        <button class="step-btn plus" type="button" data-wt="0.5" aria-label="More">+</button>
      </div>
      <div class="set-row">
        <div class="set-row-main"><div>By date <span class="opt">(optional)</span></div><div class="set-sub">${escapeHtml(etaText(s, d, t))}</div></div>
        ${d.goalDate
          ? `<input class="date-in" type="date" id="goalDate" value="${d.goalDate}" aria-label="By date"><button class="icon-btn" type="button" id="clearDate" aria-label="Clear date">${icon('x', 16)}</button>`
          : `<button class="chip-btn" type="button" id="setDate">Set date</button>`}
      </div>
    </section>

    <section class="target-block">
      <div class="tb-top">
        <div>
          <div class="tb-k">Daily target</div>
          <div class="tb-big">${nums.kcalTarget != null ? fmtNum(nums.kcalTarget) : '—'}<small> kcal</small></div>
        </div>
        <button class="tb-link" type="button" id="toggleSources" aria-expanded="${d.showSources}">How it's worked out</button>
      </div>
      <div class="tb-note">${escapeHtml(why)}${nums.kcalMin != null && nums.kcalMax != null ? ` · aim for ${fmtNum(nums.kcalMin)}–${fmtNum(nums.kcalMax)}` : ''}</div>
      <div class="tb-macros">${['protein', 'carbs', 'fat', 'fiber'].map(k => macroMiniHtml(k, nums)).join('')}</div>
      ${d.showSources ? sourcesHtml(s, d, t) : ''}
      <button class="tb-btn" type="button" id="toggleCustom" aria-pressed="${d.custom}">${d.custom ? 'Use the worked-out numbers' : 'Adjust numbers myself'}</button>
    </section>

    ${d.custom ? customHtml(nums) : ''}

    <section class="card list set-list">
      <div class="set-row line">
        <div class="set-row-main"><div class="set-title">Cholesterol care</div><div class="set-sub">Sat fat under ${nums.satFatPct ?? '—'}%${satG ? ` (${satG} g)` : ''} · added sugar under ${nums.addedSugarCap ?? '—'} g</div></div>
        ${switchHtml('chol', d.cholesterolManagement, 'Cholesterol care')}
      </div>
      ${d.cholesterolManagement && !d.custom ? `
      <div class="set-row line">
        <div class="set-row-main"><div class="set-title">How strict</div><div class="set-sub">${d.cholesterolPct === 7 ? 'NCEP cholesterol-lowering diet (TLC)' : 'AHA/ACC 2013, for LDL that needs to come down'}</div></div>
        <div class="segmented sm" role="radiogroup" aria-label="Sat fat limit">
          ${[6, 7].map(p => `<button type="button" role="radio" data-chol="${p}" aria-checked="${d.cholesterolPct === p}" class="${d.cholesterolPct === p ? 'active' : ''}">${p}%</button>`).join('')}
        </div>
      </div>` : ''}
      <div class="set-row line">
        <div class="set-row-main"><div class="set-title">Log reminder</div><div class="set-sub">Desktop app, if nothing is logged by ${escapeHtml(s.reminderTime || '20:00')}</div></div>
        ${switchHtml('reminder', d.reminderEnabled, 'Log reminder')}
      </div>
    </section>

    <h2>Appearance</h2>
    <section class="card" id="appearance">
      <div class="segmented" role="radiogroup" aria-label="Appearance">
        ${APPEARANCES.map(([id, label]) => `<button type="button" role="radio" data-look="${id}" aria-checked="${getAppearance() === id}" class="${getAppearance() === id ? 'active' : ''}">${label}</button>`).join('')}
      </div>
      <div class="set-sub">${getAppearance() === 'auto' ? `Auto follows this device's setting (${resolvedTheme()} now).` : `Always ${getAppearance()}.`} Saved on this device only, so the phone and the PC can differ.</div>
    </section>

    ${profiles.length > 1 ? `
    <h2>Profile</h2>
    <div class="card list" id="profileList">
      ${profiles.map(p => `
        <button class="option-row" type="button" data-id="${escapeHtml(p.id)}" aria-pressed="${p.id === profile.id}">
          <span>${escapeHtml(p.name)}</span>
          ${p.id === profile.id ? `<span class="option-check">${icon('check', 18)}</span>` : ''}
        </button>`).join('')}
    </div>` : ''}

    <h2>Claude access</h2>
    <section class="card" id="claudeAccess"></section>

    <section class="card account">
      <span class="avatar" aria-hidden="true">${escapeHtml((profile.name?.[0] || '?').toUpperCase())}</span>
      <div class="account-main">
        <div class="account-name">${escapeHtml(profile.name)}</div>
        <div class="account-email">${escapeHtml(session?.user?.email || '')}</div>
      </div>
    </section>
    <button class="btn secondary danger-text" id="signOutBtn" type="button">${icon('logOut', 18)} Sign out</button>
    <div class="version">NutriLog v${__APP_VERSION__}</div>

    ${changes.length ? `
    <div class="save-bar" role="region" aria-label="Unsaved changes">
      <span>${changes.length} change${changes.length === 1 ? '' : 's'} not saved</span>
      <button class="save-drop" type="button" id="dropDraft">Undo</button>
      <button class="save-go" type="button" id="reviewSave">Review &amp; save</button>
    </div>` : ''}
  `
  container.classList.toggle('has-save-bar', changes.length > 0)

  // ── goal ──
  container.querySelectorAll('[data-goal]').forEach(b => {
    b.onclick = () => { d.goalType = b.dataset.goal; rerender() }
  })
  container.querySelectorAll('[data-wt]').forEach(b => {
    b.onclick = () => {
      const base = d.goalwt || Math.round((+s.weight || 75) * 2) / 2
      d.goalwt = Math.min(150, Math.max(40, Math.round((base + +b.dataset.wt) * 2) / 2))
      rerender()
    }
  })
  const setDate = container.querySelector('#setDate')
  if (setDate) setDate.onclick = () => { d.goalDate = suggestDate(s, d, t); rerender() }
  const dateIn = container.querySelector('#goalDate')
  if (dateIn) dateIn.onchange = () => { d.goalDate = dateIn.value || null; rerender() }
  const clearDate = container.querySelector('#clearDate')
  if (clearDate) clearDate.onclick = () => { d.goalDate = null; rerender() }

  // ── targets ──
  container.querySelector('#toggleSources').onclick = () => { d.showSources = !d.showSources; rerender() }
  container.querySelector('#toggleCustom').onclick = () => {
    if (!d.custom) d.nums = { ...nums } // start from what is shown
    d.custom = !d.custom
    rerender()
  }
  container.querySelectorAll('[data-num]').forEach(inp => {
    inp.onchange = () => {
      const v = inp.value.trim()
      d.nums[inp.dataset.num] = v === '' ? null : Number(v)
      rerender()
    }
  })
  const restore = container.querySelector('#restorePre')
  if (restore) restore.onclick = () => {
    const p = s.preV3
    d.custom = true
    d.goalType = goalTypeOf(p)
    d.goalwt = +p.goalwt || null
    d.cholesterolManagement = !!p.cholesterolManagement
    d.cholesterolPct = cholPct(p)
    d.nums = pickNums(p)
    toast('Old targets loaded: Review & save to put them back')
    rerender()
  }

  // ── switches ──
  container.querySelector('[data-switch="chol"]').onclick = () => { d.cholesterolManagement = !d.cholesterolManagement; rerender() }
  container.querySelectorAll('[data-chol]').forEach(b => { b.onclick = () => { d.cholesterolPct = +b.dataset.chol; rerender() } })
  container.querySelectorAll('[data-look]').forEach(b => { b.onclick = () => { setAppearance(b.dataset.look); rerender() } })
  container.querySelector('[data-switch="reminder"]').onclick = () => { d.reminderEnabled = !d.reminderEnabled; rerender() }

  // ── save ──
  const drop = container.querySelector('#dropDraft')
  if (drop) drop.onclick = () => { draft = draftFrom(s, profile.id); rerender() }
  const review = container.querySelector('#reviewSave')
  if (review) review.onclick = () => openReview(s, patch, async () => {
    if (offline) { toast('Offline: connect to save'); return false }
    const problem = checkNums(nums)
    if (problem) { toast(problem); return false }
    try {
      draft = null
      await onSaveSettings(patch)
      toast('Settings saved')
      return true
    } catch (e) {
      draft = d
      toast(e.message || 'Save failed')
      return false
    }
  })

  // ── the rest, as before ──
  container.querySelectorAll('#profileList .option-row').forEach(btn => {
    btn.onclick = () => { if (btn.dataset.id !== profile.id) onSwitchProfile(btn.dataset.id) }
  })
  renderClaudeAccess(container.querySelector('#claudeAccess'), {
    profileId: profile.id, profileName: profile.name, toast,
    onOpenLog: onOpenClaudeLog, onChanged: onClaudeAccessChanged,
    confirm: (msg, label) => confirmDialog(msg, label, { danger: label === 'Disconnect' }),
  })
  container.querySelector('#signOutBtn').onclick = async () => {
    if (onSignOut) return onSignOut() // desktop: its own sign-out, which warns about unsaved entries
    if (!(await confirmDialog('Sign out?', 'Sign out'))) return
    await signOut()
    onSignedOut()
  }
}

// Trends → "Use ≈2,140": the same review sheet, with the learned maintenance
// swapped in, so every number it moves is listed before anything is saved.
export function reviewMaintenance(s, learned, onSaveSettings) {
  reviewWith(s, { maintKcal: learned.kcal, maintWeeks: learned.weeks }, onSaveSettings, 'Maintenance updated')
}

// The same sheet for any input swapped in (learned maintenance, a new weigh-in's
// body weight): the input itself plus every target it moves, old → new. Nothing
// changes until Save. With "Adjust numbers myself" on, only the input changes.
export function reviewWith(s, overrides, onSaveSettings, doneMsg = 'Settings saved') {
  const base = { ...s, ...overrides }
  const own = Object.fromEntries(Object.entries(overrides).filter(([k, v]) => !same(s[k], v)))
  const patch = { ...own, ...patchFor(s, draftFrom(base, null), base) }
  if (!Object.keys(patch).length) { toast('Nothing changes'); return }
  openReview(s, patch, async () => {
    try {
      draft = null
      await onSaveSettings(patch)
      toast(doneMsg)
      return true
    } catch (e) {
      toast(e.message || 'Save failed')
      return false
    }
  })
}

/* ── pieces ── */

const fmtWt = v => (Math.round(v * 10) / 10).toString()
const fmtSigned = v => (v > 0 ? '+' : v < 0 ? '−' : '') + Math.abs(v).toFixed(1)

function paceLabel(goalType, s) {
  if (goalType === 'maintain') return 'hold'
  return `${fmtSigned(weeklyChange(goalOffset(goalType, s), s))} kg/wk`
}

const monthPart = dt => {
  const part = dt.getDate() <= 10 ? 'early' : dt.getDate() <= 20 ? 'mid' : 'late'
  return `${part} ${dt.toLocaleDateString('en-GB', { month: 'short', year: 'numeric' })}`
}

// Weeks to the goal weight at the goal's pace, or null when it can't get there.
function weeksToGoal(s, d, t) {
  const w = +s.weight, rate = weeklyChange(t.offset, s)
  if (!d.goalwt || !w || !rate) return null
  const wk = (d.goalwt - w) / rate
  return wk > 0 ? wk : null
}

function etaText(s, d, t) {
  if (d.goalType === 'maintain') return 'Not needed to maintain'
  const w = +s.weight
  if (!d.goalwt || !w) return 'Set a goal weight first'
  if (Math.sign(d.goalwt - w) !== (d.goalType === 'build' ? 1 : -1)) {
    return `Goal weight is ${d.goalwt > w ? 'above' : 'below'} your ${fmtWt(w)} kg: pick ${d.goalwt > w ? 'Build' : 'Lose'}`
  }
  if (d.goalDate) {
    const days = (new Date(d.goalDate + 'T00:00:00') - new Date()) / 864e5
    if (days <= 0) return 'That date has passed'
    const need = (d.goalwt - w) / (days / 7)
    const pace = weeklyChange(t.offset, s)
    return `Needs ${fmtSigned(need)} kg/wk; this goal gives ${fmtSigned(pace)}${Math.abs(need) > Math.abs(pace) * 1.25 ? ', so expect it to take longer' : ''}`
  }
  const wk = weeksToGoal(s, d, t)
  if (wk == null) return 'Not set'
  const at = new Date(); at.setDate(at.getDate() + Math.round(wk * 7))
  return `Not set · at this pace about ${monthPart(at)}`
}

function suggestDate(s, d, t) {
  const wk = weeksToGoal(s, d, t) ?? 12
  const at = new Date(); at.setDate(at.getDate() + Math.round(wk * 7))
  return `${at.getFullYear()}-${String(at.getMonth() + 1).padStart(2, '0')}-${String(at.getDate()).padStart(2, '0')}`
}

function macroMiniHtml(key, nums) {
  const d = MACROS[key]
  const target = nums[d.target], min = nums[d.min], max = d.floor ? null : nums[d.max]
  const range = min != null && max != null ? `${fmtNum(min)}–${fmtNum(max)}` : min != null ? `floor ${fmtNum(min)}` : max != null ? `max ${fmtNum(max)}` : ''
  return `
    <div class="tb-macro">
      <i style="background:${d.color}"></i>
      <b>${target != null ? fmtNum(target) : '—'}</b>
      <span>${key === 'fiber' ? 'Fibre' : d.label} g</span>
      ${range ? `<small>${range}</small>` : ''}
    </div>`
}

function sourcesHtml(s, d, t) {
  const learned = +s.maintKcal > 0 && +s.maintWeeks > 0
  const lines = [
    `Maintenance ${fmtNum(t.maint)} kcal: ${learned ? `learned from ${s.maintWeeks} weeks of your log.` : 'from your old activity setting until you use a learned value on Trends.'} ${SOURCES.maintenance}`,
    SOURCES[d.goalType], SOURCES.kcalRange,
    `${SOURCES.protein} Body weight used: ${fmtWt(t.weight)} kg.`,
    SOURCES.fat, SOURCES.carbs, SOURCES.fiber, SOURCES.satFat, SOURCES.addedSugar,
  ]
  return `
    <div class="tb-sources">
      <ul>${lines.map(l => `<li>${escapeHtml(l)}</li>`).join('')}</ul>
      ${s.preV3 ? `<button class="tb-link" type="button" id="restorePre">Put back the targets from before v3</button>` : ''}
    </div>`
}

function customHtml(nums) {
  const field = (key, label) => `
    <label class="num-field"><span>${label}</span>
      <input type="number" inputmode="decimal" data-num="${key}" value="${nums[key] ?? ''}" placeholder="${label === 'max' ? 'none' : ''}">
    </label>`
  return `
    <section class="card custom-nums">
      <div class="card-head"><span>Your numbers</span><span class="muted-sm">blank max = no max</span></div>
      ${TARGET_FIELDS.map(([key, label, fields, unit]) => `
        <div class="num-group">
          <div class="num-label"><i style="background:${MACROS[key].color}"></i>${label}${unit ? ` (${unit})` : ''}</div>
          <div class="num-row cols-${fields.length}">${fields.map(([k, l]) => field(k, l)).join('')}</div>
        </div>`).join('')}
      <div class="num-group">
        <div class="num-label">Limits</div>
        <div class="num-row cols-2">${field('satFatPct', 'sat fat % kcal')}${field('addedSugarCap', 'added sugar g')}</div>
      </div>
    </section>`
}

const switchHtml = (id, on, label) =>
  `<button class="switch ${on ? 'on' : ''}" type="button" role="switch" aria-checked="${on}" aria-label="${escapeHtml(label)}" data-switch="${id}"><span></span></button>`

function checkNums(n) {
  for (const k of ['kcalTarget', 'protein', 'carbs', 'fat', 'fiber', 'satFatPct', 'addedSugarCap']) {
    if (!(n[k] > 0)) return `${LABELS[k]} needs a number`
  }
  for (const [lo, mid, hi] of [['kcalMin', 'kcalTarget', 'kcalMax'], ['proteinMin', 'protein', 'proteinMax'], ['carbsMin', 'carbs', 'carbsMax'], ['fatMin', 'fat', 'fatMax'], ['fiberMin', 'fiber', 'fiberMax']]) {
    if (n[lo] != null && n[lo] > n[mid]) return `${LABELS[lo]} is above the target`
    if (n[hi] != null && n[hi] < n[mid]) return `${LABELS[hi]} is below the target`
  }
  return null
}

function show(k, v) {
  if (v == null || v === '') return 'none'
  if (typeof v === 'boolean') return v ? 'on' : 'off'
  if (k === 'goalType') return v[0].toUpperCase() + v.slice(1)
  if (k === 'maintWeeks' && v === 0) return 'not learned yet'
  if (typeof v === 'number' && (k === 'weight' || k === 'goalwt')) return fmtWt(v) + ' kg' // 75.7, 80.5: not rounded to whole kg
  if (typeof v === 'number') return fmtNum(v) + (UNITS[k] ?? (NUM_KEYS.includes(k) ? ' g' : ''))
  return String(v)
}

// Review sheet: every change, old → new, then Save.
function openReview(s, patch, onSave) {
  const keys = Object.keys(patch)
  const targets = keys.filter(k => NUM_KEYS.includes(k))
  const others = keys.filter(k => !NUM_KEYS.includes(k))
  const row = k => `<div class="rv-row"><span class="rv-k">${escapeHtml(LABELS[k] || k)}</span><span class="rv-old">${escapeHtml(show(k, s[k]))}</span><span class="rv-arrow">→</span><b>${escapeHtml(show(k, patch[k]))}</b></div>`
  const overlay = document.createElement('div')
  overlay.className = 'sheet-overlay'
  overlay.innerHTML = `
    <div class="sheet-box" role="dialog" aria-modal="true" aria-label="Review changes">
      <h2>Review changes</h2>
      ${targets.length ? `<div class="rv-head">Targets and limits</div><div class="card rv-list">${targets.map(row).join('')}</div>` : ''}
      ${others.length ? `<div class="rv-head">Goal and settings</div><div class="card rv-list">${others.map(row).join('')}</div>` : ''}
      ${s.preV3 ? '' : `<p class="rv-note">First save on the new Settings: a copy of your settings as they are now is kept (preV3), so these can be put back from "How it's worked out".</p>`}
      <div class="sheet-actions">
        <button class="btn secondary" type="button" data-r="0">Cancel</button>
        <button class="btn" type="button" data-r="1">Save ${keys.length} change${keys.length === 1 ? '' : 's'}</button>
      </div>
    </div>`
  document.body.appendChild(overlay)
  const close = () => overlay.remove()
  overlay.onclick = e => { if (e.target === overlay) close() }
  overlay.querySelector('[data-r="0"]').onclick = close
  const go = overlay.querySelector('[data-r="1"]')
  go.onclick = async () => {
    go.disabled = true
    if (await onSave()) close()
    else go.disabled = false
  }
}
