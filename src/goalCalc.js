// v2 engine: the desktop's daily kcal target (Settings → saveSettings: calcBMR ×
// activity + calcRecompDeficit), from a saved settings object instead of the form.
// Used by the Claude helper so a goal change it makes carries the matching
// kcalTarget. Keep in step with calcBMR / calcRecompDeficit in src/desktop/legacy-app.js.
// The v3 engine (phone Settings, Phase 2) is further down.

const n = (v, fb) => (+v || fb)

export function bmrFor(s = {}) {
  const age = n(s.age, 28), h = n(s.height, 191), w = n(s.weight, 77)
  // Harris-Benedict revised
  return s.gender === 'M' ? 88.362 + 13.397 * w + 4.799 * h - 5.677 * age : 447.593 + 9.247 * w + 3.098 * h - 4.330 * age
}

export function deficitFor(s = {}) {
  if (s.lifetime) return -100
  const goal = s.goal ?? 'recomp'
  if (goal !== 'recomp') return +goal || 0
  // Empty goal weight = no weight goal → maintenance
  if (s.goalwt == null || s.goalwt === '' || +s.goalwt === 0) return 0
  const w = n(s.weight, 77)
  const weeks = Math.max(4, n(s.weeks, 20))
  const bf = n(s.bodyfat, 16)
  const lbm = w * (1 - bf / 100)
  const fatToLose = Math.max(0, w - Math.max(+s.goalwt, lbm))
  const perDay = fatToLose > 0 ? Math.round((fatToLose * 7700) / (weeks * 7)) : 50
  return -Math.min(700, Math.max(50, perDay))
}

export function kcalTargetFor(s = {}) {
  return Math.round(bmrFor(s) * n(s.activity, 1.55) + deficitFor(s))
}

// Keys whose change moves the kcal target.
export const KCAL_INPUTS = ['goal', 'goalwt', 'weeks', 'bodyfat', 'lifetime', 'weight', 'age', 'height', 'gender', 'activity']

/* ───────────────────────── v3 target engine ───────────────────────── */
// targetsFor = maintenance + goal offset, every number from a cited rule
// (SOURCES; the Evidence page of the v3 preview canvas). learnMaintenance works
// maintenance out from the log + weigh-ins; it is only ever offered, never
// applied on its own.

export const SOURCES = {
  maintenance: 'Maintenance is learned from your log: average intake minus the energy in your weight trend (Hall & Chow 2011).',
  energyPerKg: 'Energy in 1 kg of weight change uses the Forbes lean share (Hall 2008).',
  build: 'Build adds 300 kcal, about 13% over maintenance, inside the 10–20% surplus in Iraki 2019.',
  lose: 'Lose takes off about 0.5% of body weight a week (Helms 2014).',
  maintain: 'Maintain eats at maintenance.',
  kcalRange: 'The range is the target ± 150, rounded to 50. An app choice, not from a study.',
  protein: 'Protein 2.1 g/kg (Morton 2018; Iraki 2019 gives 1.6–2.2), floor 1.6 g/kg, no maximum.',
  fat: 'Fat 22.4% of kcal (your current share), range 20–35% (IOM AMDR).',
  carbs: 'Carbs are what is left, range 45–65% of kcal (IOM AMDR).',
  fiber: 'Fibre 14 g per 1,000 kcal (IOM), floor 25 g (EFSA 2010), no maximum.',
  satFat: 'Sat fat under 6% of kcal with Cholesterol care (AHA/ACC 2013) or 7% if you pick it (NCEP TLC diet); 10% without (WHO, US Dietary Guidelines).',
  addedSugar: 'Added sugar under 36 g a day (AHA 2009, men).',
}

