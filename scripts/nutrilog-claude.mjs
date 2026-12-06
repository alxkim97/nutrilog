// Claude's command-line access to NutriLog, as the HELPER account saved by
// scripts/save-session.mjs — never the owner's login. The database limits it to
// what Settings → Claude access allows:
//   read   the connected profile's entries, settings, templates, recipes, check-ins
//          + the food database, while connected
//   write  change those only while an editing window is open (settings, templates,
//          recipes and check-ins only through checked functions, one item at a time)
// Every write is logged (nutrilog_delegate_log) and undoable in Settings.
//
//   node scripts/nutrilog-claude.mjs status
//   node scripts/nutrilog-claude.mjs day [YYYY-MM-DD]                 entries + totals (default today)
//   node scripts/nutrilog-claude.mjs days --from YYYY-MM-DD [--to …]  daily totals
//   node scripts/nutrilog-claude.mjs foods [text]                     search the food database
//   node scripts/nutrilog-claude.mjs add-entry '<json>'               date/time default to now
//   node scripts/nutrilog-claude.mjs edit-entry <id> '<json>'         changed fields only
//   node scripts/nutrilog-claude.mjs delete-entry <id>
//   node scripts/nutrilog-claude.mjs add-food '<json>'
//   node scripts/nutrilog-claude.mjs edit-food <id> '<json>'
//   node scripts/nutrilog-claude.mjs delete-food <id>
//   node scripts/nutrilog-claude.mjs dump foods|entries [--from …] [--to …] [--out file]   raw JSON (read-only)
//   node scripts/nutrilog-claude.mjs bulk-edit-foods <file.json>      fill missing sugar/addedSugar/satFat (never overwrites)
//   node scripts/nutrilog-claude.mjs fill-entries [--from …] [--to …] [--apply]   copy food sugar/addedSugar/satFat onto past entries (dry run by default)
//   node scripts/nutrilog-claude.mjs fix-units [renames.json] [--apply]   fill blank entry units from the food; rename units (dry run by default)
//   node scripts/nutrilog-claude.mjs photos [--all] [--out DIR]       photo inbox: downloads pending photos
//   node scripts/nutrilog-claude.mjs mark-photo <id> logged <entryId…>  (or: mark-photo <id> pending)
//   node scripts/nutrilog-claude.mjs settings [--json]                goal, plan, body stats, targets (read-only)
//   node scripts/nutrilog-claude.mjs set-settings '<json>' [--apply] [--confirmed]   change settings (dry run by default; alias set-goal)
//   node scripts/nutrilog-claude.mjs templates|recipes [text] [--json]   list (read-only); --json = full items
//   node scripts/nutrilog-claude.mjs checkins [--json]                 weight check-ins (read-only)
//   node scripts/nutrilog-claude.mjs set-item templates|recipes|checkins <key> '<json>'|null [--apply] [--confirmed]
//          add / replace / delete ONE item (dry run by default). key = tpl_… / r_… id, or the
//          check-in's date stamp exactly as `checkins` shows it. The JSON is the WHOLE new item.
// Settings workflow: `settings` → propose the change to the user → `set-settings` (dry run:
// shows before → after and anything that needs their OK) → after they agree,
// `set-goal … --apply`. Add --confirmed ONLY after the user said yes to the listed
// "needs your OK" items. Keys: goal (recomp|-200|-500|0|300 — "300" = Lean Bulk),
// goalwt, weeks, planStartDate, lifetime, bodyfat, weight, height, age, gender,
// activity (1.2|1.375|1.55|1.725|1.9 only), kcalMin, kcalMax, protein/carbs/fat/fiber
// + …Min/…Max, satFatPct, addedSugarCap, cholesterolManagement, checkinFreq,
// reminderEnabled/Time, displayName, theme, variant, macroOrder, streakOrder,
// streakMacros, templateOrder, widgetHide, showWeightWidget, dayNotes {date: note|null}
// (merged per date); v3 (Phase 2, needs the "v3 Phase 2" SQL): goalType (lose|maintain|build),
// goalDate (YYYY-MM-DD|null), maintKcal, maintWeeks. Not savedAt / deletedDates / preV3.
// Targets follow automatically when a goal input changes: on a v3 profile (has goalType,
// custom numbers off) every target key from the v3 engine (targetsFor); otherwise
// kcalTarget from the old desktop formula. Changing macros turns on "custom
// macros". All logged + undoable. After a change, the user restarts the desktop app
// before editing there (it doesn't re-read settings while open, until the next release).
// Photo workflow: `photos` → look at each file → match foods (`foods <text>`) or
// estimate → add-entry with date/time = the photo's "taken" time and
// notes "from photo, est." → mark-photo <id> logged <new entry ids>. Ask the
// user about anything you can't identify. The note on a photo ("ate half") counts.
// Entry JSON: name, serving, unit, kcal, protein, fat, carbs, fiber, cat
// (breakfast|lunch|dinner|snack…), time "HH:MM", date, notes, plus optional
// sugar / addedSugar / satFat (grams; leave out if unknown — never 0).
// Food JSON: name, serving, unit, kcal, protein, fat, carbs, fiber, type, sugar, satFat.
import { createClient } from '@supabase/supabase-js'
import { readFileSync, writeFileSync, existsSync, mkdirSync } from 'fs'
import { tmpdir } from 'os'
import { fileURLToPath } from 'url'
import { dirname, join } from 'path'
import { entryToRow, foodToRow, rowToEntry, rowToFood } from '../src/rowsShape.js'
import { kcalTargetFor, KCAL_INPUTS, targetsFor, targetKeys, maintenanceOf } from '../src/goalCalc.js'

