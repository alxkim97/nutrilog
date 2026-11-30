// Read-only sync health check on a backup file from `npm run backup:cloud`.
// Never touches the cloud. Usage: npm run check:sync [path/to/backup.json]
// (no path = newest file in ../nutrilog-backups/)
import { readFileSync, readdirSync } from 'fs'
import { join, dirname } from 'path'
import { fileURLToPath } from 'url'

const dir = join(dirname(fileURLToPath(import.meta.url)), '..', '..', 'nutrilog-backups')
const file = process.argv[2] || join(dir, readdirSync(dir).filter(f => f.endsWith('_cloud.json')).sort().pop())
const { exportedAt, tables } = JSON.parse(readFileSync(file, 'utf8'))
const entries = tables.nutrilog_entries || []
console.log(`Backup ${file}\nexported ${exportedAt}, ${entries.length} entry rows, ${(tables.nutrilog_foods || []).length} food rows\n`)

const ms = s => (s ? new Date(s).getTime() : 0)
// Cut-off = end of the bulk migration insert (the minute with the most rows created),
// never earlier than the v2.17.0 release. Anything after it was written by an app.
const perMinute = new Map()
for (const r of entries) { const m = String(r.created_at).slice(0, 16); perMinute.set(m, (perMinute.get(m) || 0) + 1) }
const bulk = [...perMinute].sort((a, b) => b[1] - a[1])[0]
const CUT = Math.max(ms('2026-11-21T16:00:00Z'), bulk ? ms(bulk[0] + ':00Z') + 60_000 : 0)
const after = s => ms(s) > CUT
console.log(`Cut-off ${new Date(CUT).toISOString()} (migration insert: ${bulk ? bulk[1] : 0} rows at ${bulk ? bulk[0] : '-'})\n`)

// 1. Same item twice on one day, created within 2 minutes of each other = likely a sync double-write.
const groups = new Map()
for (const r of entries) {
  const k = [r.profile_id, r.date, r.name, r.time, r.kcal, r.serving].join('|')
  if (!groups.has(k)) groups.set(k, [])
  groups.get(k).push(r)
}
const dupes = []
for (const rows of groups.values()) {
  if (rows.length < 2) continue
  rows.sort((a, b) => ms(a.created_at) - ms(b.created_at))
  for (let i = 1; i < rows.length; i++) {
    const gap = (ms(rows[i].created_at) - ms(rows[i - 1].created_at)) / 1000
    if (gap < 120 && after(rows[i].created_at)) dupes.push({ r: rows[i], gap })
  }
}
console.log(`1. Likely double-writes since v2.17.0 (same item, same day, created <2 min apart): ${dupes.length}`)
for (const { r, gap } of dupes) console.log(`   ${r.profile_id} ${r.date} ${r.time || '--:--'} ${r.name} (${r.kcal} kcal), ${gap.toFixed(0)} s apart`)

// 2. Old-version writes: blob rows changed after the migration hold meals the new tables never saw.
console.log(`\n2. Old tables written after v2.17.0 (an old app version still running):`)
let stale = 0
for (const t of ['nutrilog_sessions', 'nutrilog_history']) {
  for (const r of tables[t] || []) {
    if (!after(r.updated_at)) continue
    const inRows = entries.filter(e => e.profile_id === r.profile_id && e.date === r.date).length
    const inBlob = Array.isArray(r.meals) ? r.meals.length : '?'
    console.log(`   ${t} ${r.profile_id} ${r.date}: blob ${inBlob} items, new table ${inRows}, written ${r.updated_at}`)
    stale++
  }
}
if (!stale) console.log('   none')

// 3. Activity since v2.17.0, per profile and day, so phone/desktop logging can be matched up.
console.log(`\n3. Entries created or edited since v2.17.0:`)
const recent = new Map()
for (const r of entries) {
  if (!after(r.updated_at || r.created_at)) continue
  const k = `${r.profile_id} ${r.date}`
  const v = recent.get(k) || { added: 0, edited: 0 }
  if (after(r.created_at)) v.added++; else v.edited++
  recent.set(k, v)
}
if (!recent.size) console.log('   none')
for (const [k, v] of [...recent].sort()) console.log(`   ${k}: ${v.added} added, ${v.edited} edited`)
