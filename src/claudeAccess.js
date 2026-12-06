// Settings → Claude access, shared by the phone and the desktop.
// Claude works through its own helper account (never your login). The database
// enforces what this card switches on (SUPABASE-SETUP.md, 2026-11-25):
//   connected       — read this profile's entries and the food database
//   editing window  — add / edit / delete those until edit_until, then refused
// Every change the helper makes lands in nutrilog_delegate_log (a trigger),
// listed here with Undo. Undo runs as you, so it isn't logged again.
import { supa } from './supabase.js'
import { escapeHtml, dateHeaderLabel, todayStr } from './helpers.js'

const TABLES = ['nutrilog_entries', 'nutrilog_foods']
const NOT_SET_UP = '42P01' // undefined table

/* ── data ── */

export async function fetchDelegate() {
  const { data, error } = await supa.from('nutrilog_delegates').select('*').order('created_at').limit(1)
  if (error) throw error
  return data[0] || null
}

async function fetchLog(limit = 30, from = 0) {
  const { data, error } = await supa.from('nutrilog_delegate_log').select('*').order('created_at', { ascending: false }).range(from, from + limit - 1)
  if (error) throw error
  return data
}

async function updateDelegate(delegateId, patch) {
  const { error } = await supa.from('nutrilog_delegates').update(patch).eq('delegate_id', delegateId)
  if (error) throw error
}

async function removeDelegate(delegateId) {
  const { error } = await supa.from('nutrilog_delegates').delete().eq('delegate_id', delegateId)
  if (error) throw error
}

async function addDelegate(email, profileId) {
  const { error } = await supa.rpc('nutrilog_add_delegate', { helper_email: email, profile: profileId })
  if (error) throw error
}

const BOOKKEEPING = ['id', 'user_id', 'created_at', 'updated_at']
const strip = (row, keys) => Object.fromEntries(Object.entries(row || {}).filter(([k]) => !keys.includes(k)))

// Settings changes (nutrilog_set_settings / nutrilog_set_goal) log only the keys that changed. Undo puts those
// back — but only if none of them was changed again since, so it never
// overwrites a newer edit of yours.
async function undoGoal(entry) {
  const sel = () => supa.from('nutrilog_settings').select('data').eq('user_id', entry.owner_id).eq('profile_id', entry.profile_id)
  const { data: row, error } = await sel().maybeSingle()
  if (error) throw error
  if (!row) throw new Error('Those settings no longer exist')
  const cur = { ...(row.data || {}) }
  const after = entry.after || {}, before = entry.before || {}
  const since = Object.keys(after).filter(k => JSON.stringify(cur[k]) !== JSON.stringify(after[k]))
  if (since.length) throw new Error(`Changed again since (${since.join(', ')}) — change it in Settings instead`)
  for (const k of Object.keys(after)) { if (k in before) cur[k] = before[k]; else delete cur[k] }
  cur.savedAt = new Date().toISOString()
  const { error: e2 } = await supa.from('nutrilog_settings').update({ data: cur, updated_at: cur.savedAt })
    .eq('user_id', entry.owner_id).eq('profile_id', entry.profile_id)
  if (e2) throw e2
}

// Templates / recipes (maps by id) and check-ins (a list, keyed by date), changed one
// item at a time by nutrilog_set_item. Undo puts the item back as it was — only if
// it is still exactly what Claude left, so a newer edit of yours is never overwritten.
const ITEM_TABLES = ['nutrilog_templates', 'nutrilog_recipes', 'nutrilog_checkins']
const sameJson = (a, b) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null)
const sameItem = (a, b) => sameJson(a && { ...a, updatedAt: undefined }, b && { ...b, updatedAt: undefined })

