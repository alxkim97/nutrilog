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
