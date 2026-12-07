// Dev-only desktop preview (preview-desktop.html): the real desktop layout
// (mount.js + legacy-app.js + v3.js) on the sample data from sample.js, no
// sign-in. The cloud store answers from memory; the Supabase stub refuses every
// write, so v3 Settings saves fail with "Preview: nothing is saved".
//   /preview-desktop.html?page=today|history|analysis|foods|settings|claude
//   + &saved (after the first v3 save) &review (open the review sheet)
//   + &sources &custom (Settings) &weighin=77.2 (check-in offer)
//   ?page=foods (+ &fewfoods: only the 11 sample foods, &norecipes)
//   ?page=photos (+ &empty: no photos, &viewer: open the first one, &many: 25 photos, for pages)
import { installFetchStub, params, settings, checkins, history, todayMeals, foodLibrary, profile, today, iso, dayOffset } from './sample.js'
import { NutriCloud } from '../desktop/cloudStore.js'
import { mountDesktop } from '../desktop/mount.js'
import { photoApi } from '../desktop/photos.js'

installFetchStub()

const clone = v => (v === undefined ? undefined : JSON.parse(JSON.stringify(v)))
const days = Object.fromEntries(history.map(d => [d.date, d.meals]))
days[today] = todayMeals
// More realistic foods for the Foods page (types, a few with sugar / sat fat filled in).
const EXTRA_FOODS = [
  ['Aro Liquid Pasteurized Egg White (2 L)', 'g', 100, 48, 10.9, 0.7, 0.2, 0, 'packaged', { sugar: 0.7, satFat: 0, nEst: true }],
  ['Sunshine Dairy High Protein Malt Chocolate (340 mL)', 'ml', 340, 190, 25, 17, 2.5, 1, 'packaged', { sugar: 15, addedSugar: 6, satFat: 1.6 }],
  ['Chicken breast, grilled', 'g', 100, 165, 31, 0, 3.6, 0, 'whole', { satFat: 1 }],
  ['Salmon fillet, baked', 'g', 120, 250, 27, 0, 15, 0, 'whole', { satFat: 3 }],
  ['Orange', 'piece', 1, 62, 1.2, 15.4, 0.2, 3.1, 'whole', { sugar: 12, addedSugar: 0 }],
  ['Brown rice, cooked', 'g', 200, 224, 5.2, 46, 1.8, 3.6, 'whole'],
  ['Whey protein (1 scoop)', 'scoop', 1, 120, 24, 3, 1.5, 0, 'packaged', { sugar: 2, addedSugar: 1, satFat: 1 }],
  ['Pad kra pao gai + fried egg', 'plate', 1, 680, 32, 62, 34, 3, 'restaurant', { nEst: true }],
  ['Khao man gai', 'plate', 1, 600, 28, 70, 22, 1.5, 'restaurant', { nEst: true }],
  ['Som tam Thai', 'plate', 1, 160, 4, 32, 2, 6, 'restaurant'],
  ["McDonald's fries, medium", 'serving', 1, 320, 4, 43, 15, 4, 'restaurant', { satFat: 2 }],
  ['Peanut butter', 'tbsp', 1, 95, 4, 3.5, 8, 1, 'packaged', { satFat: 1.6, sugar: 1.5 }],
  ['Wholewheat bread', 'slice', 1, 80, 4, 14, 1, 2, 'packaged'],
  ['Cadbury Dairy Milk Chunks', 'chunks', 1, 24.3, 0.3, 2.7, 1.4, 0.1, 'packaged', { sugar: 2.6, addedSugar: 2.5, satFat: 0.8 }],
  ['Tofu, firm', 'g', 150, 216, 24, 4, 13, 3, 'whole'],
  ['Mixed nuts', 'g', 30, 180, 5, 6, 16, 2.5, 'whole', { satFat: 2 }],
  ['Oat milk', 'ml', 250, 120, 2.5, 16, 5, 2, 'packaged', { sugar: 8, addedSugar: 4 }],
  ['Pork stir-fry with basil', 'plate', 1, 540, 30, 18, 38, 2, ''],
  ['Avocado', 'piece', 0.5, 160, 2, 8.5, 14.7, 6.7, 'whole'],
  ['Jolly Cola', 'pieces', 1, 140, 0, 35, 0, 0, '', { sugar: 35, addedSugar: 35 }],
]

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
  nutrilog_recipes: params.has('norecipes') ? {} : {
    r_1: { id: 'r_1', name: 'Chicken Veggie Blend (2.5 /1) - Leg', batchWeight: 2400, ingredients: [
      { name: 'Chicken leg, skinless (raw)', amount: 1500, unit: 'g', kcal: 2550, protein: 270, fat: 165, carbs: 0, fiber: 0 },
      { name: 'Broccoli', amount: 300, unit: 'g', kcal: 102, protein: 8.5, fat: 1.1, carbs: 20, fiber: 7.8 },
      { name: 'Carrot', amount: 250, unit: 'g', kcal: 103, protein: 2.3, fat: 0.6, carbs: 24, fiber: 7 },
      { name: 'Cabbage', amount: 300, unit: 'g', kcal: 75, protein: 3.8, fat: 0.3, carbs: 17, fiber: 7.5 },
      { name: 'Garlic', amount: 30, unit: 'g', kcal: 45, protein: 1.9, fat: 0.2, carbs: 10, fiber: 0.6 },
      { name: 'Rice bran oil', amount: 2, unit: 'tbsp', kcal: 240, protein: 0, fat: 27, carbs: 0, fiber: 0 },
      { name: 'Fish sauce', amount: 2, unit: 'tbsp', kcal: 12, protein: 1.8, fat: 0, carbs: 1.3, fiber: 0 },
      { name: 'Black pepper', amount: 1, unit: 'tsp', kcal: 6, protein: 0.2, fat: 0.1, carbs: 1.5, fiber: 0.6 }] },
    r_2: { id: 'r_2', name: 'Homemade Muesli Mix', batchWeight: 0, ingredients: [
      { name: 'Aro Muesli', amount: 1000, unit: 'g', kcal: 3680, protein: 96, fat: 64, carbs: 660, fiber: 80 },
      { name: 'Rice bran oil', amount: 7, unit: 'tbsp', kcal: 840, protein: 0, fat: 95, carbs: 0, fiber: 0 },
      { name: 'Honey', amount: 7, unit: 'tbsp', kcal: 448, protein: 0.4, fat: 0, carbs: 121, fiber: 0 }] },
  },
  nutrilog_foodlib: params.has('fewfoods') ? foodLibrary.slice(0, 11).map((f, i) => ({ id: `f${i}`, ...f })) : [
    ...foodLibrary.slice(0, 11).map((f, i) => ({ id: `f${i}`, ...f,
      type: ['recipe', 'packaged', 'whole', 'recipe', 'whole', 'restaurant', 'whole', 'whole', 'packaged', 'whole', 'packaged'][i],
      ...(i === 1 ? { sugar: 12, addedSugar: 0, satFat: 5.2 } : i === 10 ? { sugar: 13, addedSugar: 11, satFat: 3.5, variant: 'Chocolate cream' } : i === 6 ? { satFat: 4 } : {}) })),
    ...EXTRA_FOODS.map((f, i) => ({ id: `x${i}`, name: f[0], unit: f[1], serving: f[2], kcal: f[3], protein: f[4], carbs: f[5], fat: f[6], fiber: f[7], type: f[8] || undefined, ...(f[9] || {}) })),
  ],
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