async function undoItem(entry) {
  const sel = () => supa.from(entry.tbl).select('data').eq('user_id', entry.owner_id).eq('profile_id', entry.profile_id)
  const { data: row, error } = await sel().maybeSingle()
  if (error) throw error
  if (!row) throw new Error('That list no longer exists')
  const key = entry.item_key, before = entry.before || null, after = entry.after || null
  const changed = new Error('Changed again since — change it in the app instead')
  let next
  if (entry.tbl === 'nutrilog_checkins') {
    const list = Array.isArray(row.data) ? [...row.data] : []
    const i = list.findIndex(c => c?.date === key)
    if (after) {
      if (i < 0 || !sameItem(list[i], after)) throw changed
      if (before) list[i] = before; else list.splice(i, 1)
    } else {
      if (i >= 0) throw new Error('A check-in at that time exists again')
      list.push(before)
      list.sort((a, b) => String(a?.date).localeCompare(String(b?.date)))
    }
    next = list
  } else {
    const map = { ...(row.data || {}) }
    if (after ? !sameItem(map[key], after) : map[key] !== undefined) throw after ? changed : new Error('It exists again (same id)')
    if (before) map[key] = before; else delete map[key]
    next = map
  }
  const { error: e2 } = await supa.from(entry.tbl).update({ data: next, updated_at: new Date().toISOString() })
    .eq('user_id', entry.owner_id).eq('profile_id', entry.profile_id)
  if (e2) throw e2
}

async function undoEntry(entry) {
  if (entry.tbl === 'nutrilog_settings' || ITEM_TABLES.includes(entry.tbl)) {
    await (entry.tbl === 'nutrilog_settings' ? undoGoal(entry) : undoItem(entry))
    const { error } = await supa.from('nutrilog_delegate_log').update({ undone_at: new Date().toISOString() }).eq('id', entry.id)
    if (error) throw error
    return
  }
  if (!TABLES.includes(entry.tbl)) throw new Error('Unknown table in the log')
  const t = supa.from(entry.tbl)
  if (entry.action === 'insert') {
    const { error } = await t.delete().eq('id', entry.row_id)
    if (error) throw error
  } else if (entry.action === 'update') {
    const { data, error } = await t.update(strip(entry.before, BOOKKEEPING)).eq('id', entry.row_id).select('id')
    if (error) throw error
    if (!data.length) throw new Error('That item has since been deleted')
  } else {
    const { error } = await t.insert(strip(entry.before, ['updated_at']))
    if (error) throw new Error(error.code === '23505' ? 'It already exists again (same id or food name)' : error.message)
  }
  const { error } = await supa.from('nutrilog_delegate_log').update({ undone_at: new Date().toISOString() }).eq('id', entry.id)
  if (error) throw error
}

/* ── view ── */

export const isOpen = d => !!d?.edit_until && new Date(d.edit_until) > new Date()

function fmtUntil(iso) {
  const d = new Date(iso)
  const time = d.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })
  return d.toDateString() === new Date().toDateString() ? time : `${d.toLocaleDateString('en-GB', { day: '2-digit', month: 'short' })} ${time}`
}

const GOAL_LABELS = { goal: 'goal', goalwt: 'target weight', weeks: 'weeks', planStartDate: 'plan start', lifetime: 'lifetime',
  bodyfat: 'body fat %', kcalTarget: 'kcal target', kcalMin: 'kcal min', kcalMax: 'kcal max', macroCustomized: 'custom macros',
  activity: 'activity ×', weight: 'weight', height: 'height', age: 'age', satFatPct: 'sat fat % kcal', addedSugarCap: 'added sugar cap',
  cholesterolManagement: 'cholesterol mgmt', checkinFreq: 'check-in every (days)', dayNotes: 'day notes' }
const VALUE_KEYS = new Set(['dayNotes', 'macroOrder', 'streakOrder', 'streakMacros', 'templateOrder', 'widgetHide'])
const GOAL_MODES = { recomp: 'Recomp', '-200': 'Gentle Loss', '-500': 'Fat Loss', 0: 'Maintenance', 300: 'Lean Bulk' }
const goalVal = (k, v) => v == null ? '–' : k === 'goal' ? (GOAL_MODES[v] || v) : typeof v === 'boolean' ? (v ? 'on' : 'off') : typeof v === 'object' ? JSON.stringify(v) : v

function describeGoal(entry) {
  const before = entry.before || {}, after = entry.after || {}
  const parts = Object.keys(after).filter(k => k !== 'macroCustomized')
    .map(k => VALUE_KEYS.has(k) ? escapeHtml(GOAL_LABELS[k] || k)
      : `${escapeHtml(GOAL_LABELS[k] || k)} ${escapeHtml(String(goalVal(k, before[k])))}→${escapeHtml(String(goalVal(k, after[k])))}`)
  return `Changed <strong>settings</strong> <span class="ca-dim">(${escapeHtml(entry.profile_id || '')})</span> <span class="ca-dim">— ${parts.join(', ')}</span>`
}

