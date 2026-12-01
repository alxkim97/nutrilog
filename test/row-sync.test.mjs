// The desktop's save logic: ids, and the row operations a save sends.
// Each test is a situation that caused lost or duplicated entries with the old
// whole-day blobs.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { rowToEntry, rowToFood, foodToRow, sameEntry, assignEntryIds, assignFoodIds, diffEntries, diffFoods } from '../src/rowsShape.js'

let n = 0
const newId = () => `new-${++n}`
const row = (id, date, name, extra = {}) => ({ id, date, time: '08:00', cat: 'breakfast', name, serving: 1, unit: 'serving', kcal: 100, protein: 5, fat: 1, carbs: 10, fiber: 1, notes: '', extra })

test('rowToEntry gives back the app shape, extras on top level', () => {
  const e = rowToEntry(row('a', '2026-11-21', 'Oats', { sugar: 2 }))
  assert.equal(e.id, 'a')
  assert.equal(e.sugar, 2)
  assert.equal(e.extra, undefined)
})

test('sameEntry ignores key order and the id/date bookkeeping', () => {
  const a = rowToEntry(row('a', '2026-11-21', 'Oats'))
  const b = { name: 'Oats', cat: 'breakfast', time: '08:00', serving: 1, unit: 'serving', kcal: 100, protein: 5, fat: 1, carbs: 10, fiber: 1, notes: '', date: 'x' }
  assert.ok(sameEntry(a, b))
  assert.ok(!sameEntry(a, { ...b, kcal: 101 }))
})

test('an entry logged on the phone meanwhile is never deleted by a desktop save', () => {
  const base = [rowToEntry(row('a', 'D', 'Oats'))]
  // desktop adds Milk; the phone added Banana (id p) — the desktop never loaded it
  const mine = [...base.map(e => ({ ...e })), { name: 'Milk', kcal: 60 }]
  assignEntryIds({ D: mine }, new Map([['a', 'D']]), newId)
  const plan = diffEntries('D', mine, base, 'alex')
  assert.equal(plan.upserts.length, 1)
  assert.equal(plan.upserts[0].name, 'Milk')
  assert.deepEqual(plan.deletes, [])
  assert.ok(!plan.upserts.some(r => r.id === 'p'))
})

test('deleting and editing touch only those rows', () => {
  const base = [rowToEntry(row('a', 'D', 'Oats')), rowToEntry(row('b', 'D', 'Egg'))]
  const mine = [{ ...base[1], kcal: 80 }]
  const plan = diffEntries('D', mine, base, 'alex')
  assert.deepEqual(plan.deletes, ['a'])
  assert.equal(plan.updates.length, 1)
  assert.equal(plan.updates[0].id, 'b')
  assert.equal(plan.updates[0].kcal, 80)
  assert.equal(plan.upserts.length, 0)
})

test('nothing changed → no row operations', () => {
  const base = [rowToEntry(row('a', 'D', 'Oats'))]
  const plan = diffEntries('D', base.map(e => ({ ...e })), base, 'alex')
  assert.deepEqual(plan, { upserts: [], updates: [], deletes: [] })
})

test('copying a day gives the copies new ids, so the originals stay put', () => {
  const owner = new Map([['a', '2026-11-20']])
  const copy = { ...rowToEntry(row('a', '2026-11-20', 'Oats')) }
  assignEntryIds({ '2026-11-21': [copy] }, owner, newId)
  assert.notEqual(copy.id, 'a')
})

test('an id that appears twice in one save keeps the first and renews the second', () => {
  const x = { id: 'a', name: 'Oats' }, y = { id: 'a', name: 'Oats' }
  assignEntryIds({ D: [x, y] }, new Map([['a', 'D']]), newId)
  assert.equal(x.id, 'a')
  assert.notEqual(y.id, 'a')
})

test('ids are written onto the caller\'s own objects, so a second save does not insert again', () => {
  const entry = { name: 'Milk', kcal: 60 }
  assignEntryIds({ D: [entry] }, new Map(), newId)
  const id = entry.id
  assignEntryIds({ D: [entry] }, new Map([[id, 'D']]), newId)
  assert.equal(entry.id, id)
})

