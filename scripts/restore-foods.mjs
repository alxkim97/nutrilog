// Puts foods back into the food database exactly as a backup had them (same id,
// use count, extra fields like sugar / satFat, created date). Run it yourself:
// it signs in with YOUR account (password typed hidden, never stored), shows what
// it will do, and writes only after you type yes.
//
//   node scripts/restore-foods.mjs <backup.json> <food id> [<food id> …]
//
// Cheetos Corn Snack American Cheese Flavour (18 g), lost 2026-12-01:
//   node scripts/restore-foods.mjs ../nutrilog-backups/2026-11-30-07-02-42_cloud.json e6740ff9-4ce3-4c58-a6a6-23d3929641dc
//
// A food is skipped when its id is already there, or another food already has
// its name (case and spaces ignored) — nothing existing is overwritten.
import { createClient } from '@supabase/supabase-js'
import { readFileSync } from 'fs'
import { resolve } from 'path'
import readline from 'readline'

const SUPA_URL = 'https://jpsisvaprkrcyvwnmasb.supabase.co'
const SUPA_KEY = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6Impwc2lzdmFwcmtyY3l2d25tYXNiIiwicm9sZSI6ImFub24iLCJpYXQiOjE3Nzc5MDM3NDgsImV4cCI6MjA5MzQ3OTc0OH0.Q7kmjiYSayzFJkjH42RoEXhbr9hjI9lXaDmX5Es4D4M'
const COLUMNS = ['id', 'name', 'serving', 'unit', 'kcal', 'protein', 'fat', 'carbs', 'fiber', 'type', 'uses', 'extra', 'created_at']

function ask(question, hidden = false) {
  return new Promise(res => {
    const rl = readline.createInterface({ input: process.stdin, output: process.stdout, terminal: true })
    if (hidden) rl._writeToOutput = (s) => { if (s.includes(question)) rl.output.write(s) }
    rl.question(question, answer => { rl.close(); if (hidden) process.stdout.write('\n'); res(answer.trim()) })
  })
}

const [file, ...ids] = process.argv.slice(2)
if (!file || !ids.length) { console.error('Usage: node scripts/restore-foods.mjs <backup.json> <food id> [<food id> …]'); process.exit(1) }
const backup = JSON.parse(readFileSync(resolve(file), 'utf8'))
const key = n => String(n ?? '').trim().toLowerCase()

const wanted = []
for (const id of ids) {
  const f = backup.tables.nutrilog_foods.find(r => r.id === id)
  if (!f) { console.error(`Not in the backup: ${id}`); process.exit(1) }
  wanted.push(f)
}
console.log(`Backup ${backup.exportedAt} — foods to restore:`)
for (const f of wanted) console.log(`  ${f.name}  ${f.serving} ${f.unit} · ${f.kcal} kcal · P ${f.protein} F ${f.fat} C ${f.carbs} · uses ${f.uses} · extra ${JSON.stringify(f.extra)}`)
console.log()

const supa = createClient(SUPA_URL, SUPA_KEY, { auth: { persistSession: false } })
const email = await ask('NutriLog email: ')
const password = await ask('Password (hidden): ', true)
const { data: auth, error: authErr } = await supa.auth.signInWithPassword({ email, password })
if (authErr) { console.error('Sign-in failed:', authErr.message); process.exit(1) }
const done = async (code) => { await supa.auth.signOut({ scope: 'local' }); process.exit(code) }
if (auth.user.id !== backup.userId) { console.error('This backup belongs to a different account — nothing written.'); await done(1) }

const { data: current, error: readErr } = await supa.from('nutrilog_foods').select('id, name').eq('user_id', auth.user.id)
if (readErr) { console.error('Reading the food database failed:', readErr.message); await done(1) }
const curIds = new Set(current.map(f => f.id))
const curNames = new Map(current.map(f => [key(f.name), f]))

const rows = []
for (const f of wanted) {
  if (curIds.has(f.id)) console.log(`Skip (already there): ${f.name}`)
  else if (curNames.has(key(f.name))) console.log(`Skip (a food with this name exists, id ${curNames.get(key(f.name)).id}): ${f.name}`)
  else rows.push(Object.fromEntries(COLUMNS.map(c => [c, f[c]])))
}
if (!rows.length) { console.log('\nNothing to restore.'); await done(0) }

const answer = await ask(`\nRestore ${rows.length} food${rows.length === 1 ? '' : 's'}? Type yes: `)
if (answer.toLowerCase() !== 'yes') { console.log('Cancelled — nothing written.'); await done(0) }

const { error } = await supa.from('nutrilog_foods').insert(rows)
if (error) { console.error('Restore failed:', error.message); await done(1) }
for (const r of rows) console.log(`Restored: ${r.name}`)
console.log('\nOpen NutriLog (or let the live update arrive) and check the Food Database.')
await done(0)