const ITEM_KIND = { nutrilog_templates: 'template', nutrilog_recipes: 'recipe', nutrilog_checkins: 'check-in' }

function describeItem(entry) {
  const item = entry.after || entry.before || {}
  const verb = { insert: 'Added', update: 'Edited', delete: 'Deleted' }[entry.action] || entry.action
  const kind = ITEM_KIND[entry.tbl]
  if (entry.tbl === 'nutrilog_checkins') {
    const when = item.date ? new Date(item.date).toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' }) : entry.item_key
    const was = entry.action === 'update' && entry.before?.weight !== entry.after?.weight ? ` <span class="ca-dim">— ${escapeHtml(String(entry.before?.weight))}→${escapeHtml(String(entry.after?.weight))} kg</span>` : ''
    return `${verb} ${kind} <strong>${escapeHtml(String(item.weight ?? ''))} kg</strong> <span class="ca-dim">(${escapeHtml(when)})</span>${was}`
  }
  const list = item.meals || item.ingredients || []
  const kcal = Math.round(list.reduce((t, x) => t + (+x.kcal || 0), 0))
  return `${verb} ${kind} <strong>${escapeHtml(item.name || entry.item_key || '')}</strong> <span class="ca-dim">· ${list.length} ${entry.tbl === 'nutrilog_recipes' ? 'ingredients' : 'foods'} · ${kcal} kcal</span>`
}

function describe(entry) {
  if (entry.tbl === 'nutrilog_settings') return describeGoal(entry)
  if (ITEM_KIND[entry.tbl]) return describeItem(entry)
  const row = entry.after || entry.before || {}
  const verb = { insert: 'Added', update: 'Edited', delete: 'Deleted' }[entry.action] || entry.action
  const kind = entry.tbl === 'nutrilog_foods' ? 'food' : 'entry'
  const kcal = row.kcal != null ? ` · ${Math.round(row.kcal)} kcal` : ''
  const date = entry.tbl === 'nutrilog_entries' && row.date ? ` <span class="ca-dim">(${escapeHtml(row.date)})</span>` : ''
  let change = ''
  if (entry.action === 'update' && entry.before && entry.after) {
    const keys = ['name', 'serving', 'unit', 'kcal', 'protein', 'fat', 'carbs', 'fiber', 'date', 'time', 'cat']
      .filter(k => JSON.stringify(entry.before[k]) !== JSON.stringify(entry.after[k]))
    if (keys.length) change = ` <span class="ca-dim">— ${keys.map(k => `${k} ${escapeHtml(String(entry.before[k] ?? '–'))}→${escapeHtml(String(entry.after[k] ?? '–'))}`).join(', ')}</span>`
  }
  return `${verb} ${kind} <strong>${escapeHtml(row.name || '')}</strong>${kcal}${date}${change}`
}