export const GOAL_TYPES = ['lose', 'maintain', 'build']
export const LEGACY_GOAL = { lose: '-500', maintain: '0', build: '300' } // so an old desktop build still loads
const BUILD_KCAL = 300
const LOSE_PCT_PER_WEEK = 0.005
const PROTEIN_G_PER_KG = 2.1
const PROTEIN_FLOOR_G_PER_KG = 1.6
const FAT_SHARE = 0.224
const FIBER_PER_1000 = 14
const FIBER_FLOOR = 25
const ADDED_SUGAR_CAP = 36

const roundTo = (v, to) => Math.round(v / to) * to

// kcal stored (or released) per kg of weight change. Hall 2008: fat 39.5 MJ/kg,
// lean 7.6 MJ/kg; Forbes: lean share = 10.4 / (10.4 + fat kg). 75.7 kg at 15% ≈ 5,800.
export function energyPerKg(weight, bodyfatPct) {
  const fatKg = n(weight, 75) * n(bodyfatPct, 15) / 100
  const leanShare = 10.4 / (10.4 + fatKg)
  return (39.5 + (7.6 - 39.5) * leanShare) * 239.006
}

// The goal as v3 sees it; until the first v3 save it is read from the old `goal`.
export function goalTypeOf(s = {}) {
  if (GOAL_TYPES.includes(s.goalType)) return s.goalType
  const g = String(s.goal ?? 'recomp')
  if (g === 'recomp') {
    const wt = +s.goalwt, w = +s.weight
    return wt && w && wt > w ? 'build' : wt && w && wt < w ? 'lose' : 'maintain'
  }
  return +g > 0 ? 'build' : +g < 0 ? 'lose' : 'maintain'
}

// Maintenance in use: the saved one, else BMR × activity (what the v2.21 targets
// were built on: 2,232 for alex).
export function maintenanceOf(s = {}) {
  return +s.maintKcal > 0 ? Math.round(+s.maintKcal) : Math.round(bmrFor(s) * n(s.activity, 1.55))
}

export function goalOffset(goalType, s = {}) {
  if (goalType === 'build') return BUILD_KCAL
  if (goalType === 'lose') return -roundTo(LOSE_PCT_PER_WEEK * n(s.weight, 75) * energyPerKg(s.weight, s.bodyfat) / 7, 5)
  return 0
}

// Expected weight change a week at that offset (kg, + = gain).
export function weeklyChange(offset, s = {}) {
  return (offset * 7) / energyPerKg(s.weight, s.bodyfat)
}

// Every target from the rules above. `s` = the settings blob plus draft changes
// (goalType, maintKcal, cholesterolManagement, cholesterolPct 6|7). Body weight = the saved `weight`.
export function targetsFor(s = {}) {
  const goalType = goalTypeOf(s)
  const maint = maintenanceOf(s)
  const offset = goalOffset(goalType, s)
  const w = n(s.weight, 75)
  const kcal = maint + offset
  const protein = roundTo(PROTEIN_G_PER_KG * w, 5)
  const fat = Math.round(kcal * FAT_SHARE / 9)
  return {
    goalType, maint, offset, weight: w,
    kcal: { target: kcal, min: roundTo(kcal - 150, 50), max: roundTo(kcal + 150, 50) },
    protein: { target: protein, min: Math.round(PROTEIN_FLOOR_G_PER_KG * w), max: null },
    carbs: { target: Math.round((kcal - protein * 4 - fat * 9) / 4), min: Math.round(kcal * 0.45 / 4), max: Math.round(kcal * 0.65 / 4) },
    fat: { target: fat, min: Math.round(kcal * 0.20 / 9), max: Math.round(kcal * 0.35 / 9) },
    fiber: { target: Math.round(kcal * FIBER_PER_1000 / 1000), min: FIBER_FLOOR, max: null },
    satFatPct: s.cholesterolManagement ? (+s.cholesterolPct === 7 ? 7 : 6) : 10,
    addedSugarCap: ADDED_SUGAR_CAP,
  }
}

