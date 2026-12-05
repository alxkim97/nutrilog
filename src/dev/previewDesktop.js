// Dev-only desktop preview (preview-desktop.html): the real desktop layout
// (mount.js + legacy-app.js + v3.js) on the sample data from sample.js, no
// sign-in. The cloud store answers from memory; the Supabase stub refuses every
// write, so v3 Settings saves fail with "Preview: nothing is saved".
//   /preview-desktop.html?page=today|history|analysis|foods|settings|claude
//   + &saved (after the first v3 save) &review (open the review sheet)
//   + &sources &custom (Settings) &weighin=77.2 (check-in offer)
import { installFetchStub, params, settings, checkins, history, todayMeals, foodLibrary, profile, today } from './sample.js'
import { NutriCloud } from '../desktop/cloudStore.js'
import { mountDesktop } from '../desktop/mount.js'

installFetchStub()

const clone = v => (v === undefined ? undefined : JSON.parse(JSON.stringify(v)))
const days = Object.fromEntries(history.map(d => [d.date, d.meals]))
days[today] = todayMeals
const store = {
  nutrilog_settings: settings,
  nutrilog_checkins: checkins,
  nutrilog_templates: {
    t1: { name: 'Gym day dinner', meals: [
      { name: 'Chicken Veggie Blend - Leg', cat: 'dinner', time: '19:00', serving: 250, unit: 'g', kcal: 351, protein: 34, fat: 20, carbs: 6, fiber: 3 },
      { name: 'Jasmine rice, cooked', cat: 'dinner', time: '19:00', serving: 2, unit: 'cup', kcal: 410, protein: 8, fat: 1, carbs: 90, fiber: 1 }] },
    t2: { name: 'Muesli bowl', meals: [
      { name: 'Homemade Muesli Mix', cat: 'breakfast', time: '08:10', serving: 8, unit: 'tbsp', kcal: 256, protein: 6, fat: 8, carbs: 40, fiber: 4 },
      { name: 'Meiji milk, no added sugar', cat: 'breakfast', time: '08:10', serving: 250, unit: 'ml', kcal: 160, protein: 9, fat: 8, carbs: 12, fiber: 0 }] },
  },
  nutrilog_recipes: {},
  nutrilog_foodlib: foodLibrary.map((f, i) => ({ id: `f${i}`, ...f })),
}

function get(key) {
  switch (key) {
    case 'nutrilog_v1': return clone({ date: today, ts: Date.now(), meals: days[today] || [] })
    case 'nutrilog_history': return clone(days)
    case 'nutrilog_daynotes': return clone(store.nutrilog_settings.dayNotes || {})
    default: return clone(store[key] ?? null)
  }
}
async function set(key, value) {
  if (key === 'nutrilog_v1') days[today] = clone(value?.meals || [])
  else if (key === 'nutrilog_history') Object.assign(days, clone(value))
  else store[key] = clone(value)
  return clone(value)
}

Object.assign(NutriCloud, {
  init: async () => {},
  get, set,
  retryPending: async () => true,
  reload: async () => {},
  refreshBlobs: async () => [],
  onRemoteChange: () => () => {},
  peekDay: async () => null, acceptDay() {}, peekToday: async () => null, acceptToday() {},
  ensureTodayIds() {}, dayMatches: () => true,
  refreshFoods: async () => get('nutrilog_foodlib'), foodsMatch: () => true,
  switchProfile: async () => {}, saveProfiles: async () => {}, signOut: async () => {},
  adoptSettings: async (pid, v) => { store.nutrilog_settings = clone(v) },
})
for (const [k, v] of Object.entries({ user: { id: 'preview', email: 'you@example.com' }, profileId: profile.id, profiles: [profile], hasPending: false })) {
  Object.defineProperty(NutriCloud, k, { get: () => v, configurable: true })
}

window.__APP_VERSION__ = 'preview'
await mountDesktop()

const page = params.get('page') || 'today'
const wait = ms => new Promise(r => setTimeout(r, ms))
await wait(400)
if (page === 'claude') document.getElementById('nav-claude')?.click()
else window.showPage(page, document.getElementById('nav-' + page))
await wait(300)
const click = sel => document.querySelector(sel)?.click()
if (params.has('sources')) click('#v3Settings #toggleSources')
if (params.has('custom')) click('#v3Settings #toggleCustom')
if (params.has('lose')) click('#v3Settings [data-goal="lose"]')
if (params.has('review')) { await wait(100); click(page === 'analysis' ? '#maintUse' : '#v3Settings #reviewSave') }
if (params.has('weighin')) window.v3AfterCheckin(+params.get('weighin'))