const CSS = `
.ca { font-size: 13px; color: var(--text); }
.ca p { margin: 0 0 10px; line-height: 1.45; }
.ca-dim { color: var(--text3); }
.ca-label { font-size: 10.5px; text-transform: uppercase; letter-spacing: .5px; color: var(--text3); margin: 14px 0 6px; font-family: var(--fm); }
.ca-strong { font-weight: 600; }
.ca-row { display: flex; gap: 8px; flex-wrap: wrap; align-items: center; margin-top: 8px; }
.ca-head { display: flex; justify-content: space-between; align-items: center; gap: 10px; }
.ca input[type=email], .ca input[type=text] { flex: 1; min-width: 180px; box-sizing: border-box; width: 100%; padding: 9px 11px; border-radius: 10px;
  border: 1px solid var(--border); background: var(--bg3); color: var(--text); font: inherit; }
.ca-btn { font: inherit; font-size: 12.5px; font-weight: 600; padding: 8px 13px; border-radius: 10px; cursor: pointer;
  border: 1px solid var(--border); background: var(--bg3); color: var(--text); }
.ca-btn:disabled { opacity: .5; cursor: default; }
.ca-btn.danger { color: var(--red); border-color: var(--red); background: transparent; }
.ca-btn.accent { background: var(--accent); border-color: var(--accent); color: #fff; }
.ca-status { padding: 9px 11px; border-radius: 10px; background: var(--bg3); }
.ca-status.on { border: 1px solid var(--accent); }
.ca ol { margin: 6px 0 10px 18px; padding: 0; line-height: 1.5; }
.ca .mono { font-family: var(--fm); font-size: 12px; }
.ca-log-row { display: flex; justify-content: space-between; align-items: center; gap: 10px; padding: 8px 0; border-top: 1px solid var(--border); }
.ca-log-row:first-child { border-top: 0; }
.ca-log-row > :first-child { flex: 1; min-width: 0; overflow-wrap: anywhere; }
.ca-log-row > .ca-btn, .ca-log-row > .ca-dim { flex-shrink: 0; }
.ca-more { margin-top: 10px; }

/* banner: on every screen while Claude can edit (phone + desktop) */
.ca-banner { display: flex; align-items: center; justify-content: space-between; gap: 10px; flex-wrap: wrap;
  margin: 0 0 14px; padding: 9px 12px; border-radius: 12px; font-size: 13px; line-height: 1.4;
  background: color-mix(in srgb, var(--accent) 16%, transparent); border: 1px solid color-mix(in srgb, var(--accent) 45%, transparent); color: var(--text); }
.ca-banner[hidden] { display: none; }
#main > .ca-banner { margin: 0; } /* desktop: #main already spaces its children */
.ca-banner .ca-dim { display: block; font-size: 12px; }
.ca-banner-actions { display: flex; gap: 6px; margin-left: auto; }
.ca-banner button { font: inherit; font-size: 12.5px; font-weight: 600; padding: 5px 12px; border-radius: 8px; cursor: pointer; border: none; }
.ca-banner .ca-banner-log { background: transparent; color: var(--accent); }
.ca-banner .ca-banner-stop { background: var(--accent); color: var(--on-accent, #fff); }

/* activity page */
.ca-pager { display: flex; align-items: center; justify-content: space-between; gap: 10px; }
.ca-pager .ca-btn:disabled { opacity: .4; cursor: default; }
.ca-page { display: flex; flex-direction: column; gap: 14px; }
.ca-chips { display: flex; gap: 6px; flex-wrap: wrap; }
.ca-chip { font: inherit; font-size: 12.5px; font-weight: 600; padding: 6px 12px; border-radius: 999px; cursor: pointer;
  border: 1px solid var(--border); background: transparent; color: var(--text2); }
.ca-chip.active { background: var(--accent); border-color: var(--accent); color: var(--on-accent, #fff); }
.ca-day { font-size: 12px; font-weight: 700; color: var(--text2); margin: 6px 0 4px; }
.ca-group { border: 1px solid var(--border); border-radius: 12px; padding: 2px 12px; background: var(--bg3); }
.ca-tag { display: inline-block; font-size: 10.5px; font-weight: 700; padding: 1px 7px; border-radius: 6px; margin-right: 6px; vertical-align: 1px;
  background: color-mix(in srgb, var(--accent) 18%, transparent); color: var(--accent); }
.ca-tag.delete { background: color-mix(in srgb, var(--red) 18%, transparent); color: var(--red); }
.ca-undone { opacity: .55; }
`

function injectCss() {
  if (document.getElementById('ca-css')) return
  const s = document.createElement('style')
  s.id = 'ca-css'
  s.textContent = CSS
  document.head.appendChild(s)
}

