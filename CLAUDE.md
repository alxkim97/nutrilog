# NutriLog — handoff (updated 2026-12-03)

## v2.21.0 (2026-12-03): Claude reaches everything in its profile + Lean Bulk recalibration
- **SQL run + verified:** SUPABASE-SETUP.md "2026-12-03 — Claude goals" and "2026-12-03 (later) — Claude reaches everything" (functions `nutrilog_set_settings`, `nutrilog_set_item`; delegate read on templates/recipes/check-ins; log column `item_key`). `nutrilog_set_goal` still exists (has the old bare-literal ask bug: raising fat with cholesterol mgmt on errors "malformed array literal") — drop it once nothing uses it: `drop function public.nutrilog_set_goal(uuid, text, jsonb, boolean, boolean);`
- **Design (user approved):** whitelisted, one item at a time, never whole blobs. Settings: every key except `savedAt`/`deletedDates`; `activity` must be a dropdown value (1.2/1.375/1.55/1.725/1.9 — anything else breaks the desktop select → silently 1.55); `dayNotes` merge per date. Items: templates `tpl_…`, recipes `r_…` by id; check-ins keyed by their ISO `date` string, list kept sorted oldest→newest (desktop uses the last one as latest). Same editing window, `alex` only, every change logged with Undo (`src/claudeAccess.js` undoGoal/undoItem; refuses if changed again since).
- **Helper:** `settings [--json]`, `set-settings` (alias `set-goal`), `templates|recipes [text] [--json]`, `checkins [--json]`, `set-item <area> <key> '<json>'|null`. Dry run by default; `--apply`, `--confirmed` only after the user OKs the listed asks.
- **Desktop:** re-reads settings/templates/recipes/check-ins on window focus (15 s throttle) and every 60 s (`NutriCloud.refreshBlobs` + `takeBlobsFromCloud` in legacy-app.js); settings skipped while the Settings form is dirty. Blank target weight no longer saves as 74. Cholesterol-mode wording corrected (AHA limits SAT fat 5–6% kcal, not total fat).
- **Applied 2026-12-03 09:41 (user approved):** Lean Bulk (+300), activity 1.55→1.2, BF 13→15, kcal 2,532 (2,400–2,700), P 160 (min 136), F 63 (56–70), C 331 (291–358), Fi 35 (28–44), satFatPct 10→6, macros custom. Undo of that log row still to be tested by the user after this release.
- **Why ×1.2 (evidence):** logged intake 6 Mar–2 Dec avg 2,199 (2,271 full days) while weight 78.0→75.7–76.4 (checkup vs Dec) → maintenance ≈ 2,250–2,330; flat at ~75.5 since Jul on ~2,100 logged. Iron Log: 3.5–4.2 sessions/wk since Jul (31–40 min, ~40 sets/wk); WalkLog: 2–3 treadmill walks/wk (28 min, 5 km/h, 12%); desk job. WalkLog `walklog_steps_import` is a ~18:00 pre-walk snapshot, NOT daily steps. BMR (HB revised, 75.7 kg) 1,860 → ×1.2 = 2,232. **Re-check after 3–4 weeks of check-ins:** target gain 0.25–0.35 kg/wk; adjust activity or kcal if off.