const SESSION_PATH = join(dirname(fileURLToPath(import.meta.url)), '..', '.nutrilog-session.json')
const SUPA_URL = 'https://jpsisvaprkrcyvwnmasb.supabase.co'
const SUPA_KEY = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6Impwc2lzdmFwcmtyY3l2d25tYXNiIiwicm9sZSI6ImFub24iLCJpYXQiOjE3Nzc5MDM3NDgsImV4cCI6MjA5MzQ3OTc0OH0.Q7kmjiYSayzFJkjH42RoEXhbr9hjI9lXaDmX5Es4D4M'

const fail = (msg) => { console.error(msg); process.exit(1) }
const parseJson = (s) => { if (!s) fail('Missing JSON argument'); try { return JSON.parse(s) } catch (e) { fail('Invalid JSON: ' + e.message) } }
const pad = n => String(n).padStart(2, '0')
const today = () => { const d = new Date(); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}` }
const nowTime = () => { const d = new Date(); return `${pad(d.getHours())}:${pad(d.getMinutes())}` }
const localDate = d => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`
const localTime = d => `${pad(d.getHours())}:${pad(d.getMinutes())}`
const r1 = n => Math.round((Number(n) || 0) * 10) / 10
const opt = (args, name) => { const i = args.indexOf('--' + name); return i >= 0 ? args[i + 1] : undefined }

async function connect() {
  if (!existsSync(SESSION_PATH)) fail('No helper session — ask the user to run: node scripts/save-session.mjs')
  const saved = JSON.parse(readFileSync(SESSION_PATH, 'utf8'))
  const supa = createClient(SUPA_URL, SUPA_KEY, { auth: { persistSession: false } })
  const { data, error } = await supa.auth.setSession({ access_token: saved.access_token, refresh_token: saved.refresh_token })
  if (error) fail('Helper session expired — ask the user to re-run: node scripts/save-session.mjs\n' + error.message)
  // refresh tokens rotate: keep the newest one
  writeFileSync(SESSION_PATH, JSON.stringify({ access_token: data.session.access_token, refresh_token: data.session.refresh_token, saved_at: new Date().toISOString(), email: data.user.email }, null, 2))
  const { data: grants, error: gErr } = await supa.from('nutrilog_delegates').select('*').eq('delegate_id', data.user.id)
  if (gErr) fail(gErr.message)
  if (!grants.length) fail(`${data.user.email} isn't connected — the user enters it in NutriLog → Settings → Claude access.`)
  const grant = grants[0]
  return { supa, me: data.user, grant, owner: grant.owner_id, profile: grant.profile_id, editOpen: !!grant.edit_until && new Date(grant.edit_until) > new Date() }
}

function requireEdit(ctx) {
  if (!ctx.editOpen) fail('Editing is off — ask the user to open a window in Settings → Claude access.')
}

const fmtEntry = e => `${e.time || '--:--'} ${String(e.cat || '').padEnd(9)} ${e.name} — ${r1(e.serving)} ${e.unit || ''} · ${r1(e.kcal)} kcal P${r1(e.protein)} F${r1(e.fat)} C${r1(e.carbs)} Fi${r1(e.fiber)}${e.sugar != null ? ` S${r1(e.sugar)}` : ''}${e.satFat != null ? ` SF${r1(e.satFat)}` : ''}${e.notes ? ` (${e.notes})` : ''}  [${e.id}]`
const fmtFood = f => `${f.name} — ${r1(f.serving)} ${f.unit || ''} · ${r1(f.kcal)} kcal P${r1(f.protein)} F${r1(f.fat)} C${r1(f.carbs)} Fi${r1(f.fiber)}${f.type ? ` [${f.type}]` : ''} · used ${f._uses}  [${f.id}]`
const totalsLine = list => { const t = k => r1(list.reduce((a, e) => a + (Number(e[k]) || 0), 0)); return `${t('kcal')} kcal · P ${t('protein')} · F ${t('fat')} · C ${t('carbs')} · Fi ${t('fiber')}` }

