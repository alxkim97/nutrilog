import { test } from 'node:test'
import assert from 'node:assert/strict'
import { kcalTargetFor, deficitFor } from '../src/goalCalc.js'

// Same numbers the desktop form gives (calcBMR × activity + calcRecompDeficit).
// M, 28 y, 191 cm, 77 kg, ×1.55 → BMR 1877.584, TDEE 2910.26
const base = { gender: 'M', age: 28, height: 191, weight: 77, activity: 1.55, bodyfat: 16, weeks: 20 }

test('goal modes', () => {
  assert.equal(kcalTargetFor({ ...base, goal: '300' }), 3210)
  assert.equal(kcalTargetFor({ ...base, goal: '0' }), 2910)
  assert.equal(kcalTargetFor({ ...base, goal: '-500' }), 2410)
})

test('recomp: blank goal weight = maintenance; above current = 50 kcal deficit', () => {
  assert.equal(kcalTargetFor({ ...base, goal: 'recomp', goalwt: null }), 2910)
  assert.equal(deficitFor({ ...base, goal: 'recomp', goalwt: 80 }), -50)
})

test('recomp: fat to lose over the timeline, capped at 700', () => {
  // 77 → 74 kg, LBM 64.68: 3 kg × 7700 / 140 days = 165
  assert.equal(deficitFor({ ...base, goal: 'recomp', goalwt: 74 }), -165)
  assert.equal(deficitFor({ ...base, goal: 'recomp', goalwt: 65, weeks: 4 }), -700)
})

test('lifetime mode overrides the goal', () => {
  assert.equal(deficitFor({ ...base, goal: '300', lifetime: true }), -100)
})

// ── v3 engine ──
import { targetsFor, targetKeys, goalTypeOf, maintenanceOf, energyPerKg, learnMaintenance, weighIns } from '../src/goalCalc.js'

// Alex's saved settings on 2026-12-03 (v2.21 Lean Bulk), before any v3 key.
const alex = { gender: 'M', age: 28, height: 191, weight: 75.7, bodyfat: 15, activity: 1.2, goal: '300', goalwt: 80, cholesterolManagement: true }

test('v3: Alex keeps the approved targets with the six new limits', () => {
  assert.equal(maintenanceOf(alex), 2232)
  assert.equal(goalTypeOf(alex), 'build')
  assert.deepEqual(targetKeys(targetsFor(alex)), {
    kcalTarget: 2532, kcalMin: 2400, kcalMax: 2700,
    protein: 160, proteinMin: 121, proteinMax: null,
    carbs: 331, carbsMin: 285, carbsMax: 411,
    fat: 63, fatMin: 56, fatMax: 98,
    fiber: 35, fiberMin: 25, fiberMax: null,
    satFatPct: 6, addedSugarCap: 36,
  })
})

test('v3: goal offsets, saved maintenance, cholesterol care off', () => {
  assert.equal(targetsFor({ ...alex, goalType: 'lose' }).kcal.target, 2232 - 315)
  assert.equal(targetsFor({ ...alex, goalType: 'maintain' }).kcal.target, 2232)
  assert.equal(targetsFor({ ...alex, maintKcal: 2140 }).kcal.target, 2440)
  assert.equal(targetsFor({ ...alex, cholesterolManagement: false }).satFatPct, 10)
  assert.equal(targetsFor({ ...alex, cholesterolPct: 7 }).satFatPct, 7)
  assert.equal(targetsFor({ ...alex, cholesterolPct: 5 }).satFatPct, 6) // only 6 or 7
  assert.equal(targetsFor({ ...alex, cholesterolManagement: false, cholesterolPct: 7 }).satFatPct, 10)
  assert.ok(Math.abs(energyPerKg(75.7, 15) - 5800) < 20)
})

test('v3: goal type read from the old goal until v3 saves one', () => {
  assert.equal(goalTypeOf({ goal: '-500' }), 'lose')
  assert.equal(goalTypeOf({ goal: '0' }), 'maintain')
  assert.equal(goalTypeOf({ goal: 'recomp', weight: 80, goalwt: 75 }), 'lose')
  assert.equal(goalTypeOf({ goal: 'recomp' }), 'maintain')
  assert.equal(goalTypeOf({ goal: '300', goalType: 'maintain' }), 'maintain')
})

test('learned maintenance: flat weight = average intake; gaining lowers it', () => {
  const totals = new Map()
  const day = k => new Date(Date.UTC(2026, 9, 1) + k * 864e5).toISOString().slice(0, 10)
  for (let k = 0; k < 60; k++) totals.set(day(k), { kcal: 2100 })
  const flat = [0, 14, 28, 42, 56].map(k => ({ date: day(k) + 'T01:00:00.000Z', weight: 75 }))
  const r = learnMaintenance(totals, flat, { today: day(60), bodyfat: 15 })
  assert.equal(r.kcal, 2100)
  assert.equal(r.weighIns, 5)
  // +0.25 kg a week at ≈5,800 kcal/kg ≈ 207 kcal/day stored → maintenance ≈ 1,890
  const gain = [0, 14, 28, 42, 56].map(k => ({ date: day(k) + 'T01:00:00.000Z', weight: 75 + 0.25 * k / 7 }))
  const g = learnMaintenance(totals, gain, { today: day(60), bodyfat: 15 })
  assert.ok(g.kcal >= 1880 && g.kcal <= 1900, String(g.kcal))
})

test('learned maintenance: needs 28 days and 4 weigh-ins', () => {
  const totals = new Map([['2026-11-20', { kcal: 2000 }]])
  assert.equal(learnMaintenance(totals, [{ date: '2026-11-20', weight: 75 }], { today: '2026-12-03' }), null)
  assert.equal(weighIns([{ date: '2026-11-20', weight: 0 }, null, { date: '2026-11-21', weight: '75.5' }]).length, 1)
})