// opts: profileId, profileName, confirm(message, label) → Promise<bool>, toast(msg)
export async function renderClaudeAccess(el, opts) {
  injectCss()
  const { profileId, profileName, confirm, toast, onOpenLog, onChanged } = opts
  el.classList.add('ca')
  el.innerHTML = '<div class="ca-dim">Loading…</div>'
  let d, log
  try {
    ;[d, log] = await Promise.all([fetchDelegate(), fetchLog(onOpenLog ? 8 : 30)])
  } catch (e) {
    el.innerHTML = e?.code === NOT_SET_UP || /does not exist|schema cache/i.test(e?.message || '')
      ? '<div class="ca-dim">Not set up yet — run the "Claude access" SQL (2026-11-25) from SUPABASE-SETUP.md in Supabase first.</div>'
      : `<div class="ca-dim">Couldn't load: ${escapeHtml(e?.message || String(e))}</div>`
    return
  }
  const rerender = () => { if (el.isConnected) renderClaudeAccess(el, opts) }
  const run = async (btn, fn, ok) => {
    if (btn) btn.disabled = true
    try { await fn(); if (ok) toast(ok); rerender(); onChanged?.() } catch (e) { toast(e?.message || 'Failed'); if (btn) btn.disabled = false }
  }

  if (!d) {
    el.innerHTML = `
      <p>Let Claude log and fix entries and foods, and adjust your settings, templates, recipes and check-ins, through its <strong>own</strong> account — never your login. It can only read until you open an editing window, and every change is listed here with Undo.</p>
      <ol>
        <li>Use the helper account you made for Coin, or make one (sign out → Create one, e.g. <span class="mono">you+claude@gmail.com</span>).</li>
        <li>Enter its email below. Access covers <strong>${escapeHtml(profileName || profileId)}</strong> and the food database.</li>
        <li>On your PC, run <span class="mono">node scripts/save-session.mjs</span> yourself and sign in as the helper.</li>
      </ol>
      <div class="ca-row"><input type="email" id="caEmail" placeholder="helper account email" autocomplete="off" /><button class="ca-btn accent" id="caConnect" type="button">Connect</button></div>`
    el.querySelector('#caConnect').onclick = (e) => {
      const email = el.querySelector('#caEmail').value.trim()
      if (!email.includes('@')) { toast('Enter the helper account email'); return }
      run(e.currentTarget, () => addDelegate(email, profileId), 'Helper connected — it can read now')
    }
    return
  }

  const open = isOpen(d)
  el.innerHTML = `
    <div class="ca-head">
      <div><div class="ca-label" style="margin-top:0">Helper account</div><div class="ca-strong">${escapeHtml(d.delegate_email)}</div>
        <div class="ca-dim">Profile: ${escapeHtml(d.profile_id)} · plus the food database</div></div>
      <button class="ca-btn danger" id="caRemove" type="button">Disconnect</button>
    </div>
    <div class="ca-label">Editing</div>
    ${open
      ? `<div class="ca-status on">On until <strong>${fmtUntil(d.edit_until)}</strong>${d.edit_note ? ` — ${escapeHtml(d.edit_note)}` : ''}</div>
         <div class="ca-row"><button class="ca-btn" id="caStop" type="button">Stop now</button></div>`
      : `<div class="ca-status">Off — Claude can read but not change anything.</div>
         <div class="ca-row"><input type="text" id="caNote" placeholder="What for? e.g. fix the chicken leg entry (optional)" /></div>
         <div class="ca-row">
           <button class="ca-btn" data-window="1h" type="button">1 hour</button>
           <button class="ca-btn" data-window="today" type="button">Rest of today</button>
           <button class="ca-btn" data-window="24h" type="button">24 hours</button>
         </div>`}
    <div class="ca-label">Claude activity</div>
    ${log.length ? `<div>${log.map(x => `
      <div class="ca-log-row">
        <div><div>${describe(x)}</div><div class="ca-dim">${new Date(x.created_at).toLocaleString('en-GB', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' })}</div></div>
        ${x.undone_at ? '<span class="ca-dim">Undone</span>' : `<button class="ca-btn ca-undo" data-id="${x.id}" type="button">Undo</button>`}
      </div>`).join('')}</div>` : '<div class="ca-dim">No changes yet.</div>'}
    ${onOpenLog ? '<button class="ca-btn ca-more" id="caAll" type="button">See all Claude activity</button>' : ''}`
  el.querySelector('#caAll')?.addEventListener('click', onOpenLog)

  el.querySelector('#caRemove').onclick = async (e) => {
    const btn = e.currentTarget
    if (!(await confirm(`Disconnect ${d.delegate_email}? It loses all access immediately. Its activity log stays here.`, 'Disconnect'))) return
    run(btn, () => removeDelegate(d.delegate_id), 'Helper disconnected')
  }
  el.querySelector('#caStop')?.addEventListener('click', (e) =>
    run(e.currentTarget, () => updateDelegate(d.delegate_id, { edit_until: null, edit_note: null }), 'Editing stopped'))
  el.querySelectorAll('[data-window]').forEach(btn => {
    btn.onclick = async () => {
      const now = new Date()
      const until = btn.dataset.window === '1h' ? new Date(now.getTime() + 3600e3)
        : btn.dataset.window === '24h' ? new Date(now.getTime() + 24 * 3600e3)
        : new Date(now.getFullYear(), now.getMonth(), now.getDate(), 23, 59, 59)
      const note = el.querySelector('#caNote')?.value.trim() || null
      if (!(await confirm(`Let Claude add, edit and delete ${d.profile_id}'s entries, foods, settings, templates, recipes and check-ins until ${fmtUntil(until.toISOString())}? Every change is listed here with Undo.`, 'Allow'))) return
      run(btn, () => updateDelegate(d.delegate_id, { edit_until: until.toISOString(), edit_note: note }), 'Editing on')
    }
  })
  el.querySelectorAll('.ca-undo').forEach(btn => {
    btn.onclick = () => run(btn, () => undoEntry(log.find(x => x.id === btn.dataset.id)), 'Undone')
  })
}