async function getRow(ctx, table, id) {
  const { data, error } = await ctx.supa.from(table).select('*').eq('id', id).maybeSingle()
  if (error) fail(error.message)
  if (!data) fail(`No ${table === 'nutrilog_foods' ? 'food' : 'entry'} ${id} visible to the helper.`)
  return data
}

async function readAll(build) {
  const rows = []
  for (let from = 0; ; from += 1000) {
    const { data, error } = await build().range(from, from + 999)
    if (error) fail(error.message)
    rows.push(...data)
    if (data.length < 1000) return rows
  }
}

const commands = {
  async status(ctx) {
    console.log(`Helper: ${ctx.me.email}`)
    console.log(`Profile: ${ctx.profile} (+ food database)`)
    console.log(`Editing: ${ctx.editOpen ? `on until ${new Date(ctx.grant.edit_until).toLocaleString('en-GB')}${ctx.grant.edit_note ? ' — ' + ctx.grant.edit_note : ''}` : 'off (read only)'}`)
  },

  async day(ctx, [date = today()]) {
    const { data, error } = await ctx.supa.from('nutrilog_entries').select('*')
      .eq('user_id', ctx.owner).eq('profile_id', ctx.profile).eq('date', date)
      .order('time', { ascending: true, nullsFirst: true }).order('created_at')
    if (error) fail(error.message)
    const list = data.map(rowToEntry)
    console.log(`${date} — ${list.length} entr${list.length === 1 ? 'y' : 'ies'}`)
    list.forEach(e => console.log('  ' + fmtEntry(e)))
    console.log(`Total: ${totalsLine(list)}`)
  },

  async days(ctx, args) {
    const from = opt(args, 'from') || fail('--from YYYY-MM-DD is required')
    const to = opt(args, 'to') || today()
    const rows = await readAll(() => ctx.supa.from('nutrilog_entries').select('*')
      .eq('user_id', ctx.owner).eq('profile_id', ctx.profile).gte('date', from).lte('date', to).order('date').order('id'))
    const byDate = new Map()
    for (const r of rows) { if (!byDate.has(r.date)) byDate.set(r.date, []); byDate.get(r.date).push(rowToEntry(r)) }
    for (const [d, list] of byDate) console.log(`${d}  ${String(list.length).padStart(2)} entries  ${totalsLine(list)}`)
  },

  async foods(ctx, [q = '']) {
    const rows = await readAll(() => ctx.supa.from('nutrilog_foods').select('*').eq('user_id', ctx.owner).order('name').order('id'))
    const needle = q.toLowerCase()
    const list = rows.map(rowToFood).filter(f => !needle || f.name.toLowerCase().includes(needle))
    list.forEach(f => console.log(fmtFood(f)))
    console.log(`${list.length} food(s)`)
  },

  // Raw JSON to a file, for bulk analysis (read-only).
  async dump(ctx, args) {
    const what = args[0]
    const out = opt(args, 'out') || join(tmpdir(), `nutrilog-${what}.json`)
    let list
    if (what === 'foods') {
      list = (await readAll(() => ctx.supa.from('nutrilog_foods').select('*').eq('user_id', ctx.owner).order('name').order('id'))).map(rowToFood)
    } else if (what === 'entries') {
      const from = opt(args, 'from') || '2000-01-01', to = opt(args, 'to') || today()
      list = (await readAll(() => ctx.supa.from('nutrilog_entries').select('*').eq('user_id', ctx.owner).eq('profile_id', ctx.profile)
        .gte('date', from).lte('date', to).order('date').order('id'))).map(rowToEntry)
    } else fail('Usage: dump foods|entries [--from YYYY-MM-DD] [--to YYYY-MM-DD] [--out file]')
    writeFileSync(out, JSON.stringify(list, null, 1))
    console.log(`${list.length} ${what} → ${out}`)
  },

  // Fill MISSING fields on many foods at once: file = { "<exact food name>": { sugar, addedSugar, satFat }, … }.
  // A field that already has a value (e.g. from a real label) is never overwritten.
  async 'bulk-edit-foods'(ctx, [file]) {
    requireEdit(ctx)
    if (!file) fail('Usage: bulk-edit-foods <file.json>')
    const patches = JSON.parse(readFileSync(file, 'utf8'))
    const rows = await readAll(() => ctx.supa.from('nutrilog_foods').select('*').eq('user_id', ctx.owner).order('name').order('id'))
    const byName = new Map(rows.map(r => [r.name, r]))
    let changed = 0, same = 0
    const missing = []
    for (const [name, patch] of Object.entries(patches)) {
      const row = byName.get(name)
      if (!row) { missing.push(name); continue }
      const before = rowToFood(row)
      const fill = Object.fromEntries(Object.entries(patch).filter(([k]) => before[k] === undefined || before[k] === null))
      if (!Object.keys(fill).length) { same++; continue }
      const { error } = await ctx.supa.from('nutrilog_foods').update(foodToRow({ ...before, ...fill })).eq('id', row.id)
      if (error) { console.log(`FAILED ${name}: ${error.message}`); continue }
      changed++
    }
    console.log(`Updated ${changed} food(s); ${same} already had every value; ${missing.length} name(s) not found.`)
    missing.forEach(n => console.log('  not found: ' + n))
  },

  // Copy sugar / addedSugar / satFat from the food database onto past entries of the same name, scaled to
  // the amount eaten (serving ratio when units match, else kcal ratio). Fills MISSING fields only.
  // Dry run unless --apply.  Options: --from YYYY-MM-DD  --to YYYY-MM-DD
  async 'fill-entries'(ctx, args) {
    const apply = args.includes('--apply')
    if (apply) requireEdit(ctx)
    const FIELDS = ['sugar', 'addedSugar', 'satFat']
    const foods = (await readAll(() => ctx.supa.from('nutrilog_foods').select('*').eq('user_id', ctx.owner).order('name').order('id'))).map(rowToFood)
    const byName = new Map(foods.map(f => [f.name.trim().toLowerCase(), f]))
    const from = opt(args, 'from') || '2000-01-01', to = opt(args, 'to') || today()
    const rows = await readAll(() => ctx.supa.from('nutrilog_entries').select('*').eq('user_id', ctx.owner).eq('profile_id', ctx.profile)
      .gte('date', from).lte('date', to).order('date').order('id'))
    const jobs = []
    let noFood = 0, foodLacks = 0
    for (const row of rows) {
      const e = rowToEntry(row)
      const need = FIELDS.filter(k => e[k] === undefined || e[k] === null)
      if (!need.length) continue
      const f = byName.get(String(e.name).trim().toLowerCase())
      if (!f) { noFood++; continue }
      const have = need.filter(k => f[k] !== undefined && f[k] !== null)
      if (!have.length) { foodLacks++; continue }
      let r = 1
      if (e.unit && e.unit === f.unit && Number(e.serving) > 0 && Number(f.serving) > 0) r = Number(e.serving) / Number(f.serving)
      else if (Number(e.kcal) > 0 && Number(f.kcal) > 0) r = Number(e.kcal) / Number(f.kcal)
      r = Math.min(Math.max(r, 0), 50)
      const fill = Object.fromEntries(have.map(k => [k, Math.round(Number(f[k]) * r * 10) / 10]))
      jobs.push({ id: row.id, e, fill })
    }
    console.log(`${rows.length} entries in range · ${jobs.length} can be filled · ${foodLacks} skipped (food has no values — labelled item) · ${noFood} skipped (no food with that name)`)
    if (!apply) {
      jobs.slice(0, 6).forEach(j => console.log(`  e.g. ${j.e.date} ${j.e.name} ${j.e.serving}${j.e.unit || ''} → ${JSON.stringify(j.fill)}`))
      console.log('Dry run — add --apply to write.')
      return
    }
    let done = 0, failed = 0
    const queue = [...jobs]
    const worker = async () => {
      while (queue.length) {
        const j = queue.shift()
        const merged = { ...j.e, ...j.fill }
        const { error } = await ctx.supa.from('nutrilog_entries').update(entryToRow(merged, { profileId: ctx.profile, date: merged.date })).eq('id', j.id)
        if (error) { failed++; if (failed <= 3) console.log('FAILED', j.e.name, error.message) } else done++
      }
    }
    await Promise.all(Array.from({ length: 6 }, worker))
    console.log(`Updated ${done} entr${done === 1 ? 'y' : 'ies'}${failed ? `, ${failed} failed` : ''}.`)
  },

  // Fix units. (1) Entries with a blank unit get their food's unit, but only when the entry's kcal agrees with the
  // food at that amount (within 20%); the rest are listed. (2) Optional renames file:
  // [{ "unit": "pounch", "to": "pouch", "name": "<only this food, optional>" }] applied to foods AND entries.
  // Dry run unless --apply.
  async 'fix-units'(ctx, args) {
    const apply = args.includes('--apply')
    if (apply) requireEdit(ctx)
    const file = args.find(a => !a.startsWith('--'))
    const renames = file ? JSON.parse(readFileSync(file, 'utf8')) : []
    const foodRows = await readAll(() => ctx.supa.from('nutrilog_foods').select('*').eq('user_id', ctx.owner).order('name').order('id'))
    const foods = foodRows.map(rowToFood)
    const byName = new Map(foods.map(f => [f.name.trim().toLowerCase(), f]))
    const entryRows = await readAll(() => ctx.supa.from('nutrilog_entries').select('*').eq('user_id', ctx.owner).eq('profile_id', ctx.profile).order('date').order('id'))
    const entryJobs = [], foodJobs = [], review = []
    for (const row of entryRows) {
      const e = rowToEntry(row)
      let unit = e.unit
      for (const r of renames) if (e.unit === r.unit && (!r.name || r.name === e.name)) unit = r.to
      if (!String(e.unit || '').trim()) {
        const f = byName.get(String(e.name).trim().toLowerCase())
        const expected = f && Number(f.serving) > 0 ? Number(f.kcal) * Number(e.serving) / Number(f.serving) : NaN
        const agrees = f && ((Number(e.kcal) === 0 && Number(f.kcal) === 0) || Math.abs(Number(e.kcal) - expected) <= 0.2 * Math.max(Number(e.kcal), 1))
        if (agrees) unit = f.unit
        else { review.push(`${e.date} ${e.name} — ${e.serving} (no unit), ${r1(e.kcal)} kcal; food says ${f ? `${f.serving} ${f.unit} = ${r1(f.kcal)} kcal` : 'no such food'}`); continue }
      }
      if (unit !== e.unit) entryJobs.push({ id: row.id, e, unit })
    }
    for (const row of foodRows) {
      const f = rowToFood(row)
      let unit = f.unit
      for (const r of renames) if (f.unit === r.unit && (!r.name || r.name === f.name)) unit = r.to
      if (unit !== f.unit) foodJobs.push({ id: row.id, f, unit })
    }
    console.log(`${entryJobs.length} entr${entryJobs.length === 1 ? 'y' : 'ies'} and ${foodJobs.length} food(s) to change · ${review.length} entr${review.length === 1 ? 'y' : 'ies'} need review`)
    const tally = new Map()
    for (const j of entryJobs) { const k = `${j.e.unit || '(blank)'} → ${j.unit}`; tally.set(k, (tally.get(k) || 0) + 1) }
    for (const [k, n] of tally) console.log(`  entries ${k}: ${n}`)
    foodJobs.forEach(j => console.log(`  food ${j.f.name}: ${j.f.unit} → ${j.unit}`))
    review.forEach(r => console.log('  REVIEW ' + r))
    if (!apply) { console.log('Dry run — add --apply to write.'); return }
    let done = 0, failed = 0
    const queue = [...entryJobs.map(j => ({ kind: 'e', ...j })), ...foodJobs.map(j => ({ kind: 'f', ...j }))]
    const worker = async () => {
      while (queue.length) {
        const j = queue.shift()
        const q = j.kind === 'e'
          ? ctx.supa.from('nutrilog_entries').update(entryToRow({ ...j.e, unit: j.unit }, { profileId: ctx.profile, date: j.e.date })).eq('id', j.id)
          : ctx.supa.from('nutrilog_foods').update(foodToRow({ ...j.f, unit: j.unit })).eq('id', j.id)
        const { error } = await q
        if (error) { failed++; if (failed <= 3) console.log('FAILED', error.message) } else done++
      }
    }
    await Promise.all(Array.from({ length: 6 }, worker))
    console.log(`Updated ${done}${failed ? `, ${failed} failed` : ''}.`)
  },

  async 'add-entry'(ctx, [json]) {
    requireEdit(ctx)
    const e = parseJson(json)
    if (!e.name) fail('Missing name')
    const date = e.date || today()
    const row = { ...entryToRow({ time: nowTime(), ...e }, { profileId: ctx.profile, date }), user_id: ctx.owner }
    const { data, error } = await ctx.supa.from('nutrilog_entries').insert(row).select().single()
    if (error) fail(error.message)
    console.log(`Added (${date}): ${fmtEntry(rowToEntry(data))}`)
  },

  async 'edit-entry'(ctx, [id, json]) {
    requireEdit(ctx)
    const before = rowToEntry(await getRow(ctx, 'nutrilog_entries', id))
    const merged = { ...before, ...parseJson(json) }
    const { data, error } = await ctx.supa.from('nutrilog_entries')
      .update(entryToRow(merged, { profileId: ctx.profile, date: merged.date })).eq('id', id).select().single()
    if (error) fail(error.message)
    console.log(`Edited: ${fmtEntry(before)}\n    →  ${fmtEntry(rowToEntry(data))}`)
  },

  async 'delete-entry'(ctx, [id]) {
    requireEdit(ctx)
    const before = rowToEntry(await getRow(ctx, 'nutrilog_entries', id))
    const { error } = await ctx.supa.from('nutrilog_entries').delete().eq('id', id)
    if (error) fail(error.message)
    console.log(`Deleted (${before.date}): ${fmtEntry(before)}`)
  },

  async 'add-food'(ctx, [json]) {
    requireEdit(ctx)
    const f = parseJson(json)
    if (!String(f.name || '').trim()) fail('Missing name')
    const { data, error } = await ctx.supa.from('nutrilog_foods').insert({ ...foodToRow(f), user_id: ctx.owner }).select().single()
    if (error) fail(error.code === '23505' ? `A food named "${f.name}" already exists — use edit-food.` : error.message)
    console.log(`Added food: ${fmtFood(rowToFood(data))}`)
  },

  async 'edit-food'(ctx, [id, json]) {
    requireEdit(ctx)
    const before = rowToFood(await getRow(ctx, 'nutrilog_foods', id))
    const merged = { ...before, ...parseJson(json) }
    const { data, error } = await ctx.supa.from('nutrilog_foods').update(foodToRow(merged)).eq('id', id).select().single()
    if (error) fail(error.code === '23505' ? 'Another food already has that name.' : error.message)
    console.log(`Edited food: ${fmtFood(before)}\n         →  ${fmtFood(rowToFood(data))}`)
  },

  async 'delete-food'(ctx, [id]) {
    requireEdit(ctx)
    const before = rowToFood(await getRow(ctx, 'nutrilog_foods', id))
    const { error } = await ctx.supa.from('nutrilog_foods').delete().eq('id', id)
    if (error) fail(error.message)
    console.log(`Deleted food: ${fmtFood(before)}`)
  },

  async photos(ctx, args) {
    let q = ctx.supa.from('nutrilog_photos').select('*').eq('user_id', ctx.owner).eq('profile_id', ctx.profile)
      .gt('expires_at', new Date().toISOString()).order('taken_at')
    if (!args.includes('--all')) q = q.eq('status', 'pending')
    const { data, error } = await q
    if (error) fail(error.code === '42P01' || error.code === 'PGRST205' ? 'Photo inbox not set up — the user runs the 2026-11-28 SQL.' : error.message)
    if (!data.length) { console.log('No photos waiting.'); return }
    const out = opt(args, 'out') || join(tmpdir(), 'nutrilog-photos')
    mkdirSync(out, { recursive: true })
    for (const p of data) {
      const t = new Date(p.taken_at)
      const file = join(out, `${p.id}.jpg`)
      const { data: blob, error: dlErr } = await ctx.supa.storage.from('nutrilog-photos').download(p.path)
      if (dlErr) { console.log(`${p.id}  download failed: ${dlErr.message}`); continue }
      writeFileSync(file, Buffer.from(await blob.arrayBuffer()))
      console.log(`[${p.id}] ${p.status}  taken ${localDate(t)} ${localTime(t)} (${p.time_source})${p.note ? `  note: "${p.note}"` : ''}${p.entry_ids?.length ? `  entries: ${p.entry_ids.join(' ')}` : ''}`)
      console.log(`    ${file}`)
    }
    console.log(`${data.length} photo(s). Log at the taken date/time, notes "from photo, est.".`)
  },

  async 'mark-photo'(ctx, [id, status, ...entryIds]) {
    requireEdit(ctx)
    if (!id || !['logged', 'pending'].includes(status)) fail('Usage: mark-photo <id> logged <entryId…> | mark-photo <id> pending')
    if (status === 'logged' && !entryIds.length) fail('Give the entry ids made from this photo')
    const { data, error } = await ctx.supa.from('nutrilog_photos')
      .update({ status, entry_ids: status === 'logged' ? entryIds : [] }).eq('id', id).select().maybeSingle()
    if (error) fail(error.message)
    if (!data) fail(`No photo ${id} visible to the helper (expired, dismissed, or wrong id).`)
    console.log(`Photo ${id} → ${data.status}${data.entry_ids.length ? ` (${data.entry_ids.length} entr${data.entry_ids.length === 1 ? 'y' : 'ies'})` : ''}`)
  },

  async settings(ctx, args = []) {
    const s = await readSettings(ctx)
    const v = k => (s[k] == null || s[k] === '' ? '–' : s[k])
    const range = m => `${v(m)} (${v(m + 'Min')}–${v(m + 'Max')})`
    console.log(`Profile ${ctx.profile} — saved ${s.savedAt ? new Date(s.savedAt).toLocaleString('en-GB') : '?'}`)
    console.log(`Body:   ${v('weight')} kg · ${v('height')} cm · age ${v('age')} · ${v('gender')} · body fat ${v('bodyfat')}% · activity ×${v('activity')}`)
    console.log(`Goal:   ${GOAL_NAMES[s.goal] || v('goal')} · target weight ${v('goalwt')} kg · ${v('weeks')} wk from ${v('planStartDate')}${s.lifetime ? ' · lifetime mode' : ''}`)
    if (s.goalType) console.log(`v3:     ${s.goalType} · maintenance ${maintenanceOf(s)}${s.maintWeeks ? ` (learned, ${s.maintWeeks} wk)` : ''}${s.goalDate ? ` · by ${s.goalDate}` : ''} · engine now: ${targetsFor(s).kcal.target}${s.preV3 ? ' · preV3 kept' : ''}`)
    console.log(`kcal:   target ${v('kcalTarget')} (${s.goalType ? 'v2 ' : ''}formula now: ${kcalTargetFor(s)}) · range ${v('kcalMin')}–${v('kcalMax')}`)
    console.log(`Macros: P ${range('protein')} · C ${range('carbs')} · F ${range('fat')} · Fi ${range('fiber')} g${s.macroCustomized ? ' · custom' : ' · auto'}${s.cholesterolManagement ? ' · cholesterol mgmt ON' : ''}`)
    console.log(`Caps:   added sugar ${s.addedSugarCap ?? 25} g · sat fat ${s.satFatPct ?? 10}% kcal`)
    if (args.includes('--json')) console.log(JSON.stringify(s, null, 2))
  },

  async 'set-settings'(ctx, args) {
    const patch = parseJson(args.find(a => !a.startsWith('--')))
    const apply = args.includes('--apply'), confirmed = args.includes('--confirmed')
    if (apply) requireEdit(ctx)
    const s = await readSettings(ctx)
    // Keep the targets in step when a goal input changes: v3 engine on a v3 profile,
    // else the kcal target from the old desktop formula.
    const merged = { ...s, ...patch }
    const V3_INPUTS = ['goalType', 'maintKcal', 'goalwt', 'weight', 'bodyfat', 'cholesterolManagement', 'cholesterolPct', 'macroCustomized']
    if (merged.goalType && !merged.macroCustomized) {
      if (Object.keys(patch).some(k => V3_INPUTS.includes(k))) {
        for (const [k, val] of Object.entries(targetKeys(targetsFor(merged)))) if (!(k in patch) && s[k] !== val) patch[k] = val
        // otherwise the SQL turns "custom macros" on whenever macro keys change
        if (!('macroCustomized' in patch)) patch.macroCustomized = false
      }
    } else if (!('kcalTarget' in patch) && Object.keys(patch).some(k => KCAL_INPUTS.includes(k))) {
      const t = kcalTargetFor({ ...s, ...patch })
      if (t !== s.kcalTarget) patch.kcalTarget = t
    }
    const { data, error } = await ctx.supa.rpc('nutrilog_set_settings', { owner: ctx.owner, profile: ctx.profile, patch, confirmed, dry_run: !apply })
    if (error) fail(error.code === 'PGRST202' ? 'nutrilog_set_settings not found — the user runs the "2026-12-03 (later)" SQL.' : error.message)
    if (!data.changed) { console.log('Nothing changes — those values are already set.'); return }
    for (const k of Object.keys(data.after)) console.log(`  ${k}: ${JSON.stringify(data.before[k] ?? null)} → ${JSON.stringify(data.after[k])}`)
    const n = { ...s, ...data.after }
    const macroKcal = (+n.protein || 0) * 4 + (+n.carbs || 0) * 4 + (+n.fat || 0) * 9
    const mid = n.kcalMin != null && n.kcalMax != null ? (+n.kcalMin + +n.kcalMax) / 2 : +n.kcalTarget
    if (mid && Math.abs(macroKcal - mid) / mid > 0.1) console.log(`  note: P/C/F targets add up to ${Math.round(macroKcal)} kcal vs ${Math.round(mid)} kcal for the day (more than 10% apart)`)
    if (data.asks.length) console.log(`Needs the user's OK: ${data.asks.join('; ')}${apply ? '' : ' (then --apply --confirmed)'}`)
    console.log(apply ? 'Applied — logged in Claude activity with Undo.' : 'Dry run — nothing written. Re-run with --apply.')
  },

  async templates(ctx, args) { await listItems(ctx, 'templates', args) },
  async recipes(ctx, args) { await listItems(ctx, 'recipes', args) },

  async checkins(ctx, args) {
    const list = await readBlob(ctx, 'checkins')
    if (!Array.isArray(list)) fail('Check-ins are not a list')
    if (args.includes('--json')) { console.log(JSON.stringify(list, null, 2)); return }
    for (const c of [...list].sort((a, b) => String(a.date).localeCompare(String(b.date))))
      console.log(`${c.date}  ${c.weight} kg  ${c.timing || ''} ${c.mood || ''}${c.notes ? ' — ' + c.notes : ''}`)
    console.log(`${list.length} check-ins`)
  },

  async 'set-item'(ctx, args) {
    const [area, key, json] = args.filter(a => !a.startsWith('--'))
    if (!AREAS.includes(area) || !key || json == null) fail("Usage: set-item templates|recipes|checkins <key> '<json>'|null [--apply] [--confirmed]")
    const item = json === 'null' ? null : parseJson(json)
    const apply = args.includes('--apply'), confirmed = args.includes('--confirmed')
    if (apply) requireEdit(ctx)
    const { data, error } = await ctx.supa.rpc('nutrilog_set_item', { owner: ctx.owner, profile: ctx.profile, area, item_key: key, item, confirmed, dry_run: !apply })
    if (error) fail(error.code === 'PGRST202' ? 'nutrilog_set_item not found — the user runs the "2026-12-03 (later)" SQL.' : error.message)
    if (!data.changed) { console.log('Nothing changes — the item is already like that.'); return }
    console.log(`${data.action} ${area} ${key}`)
    console.log('  before: ' + JSON.stringify(data.before))
    console.log('  after:  ' + JSON.stringify(data.after))
    if (data.asks.length) console.log(`Needs the user's OK: ${data.asks.join('; ')}${apply ? '' : ' (then --apply --confirmed)'}`)
    console.log(apply ? 'Applied — logged in Claude activity with Undo.' : 'Dry run — nothing written. Re-run with --apply.')
  },
}
commands['set-goal'] = commands['set-settings']