// targetsFor → the settings keys the app, sync, caps and the helper already read.
export function targetKeys(t) {
  return {
    kcalTarget: t.kcal.target, kcalMin: t.kcal.min, kcalMax: t.kcal.max,
    protein: t.protein.target, proteinMin: t.protein.min, proteinMax: null,
    carbs: t.carbs.target, carbsMin: t.carbs.min, carbsMax: t.carbs.max,
    fat: t.fat.target, fatMin: t.fat.min, fatMax: t.fat.max,
    fiber: t.fiber.target, fiberMin: t.fiber.min, fiberMax: null,
    satFatPct: t.satFatPct, addedSugarCap: t.addedSugarCap,
  }
}

/* ─────────────────────── learned maintenance ─────────────────────── */

export const LEARN_MIN_DAYS = 28
export const LEARN_MIN_WEIGHINS = 4
export const LEARN_MAX_DAYS = 182 // looks back up to 26 weeks

const ymdLocal = d => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
const dayNum = ymd => Math.round(Date.UTC(+ymd.slice(0, 4), +ymd.slice(5, 7) - 1, +ymd.slice(8, 10)) / 864e5)
const fromDayNum = k => new Date(k * 864e5).toISOString().slice(0, 10)

// Weigh-ins from the check-ins blob → [{ date: 'YYYY-MM-DD' (local), weight, timing }], oldest first.
export function weighIns(checkins) {
  return (Array.isArray(checkins) ? checkins : [])
    .filter(c => c && +c.weight > 0 && c.date)
    .map(c => {
      const d = new Date(c.date)
      return { date: isNaN(d) ? String(c.date).slice(0, 10) : ymdLocal(d), weight: +c.weight, timing: c.timing || '' }
    })
    .sort((a, b) => a.date.localeCompare(b.date))
}

// Hall & Chow 2011: maintenance = average logged kcal − weight-trend slope × energy
// per kg. totals: Map(date → { kcal }); today is left out (unfinished). Window =
// first weigh-in within `maxDays` → yesterday. Null until ≥ 28 logged days and
// ≥ 4 weigh-ins.
export function learnMaintenance(totals, checkins, { today, bodyfat, maxDays = LEARN_MAX_DAYS } = {}) {
  const end = dayNum(today) - 1
  const pts = weighIns(checkins).filter(p => dayNum(p.date) > end - maxDays && dayNum(p.date) <= end)
  if (pts.length < LEARN_MIN_WEIGHINS) return null
  const start = dayNum(pts[0].date)
  const span = end - start + 1
  if (span < LEARN_MIN_DAYS) return null

  let sum = 0, days = 0, low = 0
  for (let k = start; k <= end; k++) {
    const kcal = totals.get(fromDayNum(k))?.kcal
    if (kcal > 0) { sum += kcal; days++; if (kcal < 1200) low++ }
  }
  if (days < LEARN_MIN_DAYS) return null
  const avgKcal = sum / days

  // Least-squares slope of weight over days.
  const xs = pts.map(p => dayNum(p.date)), ys = pts.map(p => p.weight)
  const mx = xs.reduce((a, b) => a + b, 0) / xs.length, my = ys.reduce((a, b) => a + b, 0) / ys.length
  let sxy = 0, sxx = 0
  for (let i = 0; i < xs.length; i++) { sxy += (xs[i] - mx) * (ys[i] - my); sxx += (xs[i] - mx) ** 2 }
  const slopePerDay = sxx ? sxy / sxx : 0
  const perKg = energyPerKg(my, bodyfat)

  return {
    kcal: roundTo(avgKcal - slopePerDay * perKg, 10),
    avgKcal: Math.round(avgKcal),
    slopeKgWeek: slopePerDay * 7,
    perKg: Math.round(perKg),
    since: fromDayNum(start), days, span, weeks: Math.round(span / 7),
    weighIns: pts.length, lowDays: low,
    mixedTiming: new Set(pts.map(p => p.timing).filter(Boolean)).size > 1,
  }
}
