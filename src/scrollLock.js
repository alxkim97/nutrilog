// While a sheet or confirm box is open, the page behind it must not scroll.
// iOS ignores overflow:hidden on <body> for touch scrolling, so the body is
// pinned in place (position: fixed at the current offset) and put back where it
// was on close. Watches <body> for overlays, so every sheet gets this without
// opting in.
const OVERLAYS = '.sheet-overlay, .confirm-overlay'

export function isOverlayOpen() {
  return !!document.querySelector(OVERLAYS)
}

export function setupScrollLock() {
  let lockedAt = null // scroll offset while locked, null when unlocked
  const body = document.body

  const lock = () => {
    lockedAt = window.scrollY
    Object.assign(body.style, { position: 'fixed', top: `-${lockedAt}px`, left: '0', right: '0' })
  }
  const unlock = () => {
    const y = lockedAt
    lockedAt = null
    Object.assign(body.style, { position: '', top: '', left: '', right: '' })
    window.scrollTo(0, y)
  }

  new MutationObserver(() => {
    const open = isOverlayOpen()
    if (open && lockedAt === null) lock()
    else if (!open && lockedAt !== null) unlock()
  }).observe(body, { childList: true })
}
