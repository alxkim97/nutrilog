// Dev-only desktop preview (preview-desktop.html): the real desktop layout
// (mount.js + legacy-app.js + v3.js) on the sample data from sample.js, no
// sign-in. The cloud store answers from memory; the Supabase stub refuses every
// write, so v3 Settings saves fail with "Preview: nothing is saved".
//   /preview-desktop.html?page=today|history|analysis|foods|settings|claude
//   + &saved (after the first v3 save) &review (open the review sheet)
//   + &sources &custom (Settings) &weighin=77.2 (check-in offer)
//   ?page=photos (+ &empty: no photos, &viewer: open the first one, &many: 25 photos, for pages)
import { installFetchStub, params, settings, checkins, history, todayMeals, foodLibrary, profile, today, iso, dayOffset } from './sample.js'
import { NutriCloud } from '../desktop/cloudStore.js'
import { mountDesktop } from '../desktop/mount.js'
import { photoApi } from '../desktop/photos.js'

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

// Photo inbox: drawn "plates" instead of real photos; edits stay in memory.
const plate = (w, h, bg, food) => 'data:image/svg+xml,' + encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}">
  <rect width="${w}" height="${h}" fill="${bg}"/><circle cx="${w / 2}" cy="${h / 2}" r="${Math.min(w, h) * 0.38}" fill="#F4F1EA"/>
  <circle cx="${w / 2}" cy="${h / 2}" r="${Math.min(w, h) * 0.3}" fill="#FFFFFF"/>${food(w / 2, h / 2, Math.min(w, h) * 0.3)}</svg>`)
const eggs = (x, y, r) => `<ellipse cx="${x - r * .25}" cy="${y}" rx="${r * .5}" ry="${r * .38}" fill="#FBFAF4"/><circle cx="${x - r * .2}" cy="${y}" r="${r * .16}" fill="#F5B52E"/><rect x="${x + r * .2}" y="${y - r * .5}" width="${r * .35}" height="${r}" rx="${r * .08}" fill="#C98B4A"/>`
const rice = (x, y, r) => `<circle cx="${x - r * .3}" cy="${y + r * .1}" r="${r * .45}" fill="#FAF7EE" stroke="#E8E2D0"/><circle cx="${x + r * .35}" cy="${y - r * .15}" r="${r * .38}" fill="#B5602E"/><circle cx="${x + r * .25}" cy="${y + r * .45}" r="${r * .2}" fill="#3E9B4F"/>`
const salad = (x, y, r) => [0, 1, 2, 3, 4, 5, 6].map(i => `<circle cx="${x + Math.cos(i) * r * .45}" cy="${y + Math.sin(i * 1.3) * r * .45}" r="${r * .28}" fill="${['#5DAA4A', '#7CC060', '#E2533F', '#F0C24B'][i % 4]}"/>`).join('')
const receipt = (x, y, r) => `<rect x="${x - r * .55}" y="${y - r * .9}" width="${r * 1.1}" height="${r * 1.8}" fill="#FFF" stroke="#CCC"/>` + [0, 1, 2, 3, 4, 5].map(i => `<rect x="${x - r * .4}" y="${y - r * .7 + i * r * .25}" width="${r * (.5 + (i % 3) * .1)}" height="${r * .07}" fill="#999"/>`).join('')
const ids = todayMeals.map(m => m.id)
const yesterday = history.find(d => d.date === history[history.length - 1].date)
let previewPhotos = params.has('empty') ? [] : [
  { id: 'p1', status: 'pending', taken_at: iso(dayOffset(0), 12, 35), time_source: 'exif', note: 'ate half the rice', url: plate(900, 1200, '#6C5A49', rice), entry_ids: [] },
  { id: 'p2', status: 'logged', taken_at: iso(dayOffset(0), 8, 6), time_source: 'exif', note: null, url: plate(1200, 900, '#3B4E66', eggs), entry_ids: ids.slice(0, 3) },
  { id: 'p3', status: 'pending', taken_at: iso(dayOffset(0), 16, 2), time_source: 'file', note: null, url: plate(1200, 1200, '#8C7A62', salad), entry_ids: [] },
  { id: 'p4', status: 'logged', taken_at: iso(dayOffset(-1), 19, 8), time_source: 'exif', note: 'shared the salad', url: plate(1200, 900, '#2F3A2F', salad), entry_ids: (yesterday?.meals || []).slice(5, 7).map(m => m.id).concat('gone') },
  { id: 'p5', status: 'dismissed', taken_at: iso(dayOffset(-2), 13, 40), time_source: 'manual', note: 'shop receipt', url: plate(900, 1200, '#555', receipt), entry_ids: [] },
]
if (params.has('many')) previewPhotos.push(...Array.from({ length: 20 }, (_, i) => ({ ...previewPhotos[i % 4], id: `m${i}`, taken_at: iso(dayOffset(-2 - Math.floor(i / 4)), 9 + (i % 4) * 3, 0) })))
previewPhotos.forEach((p, i) => { p.expires_at = iso(dayOffset(7 - i), 12, 0) })
Object.assign(photoApi, {
  fetchPhotos: async () => clone(previewPhotos).sort((a, b) => b.taken_at.localeCompare(a.taken_at)),
  updatePhoto: async (id, patch) => { Object.assign(previewPhotos.find(p => p.id === id), patch) },
  deletePhoto: async p => { previewPhotos = previewPhotos.filter(x => x.id !== p.id) },
  subscribePhotos: () => () => {},
  purgeExpiredPhotos: async () => 0,
  pickPhotos: () => window.toast?.('Preview: no uploads'),
})

window.__APP_VERSION__ = 'preview'
await mountDesktop()

const page = params.get('page') || 'today'
const wait = ms => new Promise(r => setTimeout(r, ms))
await wait(400)
if (page === 'claude' || page === 'photos') document.getElementById('nav-' + page)?.click()
else window.showPage(page, document.getElementById('nav-' + page))
await wait(300)
const click = sel => document.querySelector(sel)?.click()
if (params.has('sources')) click('#v3Settings #toggleSources')
if (params.has('custom')) click('#v3Settings #toggleCustom')
if (params.has('lose')) click('#v3Settings [data-goal="lose"]')
if (params.has('review')) { await wait(100); click(page === 'analysis' ? '#maintUse' : '#v3Settings #reviewSave') }
if (params.has('weighin')) window.v3AfterCheckin(+params.get('weighin'))
if (params.has('viewer')) { await wait(200); click('#v3Photos .ph-card') }