/* ── banner ── */

// One element the host keeps on screen (top of every phone screen, top of the
// desktop's main area). Visible only while an editing window is open; hides
// itself the moment it ends. refresh() re-reads the grant.
export function createClaudeBanner({ onOpenLog, onStopped, toast }) {
  injectCss()
  const el = document.createElement('div')
  el.className = 'ca-banner'
  el.setAttribute('role', 'status')
  el.hidden = true
  let d = null
  let timer = null

  const draw = () => {
    clearTimeout(timer)
    if (!isOpen(d)) { el.hidden = true; el.innerHTML = ''; return }
    el.hidden = false
    el.innerHTML = `
      <span>Claude can edit your entries, foods, settings, templates, recipes and check-ins until <strong>${fmtUntil(d.edit_until)}</strong>${d.edit_note ? `<span class="ca-dim">${escapeHtml(d.edit_note)}</span>` : ''}</span>
      <span class="ca-banner-actions">
        ${onOpenLog ? '<button type="button" class="ca-banner-log" data-act="log">Activity</button>' : ''}
        <button type="button" class="ca-banner-stop" data-act="stop">Stop</button>
      </span>`
    timer = setTimeout(draw, Math.min(new Date(d.edit_until) - Date.now() + 1000, 2 ** 31 - 1))
  }

  el.onclick = async (e) => {
    const btn = e.target.closest('button')
    const act = btn?.dataset.act
    if (act === 'log') onOpenLog()
    if (act !== 'stop' || !d) return
    btn.disabled = true
    try {
      await updateDelegate(d.delegate_id, { edit_until: null, edit_note: null })
      d = { ...d, edit_until: null, edit_note: null }
      draw()
      toast?.('Claude editing stopped')
      onStopped?.()
    } catch (err) {
      toast?.(err?.message || 'Failed to stop')
      btn.disabled = false
    }
  }

  return {
    el,
    async refresh() {
      try { d = await fetchDelegate() } catch { d = null } // not set up / signed out: no banner
      draw()
    },
    clear() { d = null; draw() },
  }
}

/* ── full activity page ── */

const PAGE = 20

// One page of the log, newest first, filtered on the server, with the total
// so the pager can say "Page 2 of 7".
async function fetchLogPage(page, action) {
  let q = supa.from('nutrilog_delegate_log').select('*', { count: 'exact' }).order('created_at', { ascending: false })
  if (action !== 'all') q = q.eq('action', action)
  const { data, error, count } = await q.range(page * PAGE, page * PAGE + PAGE - 1)
  if (error) throw error
  return { rows: data || [], total: count ?? (data || []).length }
}
const FILTERS = [['all', 'All'], ['insert', 'Added'], ['update', 'Edited'], ['delete', 'Deleted']]
const localDay = iso => todayStr(new Date(iso))
const clock = iso => new Date(iso).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })

