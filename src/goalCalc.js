// The desktop's daily kcal target (Settings → saveSettings: calcBMR × activity +
// calcRecompDeficit), from a saved settings object instead of the form. Used by
// the Claude helper so a goal change it makes carries the matching kcalTarget.
// Keep in step with calcBMR / calcRecompDeficit in src/desktop/legacy-app.js.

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