const AREAS = ['templates', 'recipes', 'checkins']

async function readBlob(ctx, area) {
  const { data, error } = await ctx.supa.from('nutrilog_' + area).select('data').eq('user_id', ctx.owner).eq('profile_id', ctx.profile).maybeSingle()
  if (error) fail(error.message)
  if (!data) fail(`${area} not visible — the user runs the "2026-12-03 (later)" SQL (or this profile has none saved).`)
  return data.data
}

async function listItems(ctx, area, args) {
  const map = (await readBlob(ctx, area)) || {}
  const text = (args.find(a => !a.startsWith('--')) || '').toLowerCase()
  const items = Object.values(map).filter(t => !text || String(t.name || '').toLowerCase().includes(text))
  if (args.includes('--json')) { console.log(JSON.stringify(items, null, 2)); return }
  for (const t of items) {
    const list = t.meals || t.ingredients || []
    const kcal = Math.round(list.reduce((s, x) => s + (+x.kcal || 0), 0))
    console.log(`${t.id}  ${t.name}  · ${list.length} ${area === 'templates' ? 'foods' : 'ingredients'} · ${kcal} kcal${t.batchWeight ? ` · batch ${t.batchWeight} g` : ''}`)
  }
  console.log(`${items.length} ${area}`)
}

const GOAL_NAMES = { recomp: 'Body Recomposition', '-200': 'Gentle Loss (−200)', '-500': 'Fat Loss (−500)', 0: 'Maintenance', 300: 'Lean Bulk (+300)' }

async function readSettings(ctx) {
  const { data, error } = await ctx.supa.from('nutrilog_settings').select('data').eq('user_id', ctx.owner).eq('profile_id', ctx.profile).maybeSingle()
  if (error) fail(error.message)
  if (!data) fail('Settings not visible — the user runs the 2026-12-03 SQL (or this profile has no saved settings).')
  return data.data || {}
}

const [cmd, ...args] = process.argv.slice(2)
if (!commands[cmd]) fail('Commands: ' + Object.keys(commands).join(', ') + ' — see the top of this file for usage.')
connect().then(ctx => commands[cmd](ctx, args)).catch(e => fail(e.message || String(e)))
