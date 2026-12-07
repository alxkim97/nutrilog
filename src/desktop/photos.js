// Desktop Photo inbox (2026-12-07): the food photos snapped on the phone, as a
// sidebar page. Grid grouped by the day taken; a click opens a large viewer with
// the time, note, status and the entries logged from it (each opens that day in
// History), Save / Dismiss / Restore / Delete, ← → to step through.
// Logging food from a photo stays on the phone (or Claude): the phone's log sheet
// writes rows directly, which would bypass the desktop store's unsaved edits.
import * as cloud from '../photos.js'
import { pickPhotos, SOURCE_LABEL, STATUS_LABEL } from '../views/photoInbox.js'
import { icon } from '../icons.js'
import { escapeHtml, fmtNum, todayStr, nowTime, dateHeaderLabel, confirmDialog, sumMacros } from '../helpers.js'
import { NutriCloud } from './cloudStore.js'

// Swappable so the dev preview can answer from memory.
export const photoApi = {
  fetchPhotos: cloud.fetchPhotos,
  updatePhoto: cloud.updatePhoto,
  deletePhoto: cloud.deletePhoto,
  subscribePhotos: cloud.subscribePhotos,
  purgeExpiredPhotos: cloud.purgeExpiredPhotos,
  pickPhotos,
}

const FILTERS = [['all', 'All'], ['pending', 'Waiting'], ['logged', 'Logged'], ['dismissed', 'Dismissed']]
const NAV_SVG = icon('camera', 18)

let photos = []
let loaded = false
let filter = 'all'
let page = 0
const PER_PAGE = 12
let loadErr = ''
let unsub = null
let loading = null
let lastLoad = 0

const toast = msg => window.toast?.(msg)
const profileId = () => NutriCloud.profileId
const pad = n => String(n).padStart(2, '0')
const hm = d => `${pad(d.getHours())}:${pad(d.getMinutes())}`
const daysLeft = p => Math.max(0, Math.ceil((new Date(p.expires_at) - Date.now()) / 86400000))
const keptLabel = p => { const n = daysLeft(p); return n <= 1 ? 'Deleted within a day' : `Kept ${n} more days` }
const pageOpen = () => document.getElementById('page-photos')?.classList.contains('active')

// Every logged entry by id (today's live meals included), with its date.
function entriesById() {
  const days = window.v3HistState?.().days || {}
  const map = new Map()
  for (const [date, list] of Object.entries(days)) for (const e of list || []) if (e?.id) map.set(e.id, { ...e, date })
  return map
}

async function load({ quiet = false } = {}) {
  if (loading) return loading
  loading = (async () => {
    try {
      photos = await photoApi.fetchPhotos(profileId())
      loadErr = ''
    } catch (e) {
      console.warn('Photo inbox not loaded:', e)
      if (!quiet || !loaded) loadErr = e.message || 'Could not load photos'
    }
    loaded = true
    lastLoad = Date.now()
    loading = null
    updateBadge()
    if (pageOpen()) draw()
  })()
  return loading
}

function updateBadge() {
  const pill = document.getElementById('photosBadge')
  if (!pill) return
  const n = photos.filter(p => p.status === 'pending').length
  pill.textContent = n
  pill.hidden = !n
  pill.title = n ? `${n} waiting to be logged` : ''
}

/* ── page ── */

export function mountPhotosPage() {
  const main = document.getElementById('main')
  const after = document.getElementById('nav-history')
  if (!main || !after) return
  const page = document.createElement('div')
  page.className = 'page'
  page.id = 'page-photos'
  page.innerHTML = '<div class="v3 desk-photos" id="v3Photos"></div>'
  main.appendChild(page)

  const nav = document.createElement('div')
  nav.className = 'nav-item'
  nav.id = 'nav-photos'
  nav.dataset.page = 'photos'
  nav.innerHTML = `${NAV_SVG} <span class="nav-label">Photos</span><span class="nav-pill" id="photosBadge" hidden>0</span>`
  nav.onclick = openPhotosPage
  after.after(nav)

  photoApi.purgeExpiredPhotos()?.catch?.(() => {})
  load({ quiet: true })
  resubscribe()
  // Back on the window: catch anything realtime missed (throttled).
  window.addEventListener('focus', () => { if (Date.now() - lastLoad > 15_000) load({ quiet: true }) })
}

