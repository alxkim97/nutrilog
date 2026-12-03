import { signOut } from '../supabase.js'
import { icon } from '../icons.js'
import { confirmDialog, escapeHtml, fmtNum, round1, toast } from '../helpers.js'
import { renderClaudeAccess } from '../claudeAccess.js'
import { MACROS, macroOrder, goalFor, capLimits } from '../nutrition.js'

// v3 look, Phase 1: same content as before minus the theme/variant pickers
// (the phone is light-only for now; the saved theme/variant keys are left as
// they are). Targets stay read-only here until the new Settings in Phase 2.
export function renderSettings(container, opts) {
  const { session, profiles, profile, settings, onSwitchProfile, onSignedOut, onOpenClaudeLog, onClaudeAccessChanged } = opts
  const kcal = goalFor(settings, 'kcal')
  const caps = capLimits(settings)

  container.innerHTML = `
    <header class="top-bar"><h1>Settings</h1></header>

    <section class="card account">
      <span class="avatar" aria-hidden="true">${escapeHtml((profile.name?.[0] || '?').toUpperCase())}</span>
      <div class="account-main">
        <div class="account-name">${escapeHtml(profile.name)}</div>
        <div class="account-email">${escapeHtml(session?.user?.email || '')}</div>
      </div>
    </section>

    ${profiles.length > 1 ? `
    <h2>Profile</h2>
    <div class="card list" id="profileList">
      ${profiles.map(p => `
        <button class="option-row" type="button" data-id="${escapeHtml(p.id)}" aria-pressed="${p.id === profile.id}">
          <span>${escapeHtml(p.name)}</span>
          ${p.id === profile.id ? `<span class="option-check">${icon('check', 18)}</span>` : ''}
        </button>`).join('')}
    </div>` : ''}

    <section class="target-block">
      <div class="tb-k">Daily target</div>
      <div class="tb-big">${kcal.target != null ? fmtNum(kcal.target) : '—'}<small> kcal</small></div>
      ${kcal.min != null && kcal.max != null ? `<div class="tb-note">Aim for ${fmtNum(kcal.min)}–${fmtNum(kcal.max)}</div>` : ''}
      <div class="tb-macros">${macroOrder(settings).map(k => macroMiniHtml(k, goalFor(settings, k))).join('')}</div>
      <div class="tb-limits">
        <span>Sat fat under <b>${caps.satFat ? caps.satFat + ' g' : '—'}</b></span>
        <span>Added sugar under <b>${caps.addedSugar} g</b></span>
      </div>
      <div class="tb-note">Targets are set in the desktop app's Settings.</div>
    </section>

    <h2>Claude access</h2>
    <section class="card" id="claudeAccess"></section>

    <button class="btn secondary danger-text" id="signOutBtn" type="button">${icon('logOut', 18)} Sign out</button>

    <div class="version">NutriLog v${__APP_VERSION__}</div>
  `

  container.querySelectorAll('#profileList .option-row').forEach(btn => {
    btn.onclick = () => { if (btn.dataset.id !== profile.id) onSwitchProfile(btn.dataset.id) }
  })
  renderClaudeAccess(container.querySelector('#claudeAccess'), {
    profileId: profile.id, profileName: profile.name, toast,
    onOpenLog: onOpenClaudeLog, onChanged: onClaudeAccessChanged,
    confirm: (msg, label) => confirmDialog(msg, label, { danger: label === 'Disconnect' }),
  })
  container.querySelector('#signOutBtn').onclick = async () => {
    if (!(await confirmDialog('Sign out?', 'Sign out'))) return
    await signOut()
    onSignedOut()
  }
}

function macroMiniHtml(key, goal) {
  const d = MACROS[key]
  const range = goal.min != null && goal.max != null ? `${round1(goal.min)}–${round1(goal.max)}`
    : goal.min != null ? `min ${round1(goal.min)}` : goal.max != null ? `max ${round1(goal.max)}` : ''
  return `
    <div class="tb-macro">
      <i style="background:${d.color}"></i>
      <b>${goal.target != null ? round1(goal.target) : '—'}</b>
      <span>${d.label} g</span>
      ${range ? `<small>${range}</small>` : ''}
    </div>`
}