## (Original brief) let Claude manage the weight goal + plan
User request: "I want you to have access to control my weight goal and plan too." Their goal is now muscle gain, **target weight 80 kg** (they will set it themselves in the desktop app: Settings → Goal Planning, "body fat %, target weight, timeline"). Nothing for this task is built yet. Claude is NOT allowed today to touch settings (by design of v2.18.0: `nutrilog_settings` is out of the helper's reach).
**Proposed design (agreed in principle, not yet confirmed by the user):**
- Read: the helper may read the connected profile's (`alex` only) settings row while connected.
- Write: NOT raw table writes (settings are one jsonb blob per profile merged three-way — a stray write could wipe other keys). Use a `security definer` RPC, e.g. `nutrilog_set_goal(profile, patch jsonb)`, that (a) requires `nutrilog_can_edit(owner, profile)` (same editing window), (b) only accepts a whitelist of keys, (c) validates ranges, (d) merges into `data` and sets `savedAt`, (e) writes a row to `nutrilog_delegate_log` with before/after so Settings → Claude access / the Claude activity page shows it with Undo (extend `src/claudeAccess.js` undo for the settings table).
- Helper commands in `scripts/nutrilog-claude.mjs`: `settings` (read goal/plan) and `set-goal '<json>'` (dry run first, `--apply` to write); update the usage block at the top of the file.
- App: show goal changes in the Claude activity page (phone `claudeLog` view + desktop sidebar "Claude activity") and the banner.
- User runs the new SQL themselves (add a "2026-12-0x — Claude goals" block to SUPABASE-SETUP.md, idempotent, with a read-only check query). Then push (Vercel) + `npm run release`.
**Step 1 (read-only): find the exact fields.** Read `src/desktop/legacy-app.js` (Goal Planning: `toggleGoalSetup`, `~4686` "Recalculate protein/carbs/fiber targets from body weight", settings keys for target weight, body-fat %, timeline, daily kcal range, protein/carb/fat/fiber targets) and `src/nutrition.js` (`goalFor`, `macroOrder`) and propose the whitelist + ranges.
**Open questions for the user (asked, NOT answered yet):**
1. Scope: weight goal + timeline + body fat % **and** the daily kcal / protein / carbs / fat / fibre targets? (Claude suggested all of them.)
2. Same editing window as entries/foods, or a separate switch? (Suggested: same window.)
3. `alex` profile only? (Mom/Dad/Aomsin stay out of reach, as today.)
4. Safety limits: refuse + ask for e.g. < 1,200 kcal, or a goal > 15 kg from current weight? (Suggested: yes.)
Muscle gain probably means higher kcal than the current range (2,150–2,550) — propose new targets after the user sets 80 kg; Claude can only suggest until this feature exists.
**Rules that apply:** never accept passwords in chat; never write to the user's cloud data except through the helper while an editing window is open; the user runs all SQL. NEVER `signOut()` globally (see "Logins" below). Other Claude sessions push to this repo (v2.20.x came from another one): `git pull --rebase` before editing/pushing. Per-PC setup: `npm install`, `node scripts/save-session.mjs` (the helper session file is gitignored and per-PC; user signs in as the helper `alera.gamez+claude@…` themselves), `gh auth login` if releasing.

## Done 2026-12-01/02 (this PC, via the helper) — for context
- Photo inbox in daily use: iPhone library photos DO keep the real EXIF time (`time_source: exif`); camera-in-app photos give `file`. Claude logged photos with `photos` / `mark-photo`.
- Sugar / added sugar / sat fat estimated for 234 foods (labelled packaged products deliberately left blank — the user enters those from the label) and copied, scaled to the amount eaten, onto 3,641 past entries (`dump`, `bulk-edit-foods`, `fill-entries` in `scripts/nutrilog-claude.mjs`; all fill MISSING fields only). 166 foods remain blank on purpose; two foods have broken macros (banana cake 500 kcal with 0 fat/carbs; cheese 0 kcal) — skipped.
- Units: 43 entries had a blank unit (filled from their food) and a few units fixed ("pounch"→"pouch", McDonald's fries "double bars"→"serving", Jolly Cola → "pieces") with `fix-units`. Cadbury Dairy Milk Chunks food is now 1 chunks = 24.3 kcal (unit word kept "chunks" so the ~330 old entries still match).
- **"Chicken Veggie Blend (2.5 /1) - Leg" corrected:** its scrap chicken has fat (user confirmed) and recipes are weighed RAW. Food now 400 g = 562.3 kcal / P54.9 / F32 / SatFat 9 (was 416.6 / 56.7 / 14 / 4), i.e. ~170 kcal / 18 P / 11 F per 100 g raw chicken; the 27 past entries rescaled (history +~2,900 kcal). **User still has to change the scrap-chicken ingredient in the desktop recipe itself (recipes are out of the helper's reach), or re-saving the recipe will revert the food.**
- Desktop lost-login fix shipped in v2.19.1 (password prompt in place, keeps unsaved entries; all signOut calls are scope local).


## v2.20.1 (2026-12-01): desktop food edits deleted the food — FIXED
- **Cause:** desktop Food Database → Edit → Update (`submitDb` in `src/desktop/legacy-app.js`) rebuilt the food as a new object WITHOUT its `id`. The save then sent insert(new id) + delete(old id); the insert hit the unique name index (`nutrilog_foods_name`), was skipped as a "duplicate" in `saveFoods`, and the delete went through. Every desktop food edit that kept the name has done this since v2.17.0 (21 Nov). Lost: "Cheetos Corn Snack American Cheese Flavour (18 g)" (id `e6740ff9-…`), edited to add sugar/sat fat.
- **Fix:** `submitDb` keeps `id` + `_uses`; and `diffFoods` (`src/rowsShape.js`) treats a new id whose name matches a food that left the list as an update of that food (keeps the old id and use count). Tests in `test/row-sync.test.mjs` replay the loss against a name-unique library. Also removed the 500-food cap in `addToLib` (trimming would have deleted the oldest foods from the cloud; library is ~422).
- **Rule:** any code that replaces a food/entry object must carry the old `id` over. Diff-by-id saves turn a lost id into delete + insert.
- Checked 2026-12-01 from the 30 Nov backup: no food lost between the migration and 30 Nov (every old-blob name present).
- Tools: `npm run backup:cloud` now also saves `nutrilog_delegate_log` (Claude activity). `node scripts/compare-foods.mjs <older backup> [newer]` = offline lost/renamed/added/changed foods + helper food actions. `node scripts/restore-foods.mjs <backup> <id…>` = user runs it, password prompt, type yes; never overwrites.
- Done 2026-12-01: Cheetos restored (original id, uses 3); backup `2026-12-01-09-41-29_cloud.json` + compare vs 30 Nov: 0 lost, helper made 0 food writes (7 log rows total). User to re-add its sugar/sat fat on 2.20.1.

## Where things stand (read first)
- **v2.20.0 (2026-11-30), phone + desktop:**
  - Sheets freeze the page behind them (`src/scrollLock.js`: a MutationObserver pins `<body>` while any `.sheet-overlay`/`.confirm-overlay` is open; pull-to-refresh and the live-update re-render skip while one is open).
  - Edit sheet has an **Amount** field; macros (and sugar/sat fat) rescale from `_base` (same `{serving, kcal, …}` shape as desktop). Hand-typed macros become the new `_base`.
  - Photo inbox → **Log food from this photo**: the Quick Add form in a sheet (`renderQuickAdd(..., { inSheet, date, time, category, notes, onLogged })`), dated at `taken_at`, notes "from photo"; each saved entry is appended to the photo's `entry_ids` and the photo is set `logged`.
  - **Claude banner** (like Coin) on every phone screen and at the top of desktop `#main` while an editing window is open, with Stop + Activity. **Claude activity page**: phone view `claudeLog` (from banner / Settings card), desktop sidebar "Claude activity" (`#page-claude`, injected by `src/desktop/mount.js`). Grouped by day, filters, Undo, 50 per page. All in `src/claudeAccess.js`.
  - Untested on the real iPhone at release: background freeze (iOS), photo → log save.
- **Sync (v2.17.0) confirmed 2026-11-30:** `npm run backup:cloud` + `npm run check:sync` (read-only, `scripts/check-sync.mjs`): 0 double-writes, no old-table writes, 100 entries 21–30 Nov. Parents have logged nothing since 21 Nov, so their side is still untested. No *edits* were seen in that window; if an edit later doesn't stick, look there first.
- **v2.18.0 (Claude access)**: live. Desktop release published 2026-11-28.
- Helper connected (`alera.gamez+claude@…`, profile `alex`); `.nutrilog-session.json` saved on this PC 2026-11-28.
- **v2.19.0 Photo inbox: pushed (phone live) 2026-11-28; tested: camera upload OK (time_source `file`), Claude logged + marked it. Gallery EXIF still untested. Desktop release pending (do it as v2.19.1).** Steps:
  1. User runs SUPABASE-SETUP.md "2026-11-28 — Photo inbox" SQL (table, guard trigger, realtime, private bucket, storage policies).
  2. Push (Vercel) → test on the real iPhone: camera + gallery, multiple photos, check the "Taken … · from photo" source (does Safari keep EXIF from the gallery?), dismiss/restore/delete, realtime when Claude marks logged.
  3. `npm run release` only after that (desktop has no inbox UI yet; release is just to keep versions aligned).
- Files: `src/exif.js` (EXIF time, tested in `test/exif.test.mjs`), `src/photos.js` (compress, upload, fetch w/ signed URLs, purge expired on open, realtime on its own channel), `src/views/photoInbox.js` (Today section + sheets). Helper: `photos` / `mark-photo` in `scripts/nutrilog-claude.mjs`.
- Additions to the spec: `time_source` also `manual` (time edited by the user); helper can't see `dismissed` photos; a guard trigger lets the helper change only `status` (pending/logged) + `entry_ids`.

## Logins: never sign out globally (v2.19.1, 2026-11-29)
- NutriLog, Coin, Iron Log, Ledger and the condo app share ONE Supabase project and login. supabase-js `signOut()` defaults to scope **global** = logs that account out of every app/device. That caused repeated silent desktop logouts (saves refused with RLS errors while the UI still said "Signed in"); also the scripts (backup-cloud, migrate, add-fish-chip, save-session) signed the main account out everywhere when they finished.
- Fixed: every `signOut` in all five repos is `signOut({ scope: 'local' })`. Keep it that way in new code.
- Desktop now notices a lost login (after a failed save, every minute, on focus) and shows a password prompt that signs back in WITHOUT reloading, then sends the pending saves. Refuses a different account. Sign Out warns if changes are still unsaved (it reloads → they'd be lost).
- Data recovered 2026-11-29 by the helper: 5 dinner entries on 29 Nov and Aro Fish Chip on 28 Nov (time approx. 13:20).

## Photo inbox — spec (agreed 2026-11-28, built in v2.19.0)
Goal: quick food photos (camera OR gallery) saved for max 7 days, so Claude can later estimate and log them instead of them rotting unlogged in the phone gallery.
- **Phone only first** (no desktop drag-drop yet). Camera button on Today → camera or gallery, multiple photos, optional note ("ate half").
- **Time taken**: read EXIF DateTimeOriginal on the phone before upload; fallback `file.lastModified`; fallback upload time. Store `taken_at` + `time_source` (exif|file|upload) and show it editable ("Taken 12:41 · from photo"). UNVERIFIED: whether iPhone Safari keeps EXIF date when picking from the gallery — test on the real phone; LINE-saved images/screenshots lack it.
- Compress client-side to ~1600 px JPEG (~300 KB); re-encoding strips GPS (after reading the time).
- Storage: private Supabase Storage bucket (e.g. `nutrilog-photos`, path `<user_id>/<uuid>.jpg`) + table `nutrilog_photos` (id, user_id, profile_id, taken_at, time_source, note, path, status pending|logged|dismissed, entry_ids, created_at, expires_at = created_at + 7 days).
- **Keep after logging** until expiry (user chose this), showing the entries made from it. Expired: RLS hides from the helper (`expires_at > now()`); the app deletes expired files/rows on open (optionally pg_cron too).
- **Permission: same editing window** as Claude access (user chose this). Helper may read pending/unexpired photos of the connected profile (`alex` only) while connected; mark status/entry_ids only inside the window. Storage policies on `storage.objects` for the delegate mirror that.
- Phone UI: Photo inbox list (thumbnail, time, note, status, linked entries; dismiss/delete).
- Claude side: extend `scripts/nutrilog-claude.mjs` with `photos` (download pending to a scratch folder) and `mark-photo <id> logged <entryIds…>`. Log entries at `taken_at` with note "from photo, est.", match foods in the database where possible, ask the user about anything unidentifiable.
- Free-plan size fine (~20 MB/week at 10 photos/day vs 1 GB).


Personal macro tracker: Electron 44 + Vite 8 + vanilla JS desktop app, plus a phone PWA on Vercel. Backend: Supabase project "lifelog" (`jpsisvaprkrcyvwnmasb`), anon key, RLS "own rows" policies. `HANDOFF.md` / `SESSION_SUMMARY*.md` are old (June, v2.6) — ignore them. Setup SQL history: `SUPABASE-SETUP.md`.

## Status: v2.17.0 is LIVE (shipped 2026-11-21)
- Sync rebuilt: one Supabase row per entry (`nutrilog_entries`) and per food (`nutrilog_foods`), uuid ids, `extra` jsonb for extra fields, realtime updates. Old per-day JSON blobs are no longer written by v2.17.0.
- Migration done and verified: 4,073 entries + 420 foods. Backups are in `../nutrilog-backups/` (outside the repo).
- Desktop release: https://github.com/alxkim97/nutrilog/releases/tag/v2.17.0 (an installed app updates itself on open). Phone: Vercel auto-deploys from `main`.
- **Confirmed 2026-11-30** with `npm run check:sync` (see top). Re-run it any time duplicates or missing entries are suspected.

## How the data layer works (don't re-break this)
- `src/rowsShape.js`: entry/food <-> row conversion, id assignment, diffs. Tested in `test/` (`npm test`, 16 tests).
- Desktop (`src/desktop/cloudStore.js`): keeps an in-memory copy; saves are diffed by id (upsert new, update changed, delete missing). Rows from other devices are never touched. Invariant: after a save, `S.days[date]` is exactly what was sent; other devices' rows enter only via peekDay/acceptDay when nothing is unsaved. A mass-delete guard blocks saves that would empty 31+ days.
- Phone (`src/supabase.js`, `src/mealOps.js`, `src/main.js`): reads/writes rows directly, `subscribeChanges` for realtime, read-only offline cache in `src/cache.js`.
- Still blobs with three-way merges: settings, templates, recipes, check-ins.
- Optional per-entry fields in grams: `sugar`, `addedSugar`, `satFat` (unknown = missing, never 0).
- Never run SQL, `--apply`, or any write against the user's cloud data without them typing their own password. Do NOT accept passwords in chat. Scripts prompt for the password (hidden) and sign in themselves (see `scripts/migrate-to-rows.mjs`).

## Claude access (v2.18.0, built 2026-11-25 — same pattern as Coin)
- Claude acts through a separate **helper account** (the Coin helper can be reused: same Supabase project). Never the user's login.
- Grant lives in `nutrilog_delegates` (one profile, chosen = the profile active when connecting; user chose `alex` only). Connected = read that profile's entries + the food database. Editing window (`edit_until`: 1 h / rest of today / 24 h) = add/edit/delete those. Enforced by RLS policies "delegate …"; settings, targets, templates, recipes, check-ins, other profiles are out of reach.
- Every helper write is logged by a trigger in `nutrilog_delegate_log`; Settings → Claude access lists it with Undo (`src/claudeAccess.js`, shared by phone `views/settings.js` and desktop `desktop/mount.js`).
- SQL: SUPABASE-SETUP.md "2026-11-25 — Claude access". The user runs it.
- Session: the user runs `node scripts/save-session.mjs` (signs in as the helper, refuses accounts with their own NutriLog data) → `.nutrilog-session.json` (gitignored, per PC). Claude then uses `node scripts/nutrilog-claude.mjs status | day | days | foods | add-entry | edit-entry | delete-entry | add-food | edit-food | delete-food` (usage at the top of the file). If editing is off, ask the user to open a window.

## Release steps
`npm test` -> commit + push (Vercel) -> `npm run release` (needs `gh` logged in; installed 2026-11-21 via winget, so open a new terminal). Version lives in `package.json`.

## Next steps (agreed order)
1. ~~Verify v2.17.0 sync~~ — confirmed 2026-11-30 (see top). Still to see: a parent device logging after its update.
2. **Phase C cleanup:** dead stubs in `src/desktop/legacy-app.js` (~lines 406-426: `sbGet`/`sbSet`, `touchHistDate`, `history_meta`), the "Open Local Data Folder" menu item (the eggs folder still lives there), root `main.js` + `preload.js` (the app uses `main.cjs`/`preload.cjs`), the MODULE_TYPELESS_PACKAGE_JSON warning (add `"type": "module"`? check electron build first), archive old AppData JSON files. Optional: delete leftover profiles `alex_1`, `alex_kim`, `me`.
3. **Food database filter + reorganise (like Vetted):** column sort, show/hide/reorder columns, per-column filters/chips, group by type, saved layout.
4. **Recipes with yield:** build a food from ingredients + servings, show with the Thai/English "Nutrition information" label in the current Aura style. Re-add "Homemade Muesli Mix" (1 kg Aro muesli + 7 tbsp rice bran oil + 7 tbsp honey, 1 tbsp = 32 kcal ~ 8 g) — it never reached the cloud library.
5. Undo/redo.
6. ~~Claude access like Coin~~ — built in v2.18.0 (see above). Remaining: connect helper, `save-session.mjs`. Then use it for the pending chicken-leg fix below.
7. ~~Photo inbox~~ — built in v2.19.0 (see top). Later: desktop drag-drop.

## Pending data fixes (user to run, needs their password)
- `node scripts/add-fish-chip.mjs`: adds "Aro Fish Chip (1 piece, est.)" (115 kcal, 4 P, 6.5 F, 9.5 C, sugar 2, satFat 3.5 per est. 50 g piece) and logs 3 pieces today. Check whether it was already run before running again (food is skipped if present, but the entry would be logged twice).
- ~~Chicken Veggie Blend - Leg~~ food + entries corrected 2026-12-02 (see top); the recipe ingredient itself is still the user's to change.

## Look
Keep the current Aura theme. Only the "Nutrition information" label from the redesign preview was liked.

## Working preferences
Suggest a model + effort after each new request and wait for "go" (global setting). Typing "เน" is "go" on a Thai keyboard layout. Windows; shell is PowerShell/Git Bash.