function resubscribe() {
  try { unsub?.() } catch { /* already gone */ }
  unsub = null
  if (!profileId()) return
  try { unsub = photoApi.subscribePhotos(profileId(), () => load({ quiet: true })) } catch (e) { console.warn('Photo realtime off:', e) }
}

export function openPhotosPage() {
  page = 0
  window.showPage('photos', document.getElementById('nav-photos'))
  document.getElementById('pageTitle').textContent = 'Photos'
  draw()
  if (Date.now() - lastLoad > 5_000) load({ quiet: true })
}

function draw() {
  const el = document.getElementById('v3Photos')
  if (!el) return
  const counts = Object.fromEntries(FILTERS.map(([k]) => [k, k === 'all' ? photos.length : photos.filter(p => p.status === k).length]))
  const shown = filter === 'all' ? photos : photos.filter(p => p.status === filter)
  const pages = Math.max(1, Math.ceil(shown.length / PER_PAGE))
  page = Math.min(page, pages - 1)
  const dayTotal = new Map()
  for (const p of shown) {
    const day = todayStr(new Date(p.taken_at))
    dayTotal.set(day, (dayTotal.get(day) || 0) + 1)
  }
  const byDay = new Map()
  for (const p of shown.slice(page * PER_PAGE, (page + 1) * PER_PAGE)) {
    const day = todayStr(new Date(p.taken_at))
    if (!byDay.has(day)) byDay.set(day, [])
    byDay.get(day).push(p)
  }
  const ents = entriesById()

  el.innerHTML = `
    <div class="ph-bar">
      <div class="ph-sum">
        ${counts.pending ? `<b>${counts.pending}</b> waiting for Claude` : 'Nothing waiting'}<span class="ph-dot">·</span>photos are kept 7 days
      </div>
      <div class="segmented sm ph-filter" role="tablist">
        ${FILTERS.map(([k, label]) => `<button type="button" data-f="${k}" class="${filter === k ? 'active' : ''}">${label}${counts[k] ? ` <span class="ph-n">${counts[k]}</span>` : ''}</button>`).join('')}
      </div>
      <button class="btn ph-add" id="phAdd" type="button">${icon('camera', 17)} Add photos</button>
    </div>
    ${loadErr ? `<div class="card ph-empty"><b>Couldn't load photos</b><span>${escapeHtml(loadErr)}</span><button class="btn secondary" id="phRetry" type="button">Try again</button></div>` : ''}
    ${!loaded ? '<div class="card ph-empty"><span>Loading photos…</span></div>' : ''}
    ${loaded && !loadErr && !shown.length ? `<div class="card ph-empty">${icon('camera', 28)}<b>${photos.length ? 'No photos here' : 'No photos'}</b><span>${photos.length ? 'Try another filter.' : 'Snap a meal on the phone (Today → Photo) or add one here; Claude can estimate and log it later.'}</span></div>` : ''}
    ${[...byDay].map(([day, list]) => `
      <section class="ph-day">
        <h3>${escapeHtml(dateHeaderLabel(day))} <span>${dayTotal.get(day)} photo${dayTotal.get(day) === 1 ? '' : 's'}</span></h3>
        <div class="ph-grid">${list.map(p => cardHtml(p, ents)).join('')}</div>
      </section>`).join('')}
    ${pages > 1 ? `<nav class="ph-pager" aria-label="Pages">
      <button type="button" id="phPrev" ${page === 0 ? 'disabled' : ''}>‹ Newer</button>
      <span>Page ${page + 1} of ${pages}</span>
      <button type="button" id="phNext" ${page >= pages - 1 ? 'disabled' : ''}>Older ›</button>
    </nav>` : ''}`

  peek.close()
  const turn = dir => { page += dir; draw(); document.getElementById('main')?.scrollTo(0, 0) }
  el.querySelector('#phPrev')?.addEventListener('click', () => turn(-1))
  el.querySelector('#phNext')?.addEventListener('click', () => turn(1))
  el.querySelectorAll('.ph-filter button').forEach(b => { b.onclick = () => { filter = b.dataset.f; page = 0; draw() } })
  el.querySelector('#phAdd').onclick = () => photoApi.pickPhotos({ id: profileId() }, () => load())
  el.querySelector('#phRetry')?.addEventListener('click', () => { loadErr = ''; loaded = false; draw(); load() })
  el.querySelectorAll('.ph-card').forEach(c => {
    c.onclick = () => { peek.close(); openViewer(c.dataset.id, shown.map(p => p.id)) }
    c.onmouseenter = () => peek.show(c, shown.find(p => p.id === c.dataset.id))
    c.onmouseleave = () => peek.close()
  })
}

function linkedOf(p, ents) {
  const ids = p.entry_ids || []
  const list = ids.map(id => ents.get(id)).filter(Boolean)
  return { list, missing: ids.length - list.length, kcal: list.reduce((s, e) => s + (Number(e.kcal) || 0), 0) }
}

function cardHtml(p, ents) {
  const d = new Date(p.taken_at)
  const { list, missing, kcal } = linkedOf(p, ents)
  return `
    <button class="ph-card ${p.status}" type="button" data-id="${escapeHtml(p.id)}">
      <span class="ph-img">${p.url ? `<img src="${escapeHtml(p.url)}" alt="" loading="lazy" />` : icon('camera', 28)}
        <span class="photo-status ${p.status}">${STATUS_LABEL[p.status] || p.status}</span></span>
      <span class="ph-meta">
        <span class="ph-time">${hm(d)}<span class="ph-src">${escapeHtml(SOURCE_LABEL[p.time_source] || '')}</span></span>
        ${p.note ? `<span class="ph-note">“${escapeHtml(p.note)}”</span>` : ''}
        ${list.length ? `<span class="ph-linked"><span>${escapeHtml(list.slice(0, 2).map(e => e.name).join(', '))}${list.length > 2 ? ` +${list.length - 2}` : ''}</span><b>${fmtNum(kcal)} kcal</b></span>` : ''}
        ${!list.length && missing ? `<span class="ph-linked muted">${missing} entr${missing === 1 ? 'y' : 'ies'} since deleted</span>` : ''}
        <span class="ph-kept">${keptLabel(p)}</span>
      </span>
    </button>`
}

/* ── hover card: what was logged from the photo, with its totals ── */

// Same look as the template hover card (.tpl-peek); it only shows, a click on
// the photo still opens the viewer.
const peek = {
  el: null,
  timer: 0,
  show(anchor, p) {
    if (!p) return
    clearTimeout(this.timer)
    this.timer = setTimeout(() => this.open(anchor, p), 180)
  },
  open(anchor, p) {
    if (!anchor.isConnected || !pageOpen()) return
    if (!this.el) {
      this.el = document.createElement('div')
      this.el.className = 'tpl-peek ph-peek'
      document.body.appendChild(this.el)
      document.getElementById('main')?.addEventListener('scroll', () => this.close())
    }
    const el = this.el
    const d = new Date(p.taken_at)
    const { list, missing } = linkedOf(p, entriesById())
    const tot = sumMacros(list)
    const empty = p.status === 'dismissed' ? 'Dismissed, nothing logged from it.' : missing ? '' : 'Nothing logged from it yet.'
    el.innerHTML = `
      <div class="tp-name">${escapeHtml(dateHeaderLabel(todayStr(d)))}, ${hm(d)}</div>
      ${list.length ? `
        <div class="tp-tots">
          <span class="k"><b>${fmtNum(tot.kcal)}</b> kcal</span>
          <span class="p"><b>${Math.round(tot.protein)}</b> P</span>
          <span class="c"><b>${Math.round(tot.carbs)}</b> C</span>
          <span class="f"><b>${Math.round(tot.fat)}</b> F</span>
          <span class="fi"><b>${Math.round(tot.fiber)}</b> Fi</span>
        </div>
        <div class="tp-list">${list.map(m => `
          <div class="tp-row">
            <span class="tp-cat">${escapeHtml(m.time || '')}</span>
            <span class="tp-food">${escapeHtml(m.name)}<small>${escapeHtml(`${m.serving ?? ''} ${m.unit || ''}`.trim())}</small></span>
            <span class="tp-kcal">${fmtNum(m.kcal)}</span>
          </div>`).join('')}
        </div>` : ''}
      ${p.note ? `<div class="php-line">“${escapeHtml(p.note)}”</div>` : ''}
      ${!list.length && empty ? `<div class="php-line muted">${empty}</div>` : ''}
      ${missing ? `<div class="php-line muted">${missing} entr${missing === 1 ? 'y' : 'ies'} since deleted</div>` : ''}`
    el.classList.add('open')
    // beside the photo (right if it fits), kept inside the window
    const r = anchor.getBoundingClientRect()
    const w = el.offsetWidth, h = el.offsetHeight
    el.style.left = (r.right + 12 + w < innerWidth - 8 ? r.right + 12 : Math.max(8, r.left - w - 12)) + 'px'
    el.style.top = Math.max(8, Math.min(r.top, innerHeight - h - 8)) + 'px'
  },
  close() {
    clearTimeout(this.timer)
    this.el?.classList.remove('open')
  },
}

/* ── large viewer ── */

function openViewer(id, order) {
  const portal = document.querySelector('.v3-portal') || document.body
  const overlay = document.createElement('div')
  overlay.className = 'v3 ph-viewer'
  overlay.setAttribute('role', 'dialog')
  overlay.setAttribute('aria-modal', 'true')
  overlay.setAttribute('aria-label', 'Photo')
  portal.appendChild(overlay)

  let cur = id
  let busy = false
  const close = () => { overlay.remove(); document.removeEventListener('keydown', onKey, true) }
  const step = dir => {
    const i = order.indexOf(cur)
    const next = order[i + dir]
    if (next && photos.some(p => p.id === next)) { cur = next; show() }
  }
  const onKey = e => {
    if (document.querySelector('.confirm-overlay')) return
    const typing = /^(INPUT|TEXTAREA)$/.test(document.activeElement?.tagName)
    if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); close() }
    else if (!typing && e.key === 'ArrowLeft') { e.preventDefault(); step(-1) }
    else if (!typing && e.key === 'ArrowRight') { e.preventDefault(); step(1) }
  }
  document.addEventListener('keydown', onKey, true)
  overlay.onclick = e => { if (e.target === overlay || e.target.classList.contains('phv-stage')) close() }

  const run = async (fn, okMsg, { closeAfter = false } = {}) => {
    if (busy) return
    busy = true
    try { await fn(); toast(okMsg); await load(); if (closeAfter) close(); else show() } catch (e) { toast(e.message || 'Failed') } finally { busy = false }
  }

  function show() {
    const p = photos.find(x => x.id === cur)
    if (!p) { close(); return }
    const d = new Date(p.taken_at)
    const i = order.indexOf(cur)
    const { list, missing, kcal } = linkedOf(p, entriesById())
    overlay.innerHTML = `
      <div class="phv-stage">
        ${p.url ? `<img src="${escapeHtml(p.url)}" alt="Food photo" />` : `<div class="phv-missing">${icon('camera', 40)}<span>Image not available</span></div>`}
        <button class="phv-nav prev" type="button" aria-label="Previous photo" ${i > 0 ? '' : 'disabled'}>${icon('chevronLeft', 22)}</button>
        <button class="phv-nav next" type="button" aria-label="Next photo" ${i < order.length - 1 ? '' : 'disabled'}>${icon('chevronRight', 22)}</button>
      </div>
      <aside class="phv-side">
        <div class="phv-head">
          <span class="photo-status ${p.status}">${STATUS_LABEL[p.status] || p.status}</span>
          <span class="phv-count">${i + 1} of ${order.length}</span>
          <button class="icon-btn" id="phvClose" type="button" aria-label="Close">${icon('x', 18)}</button>
        </div>
        <h2>${escapeHtml(dateHeaderLabel(todayStr(d)))}, ${hm(d)}</h2>
        <p class="hint phv-kept">${keptLabel(p)}</p>
        ${list.length || missing ? `
          <label>Logged as</label>
          <div class="phv-ents">
            ${list.map(e => `
              <button class="phv-ent" type="button" data-date="${escapeHtml(e.date)}" title="Open ${escapeHtml(e.date)} in History">
                <span><b>${escapeHtml(e.name)}</b><small>${escapeHtml(dateHeaderLabel(e.date))} · ${escapeHtml(e.time || '')}</small></span>
                <span class="phv-kcal">${fmtNum(e.kcal)}</span>
              </button>`).join('')}
            ${missing ? `<div class="phv-ent muted">${missing} entr${missing === 1 ? 'y' : 'ies'} since deleted</div>` : ''}
            ${list.length > 1 ? `<div class="phv-total"><span>Total</span><b>${fmtNum(kcal)} kcal</b></div>` : ''}
          </div>` : ''}
        <label for="phvTime">Taken <span class="opt">${escapeHtml(SOURCE_LABEL[p.time_source] || '')}</span></label>
        <input id="phvTime" type="datetime-local" value="${todayStr(d)}T${nowTime(d)}" />
        <label for="phvNote">Note <span class="opt">optional</span></label>
        <input id="phvNote" type="text" value="${escapeHtml(p.note || '')}" placeholder="e.g. ate half" />
        <button class="btn" id="phvSave" type="button" disabled>${icon('check', 18)} Save</button>
        <div class="phv-actions">
          ${p.status === 'dismissed'
            ? '<button class="btn secondary" id="phvRestore" type="button">Restore</button>'
            : p.status === 'pending' ? `<button class="btn secondary" id="phvDismiss" type="button">${icon('x', 16)} Dismiss</button>` : ''}
          <button class="btn secondary phv-del" id="phvDelete" type="button">${icon('trash', 16)} Delete</button>
        </div>
        ${p.status === 'pending' ? '<p class="hint">Dismiss hides it from Claude (e.g. you logged it yourself). Logging from a photo is on the phone.</p>' : ''}
      </aside>`

    const q = s => overlay.querySelector(s)
    q('#phvClose').onclick = close
    q('.phv-nav.prev').onclick = () => step(-1)
    q('.phv-nav.next').onclick = () => step(1)
    const patchOf = () => {
      const nd = new Date(q('#phvTime').value)
      const note = q('#phvNote').value.trim() || null
      const patch = {}
      if (!isNaN(nd) && Math.abs(nd - d) >= 60000) { patch.taken_at = nd.toISOString(); patch.time_source = 'manual' }
      if (note !== (p.note || null)) patch.note = note
      return patch
    }
    const dirty = () => { q('#phvSave').disabled = !Object.keys(patchOf()).length }
    q('#phvTime').oninput = dirty
    q('#phvNote').oninput = dirty
    q('#phvNote').onkeydown = e => { if (e.key === 'Enter' && !q('#phvSave').disabled) q('#phvSave').click() }
    q('#phvSave').onclick = () => run(() => photoApi.updatePhoto(p.id, patchOf()), 'Saved')
    q('#phvDismiss')?.addEventListener('click', () => run(() => photoApi.updatePhoto(p.id, { status: 'dismissed' }), 'Dismissed'))
    q('#phvRestore')?.addEventListener('click', () => run(() => photoApi.updatePhoto(p.id, { status: 'pending' }), 'Back in the inbox'))
    q('#phvDelete').onclick = async () => {
      if (!(await confirmDialog('Delete this photo? Entries logged from it stay.'))) return
      const i = order.indexOf(p.id)
      order.splice(i, 1)
      const next = order[i] || order[i - 1]
      if (next) cur = next
      run(() => photoApi.deletePhoto(p), 'Photo deleted', { closeAfter: !next })
    }
    overlay.querySelectorAll('.phv-ent[data-date]').forEach(b => {
      b.onclick = () => {
        close()
        window.showPage('history', document.getElementById('nav-history'))
        window.v3HistPick?.(b.dataset.date)
      }
    })
  }
  show()
}

// Profile switch (legacy calls this through the window hook).
export function photosProfileChanged() {
  peek.close()
  page = 0
  photos = []
  loaded = false
  resubscribe()
  load({ quiet: true })
}