// Every change the helper ever made, newest first, grouped by day, with Undo.
// opts: toast(msg), onDataChanged() after an Undo (so the host reloads entries)
export async function renderClaudeLog(el, opts) {
  injectCss()
  const { toast, onDataChanged } = opts
  el.classList.add('ca', 'ca-page')
  el.innerHTML = '<div class="ca-dim">Loading…</div>'
  let d
  let rows = []
  let total = 0
  let page = 0
  let filter = 'all'

  const load = async () => {
    const r = await fetchLogPage(page, filter)
    rows = r.rows
    total = r.total
  }
  const go = async (p, f = filter) => {
    const prev = [page, filter]
    page = p; filter = f
    try { await load() } catch (err) { [page, filter] = prev; toast?.(err?.message || 'Failed to load') }
    draw()
    el.scrollIntoView?.({ block: 'start' })
  }
  try {
    ;[d] = await Promise.all([fetchDelegate(), load()])
  } catch (e) {
    el.innerHTML = e?.code === NOT_SET_UP || /does not exist|schema cache/i.test(e?.message || '')
      ? '<div class="ca-dim">Not set up yet. Run the "Claude access" SQL (2026-11-25) from SUPABASE-SETUP.md in Supabase first.</div>'
      : `<div class="ca-dim">Couldn't load: ${escapeHtml(e?.message || String(e))}</div>`
    return
  }

  const draw = () => {
    if (!el.isConnected) return
    const shown = rows
    const pages = Math.max(1, Math.ceil(total / PAGE))
    const days = []
    for (const x of shown) {
      const day = localDay(x.created_at)
      if (days[days.length - 1]?.day !== day) days.push({ day, items: [] })
      days[days.length - 1].items.push(x)
    }
    const status = !d ? 'No helper connected. Connect one in Settings → Claude access.'
      : isOpen(d) ? `Editing is <strong>on</strong> until <strong>${fmtUntil(d.edit_until)}</strong>${d.edit_note ? ` · ${escapeHtml(d.edit_note)}` : ''}`
      : `Editing is off. ${escapeHtml(d.delegate_email)} can read ${escapeHtml(d.profile_id)}'s log but not change it.`
    el.innerHTML = `
      <div class="ca-status ${isOpen(d) ? 'on' : ''}">${status}</div>
      <div class="ca-chips">${FILTERS.map(([id, label]) => `<button type="button" class="ca-chip ${filter === id ? 'active' : ''}" data-f="${id}">${label}${filter === id ? ` ${total}` : ''}</button>`).join('')}</div>
      ${days.length ? days.map(g => `
        <div>
          <div class="ca-day">${escapeHtml(dateHeaderLabel(g.day))}</div>
          <div class="ca-group">${g.items.map(x => `
            <div class="ca-log-row ${x.undone_at ? 'ca-undone' : ''}">
              <div><span class="ca-tag ${x.action}">${clock(x.created_at)}</span>${describe(x)}</div>
              ${x.undone_at ? '<span class="ca-dim">Undone</span>' : `<button class="ca-btn ca-undo" data-id="${x.id}" type="button">Undo</button>`}
            </div>`).join('')}</div>
        </div>`).join('') : `<div class="ca-dim">${rows.length ? 'Nothing of this kind.' : 'Claude has not changed anything yet.'}</div>`}
      ${pages > 1 ? `<nav class="ca-pager" aria-label="Pages">
        <button class="ca-btn" id="caPrev" type="button" ${page === 0 ? 'disabled' : ''}>‹ Newer</button>
        <span class="ca-dim">Page ${page + 1} of ${pages}</span>
        <button class="ca-btn" id="caNext" type="button" ${page >= pages - 1 ? 'disabled' : ''}>Older ›</button>
      </nav>` : ''}`

    el.querySelectorAll('.ca-chip').forEach(b => { b.onclick = () => { if (b.dataset.f !== filter) go(0, b.dataset.f) } })
    el.querySelector('#caPrev')?.addEventListener('click', () => go(page - 1))
    el.querySelector('#caNext')?.addEventListener('click', () => go(page + 1))
    el.querySelectorAll('.ca-undo').forEach(btn => {
      btn.onclick = async () => {
        btn.disabled = true
        const entry = rows.find(x => x.id === btn.dataset.id)
        try {
          await undoEntry(entry)
          entry.undone_at = new Date().toISOString()
          toast?.('Undone')
          draw()
          onDataChanged?.()
        } catch (err) {
          toast?.(err?.message || 'Undo failed')
          btn.disabled = false
        }
      }
    })
  }
  draw()
}
