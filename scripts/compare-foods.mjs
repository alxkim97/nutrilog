// Read-only, offline: which foods in an older backup are gone from a newer one,
// and what Claude's helper did to foods in between. Reads backup files only.
//
//   node scripts/compare-foods.mjs <older backup.json> [newer backup.json]
//   (newer defaults to the most recent file in ../nutrilog-backups/)
//
// A food counts as lost when neither its id nor its name (case and spaces
// ignored) is in the newer backup. Renamed foods (same id) are listed apart.
import { readFileSync, readdirSync } from 'fs'
import { join, dirname, resolve } from 'path'
import { fileURLToPath } from 'url'

const dir = join(dirname(fileURLToPath(import.meta.url)), '..', '..', 'nutrilog-backups')
const [olderArg, newerArg] = process.argv.slice(2)
if (!olderArg) { console.error('Usage: node scripts/compare-foods.mjs <older backup.json> [newer backup.json]'); process.exit(1) }
const newest = () => readdirSync(dir).filter(f => f.endsWith('_cloud.json')).sort().pop()
const olderPath = resolve(olderArg)
const newerPath = resolve(newerArg || join(dir, newest()))
if (olderPath === newerPath) { console.error('Both files are the same — run `npm run backup:cloud` first.'); process.exit(1) }

const load = p => JSON.parse(readFileSync(p, 'utf8'))
const older = load(olderPath), newer = load(newerPath)
const key = n => String(n ?? '').trim().toLowerCase()

console.log(`Older: ${olderPath}  (${older.exportedAt})`)
console.log(`Newer: ${newerPath}  (${newer.exportedAt})\n`)

const oFoods = older.tables.nutrilog_foods, nFoods = newer.tables.nutrilog_foods
const nById = new Map(nFoods.map(f => [f.id, f]))
const nByName = new Map(nFoods.map(f => [key(f.name), f]))
const oIds = new Set(oFoods.map(f => f.id))

const lost = oFoods.filter(f => !nById.has(f.id) && !nByName.has(key(f.name)))
const reIded = oFoods.filter(f => !nById.has(f.id) && nByName.has(key(f.name)))
const renamed = oFoods.filter(f => nById.has(f.id) && key(nById.get(f.id).name) !== key(f.name))
const added = nFoods.filter(f => !oIds.has(f.id))
const changed = nFoods.filter(f => oIds.has(f.id) && f.updated_at !== oFoods.find(o => o.id === f.id).updated_at)

console.log(`Foods: ${oFoods.length} → ${nFoods.length}`)
console.log(`\nLOST (${lost.length}) — in the older backup, gone by id and by name:`)
for (const f of lost) console.log(`  ${f.id}  ${f.name}  (${f.kcal} kcal, uses ${f.uses}, last changed ${f.updated_at?.slice(0, 16)})`)
if (reIded.length) {
  console.log(`\nSame name, new id (${reIded.length}) — not lost, but use counts may have reset:`)
  for (const f of reIded) console.log(`  ${f.name}  uses ${f.uses} → ${nByName.get(key(f.name)).uses}`)
}
if (renamed.length) {
  console.log(`\nRenamed (${renamed.length}):`)
  for (const f of renamed) console.log(`  ${f.name}  →  ${nById.get(f.id).name}`)
}
console.log(`\nAdded since (${added.length}):`)
for (const f of added) console.log(`  ${f.created_at?.slice(0, 16)}  ${f.name}`)
console.log(`\nChanged since (${changed.length}):`)
for (const f of changed) console.log(`  ${f.updated_at?.slice(0, 16)}  ${f.name}`)

const log = newer.tables.nutrilog_delegate_log
if (!log) console.log('\nClaude activity: not in the newer backup (made before backup-cloud included it).')
else {
  const foodLog = log.filter(r => r.tbl === 'nutrilog_foods')
  console.log(`\nClaude activity on foods (${foodLog.length} of ${log.length} logged helper writes):`)
  for (const r of foodLog) {
    const name = (r.after || r.before)?.name
    console.log(`  ${r.created_at?.slice(0, 16)}  ${r.action.padEnd(6)} ${name}${r.undone_at ? '  (undone)' : ''}`)
  }
  const touchedLost = foodLog.filter(r => lost.some(f => f.id === r.row_id))
  console.log(touchedLost.length ? `\n!! The helper touched ${touchedLost.length} of the lost foods (above).` : '\nThe helper did not touch any of the lost foods.')
}
if (lost.length) console.log(`\nRestore with: node scripts/restore-foods.mjs "${olderPath}" ${lost.map(f => f.id).join(' ')}`)