test('foods: new, changed and removed items; the screen index is ignored', () => {
  const base = [rowToFood({ id: 'f1', name: 'Honey', serving: 21, unit: 'g', kcal: 64, protein: 0, fat: 0, carbs: 17, fiber: 0, uses: 2, type: 'packaged', extra: {} }),
    rowToFood({ id: 'f2', name: 'Oil', serving: 1, unit: 'tbsp', kcal: 120, protein: 0, fat: 14, carbs: 0, fiber: 0, uses: 0, type: null, extra: {} })]
  const mine = [{ ...base[0], _ri: 7 }, { name: 'Muesli Mix', serving: 1, unit: 'tbsp', kcal: 32 }]
  assignFoodIds(mine, newId)
  const plan = diffFoods(mine, base)
  assert.equal(plan.updates.length, 0) // _ri alone isn't a change
  assert.equal(plan.inserts.length, 1)
  assert.equal(plan.inserts[0].name, 'Muesli Mix')
  assert.deepEqual(plan.deletes, ['f2'])
})

// 2026-12-01: editing "Cheetos … Cheese Flavour" in Food Database (adding sugar
// and sat fat) deleted it. The edit form rebuilt the food without its id, so the
// save was "insert a new food + delete the old one"; the insert hit the
// one-name-per-library index (and was skipped as a duplicate), the delete went
// through. This replays that save against a library that enforces the index.
const cheetos = () => rowToFood({ id: 'c1', name: 'Cheetos Corn Snack American Cheese Flavour (18 g)', serving: 1, unit: 'bag', kcal: 100, protein: 0.5, fat: 7, carbs: 10, fiber: 0, uses: 3, type: null, extra: {} })
const other = () => rowToFood({ id: 'c2', name: 'Cheetos Spicy BBQ', serving: 1, unit: 'bag', kcal: 170, protein: 1, fat: 10, carbs: 18, fiber: 0, uses: 0, type: null, extra: {} })

function applyToLibrary(rows, { inserts, updates, deletes }) {
  const lib = new Map(rows.map(r => [r.id, r]))
  const taken = name => [...lib.values()].some(r => r.name.trim().toLowerCase() === name.trim().toLowerCase())
  for (const r of inserts) if (!taken(r.name)) lib.set(r.id, r) // duplicate name: skipped, like saveFoods
  for (const r of updates) lib.set(r.id, { ...lib.get(r.id), ...r })
  for (const id of deletes) lib.delete(id)
  return [...lib.values()]
}

test('editing a food via a rebuilt object (no id) keeps it, with its id, uses and new fields', () => {
  const base = [cheetos(), other()]
  const edited = { name: cheetos().name, serving: 1, unit: 'bag', kcal: 100, protein: 0.5, fat: 7, carbs: 10, fiber: 0, sugar: 1, satFat: 3 }
  const mine = [edited, { ...other() }]
  assignFoodIds(mine, newId)
  const plan = diffFoods(mine, base)
  assert.equal(plan.inserts.length, 0)
  assert.deepEqual(plan.deletes, [])
  assert.equal(plan.updates.length, 1)
  assert.equal(plan.updates[0].id, 'c1')
  assert.equal(plan.updates[0].uses, 3)
  assert.deepEqual(plan.updates[0].extra, { sugar: 1, satFat: 3 })
  const after = applyToLibrary(base.map(f => ({ id: f.id, ...foodToRow(f) })), plan)
  const c = after.find(r => r.id === 'c1')
  assert.ok(c, 'the edited food is still in the library')
  assert.equal(c.extra.satFat, 3)
  assert.equal(after.length, 2)
})

test('a rebuilt copy matches its food by name ignoring case and outer spaces', () => {
  const base = [cheetos()]
  const mine = [{ ...cheetos(), id: undefined, _uses: undefined, name: '  cheetos corn snack american cheese flavour (18 g) ', kcal: 101 }]
  assignFoodIds(mine, newId)
  const plan = diffFoods(mine, base)
  assert.deepEqual([plan.inserts.length, plan.deletes.length, plan.updates.length], [0, 0, 1])
  assert.equal(plan.updates[0].id, 'c1')
  assert.equal(plan.updates[0].uses, 3)
})

test('deleting a food and adding a differently named one is still a delete + insert', () => {
  const base = [cheetos(), other()]
  const mine = [{ ...other() }, { name: 'Lays Original', kcal: 150 }]
  assignFoodIds(mine, newId)
  const plan = diffFoods(mine, base)
  assert.deepEqual(plan.deletes, ['c1'])
  assert.equal(plan.inserts.length, 1)
  assert.equal(plan.updates.length, 0)
})

test('an edit that keeps the id is a plain update (desktop form fix)', () => {
  const base = [cheetos()]
  const mine = [{ ...cheetos(), satFat: 3 }]
  const plan = diffFoods(mine, base)
  assert.deepEqual([plan.inserts.length, plan.deletes.length, plan.updates.length], [0, 0, 1])
  assert.equal(plan.updates[0].extra.satFat, 3)
})
