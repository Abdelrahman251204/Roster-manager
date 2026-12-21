// Round 4 backend: pinned people, custom quotas/exemptions, personal invite
// links, preferences CSV export/import, integrity + suggestions + publish
// gate. Worker E2E on in-memory fake D1 (same harness as round3/seeds).
import assert from 'node:assert'
import { execSync } from 'node:child_process'
import { DatabaseSync } from 'node:sqlite'
import { validatePreferences, validateAssignments, blocking } from '../src/rules.ts'
import { effectiveQuotas, fulfilment, parseCustom } from '../src/domain.ts'

// --- unit: custom quotas / exemptions / fulfilment cap ---
assert.deepEqual(effectiveQuotas({ M: 2, L: 6, N: 2 }, { custom: { quotas: { L: 14 }, exemptions: [] } }),
  { M: 2, L: 14, N: 2 })
assert.equal(parseCustom('{"quotas":{"L":14},"exemptions":["R-05"],"reason":"x"}').quotas.L, 14)
const rulesCfg = { shiftTypes: ['M', 'L', 'N'], quotas: { M: 2, L: 6, N: 2 },
  maxShiftsPer7Days: 4, maxConsecutiveDaysOff: 31, maxUnavailableDays: 3,
  daysInMonth: 31, monthLabel: 'يناير' }
const sixInRow = [1, 2, 3, 4, 5, 6].map((day) => ({ day, shift: 'L' }))
assert.ok(blocking(validatePreferences(sixInRow, rulesCfg)).some((v) => v.code === 'R-05'))
assert.ok(!blocking(validatePreferences(sixInRow, { ...rulesCfg, exemptions: ['R-05'] }))
  .some((v) => v.code === 'R-05'), 'exempted R-05 skipped')
const fourteenL = Array.from({ length: 14 }, (_, i) => ({ day: 1 + i * 2, shift: 'L' }))
assert.ok(blocking(validatePreferences(fourteenL, rulesCfg)).some((v) => v.code === 'R-03'),
  '14 Long blocked by default quota 6')
assert.equal(blocking(validatePreferences(fourteenL,
  { ...rulesCfg, quotas: { M: 0, L: 14, N: 0 } })).length, 0, '14 Long allowed with custom quota')
const va = validateAssignments(
  [{ id: 'a', fullName: 'أ', custom: { quotas: { L: 14, M: 0, N: 0 }, exemptions: [] } }],
  fourteenL.map((e) => ({ personId: 'a', ...e })), [],
  { ...rulesCfg, daily: { M: { min: 0, max: 99 }, L: { min: 0, max: 99 }, N: { min: 0, max: 99 } } })
assert.ok(!va.some((v) => v.code === 'R-22'), 'validateAssignments honours custom quota')
const ful = fulfilment(
  [{ id: 'a', code: 'P-001', fullName: 'أ', custom: { quotas: { L: 2 }, exemptions: [] } }],
  [1, 3, 5].map((day) => ({ personId: 'a', day, shift: 'L' })),
  [1, 3].map((day) => ({ personId: 'a', day, shift: 'L' })),
  new Set(['a']), undefined, { L: 6 })
assert.deepEqual([ful[0].requested, ful[0].matched, ful[0].pct], [2, 2, 100],
  'fulfilment denominator capped at custom quota')

// --- worker E2E ---
execSync('./node_modules/.bin/esbuild worker/index.ts --bundle --format=esm --platform=neutral ' +
  '--loader:.sql=text --outfile=/tmp/roster-worker-round4-test.mjs', { stdio: 'pipe' })
const worker = (await import('/tmp/roster-worker-round4-test.mjs')).default
const db = new DatabaseSync(':memory:')
const stmt = (sql, binds = []) => ({
  bind: (...b) => stmt(sql, b),
  run: async () => { db.prepare(sql).run(...binds); return { success: true } },
  first: async () => db.prepare(sql).get(...binds) ?? null,
  all: async () => ({ results: db.prepare(sql).all(...binds) }),
})
const env = { DB: { prepare: (sql) => stmt(sql), batch: async (ss) => { for (const s of ss) await s.run() } } }
const call = async (path, { method = 'POST', body, token } = {}) => {
  const res = await worker.fetch(new Request('https://roster.test' + path, {
    method, headers: { 'content-type': 'application/json', ...(token ? { authorization: 'Bearer ' + token } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  }), env)
  const text = new TextDecoder('utf-8', { ignoreBOM: true }).decode(await res.arrayBuffer())
  let data = {}
  try { data = JSON.parse(text) } catch {}
  return { status: res.status, data, text, headers: res.headers }
}

const signup = await call('/api/auth/signup', { body: { name: 'المالك', email: 'owner@test.local', password: 'password123' } })
const tok = signup.data.token
const names = Array.from({ length: 12 }, (_, i) => ({ name: `طالب تجريبي رقم ${i + 1}` }))
const config = { shifts: [
  { code: 'M', name: 'مورنينج', start: '08:00', end: '14:00', quota: 2, min: 0, max: 12, color: '#d97706', restAfter: false },
  { code: 'L', name: 'لونج', start: '08:00', end: '17:00', quota: 6, min: 2, max: 12, color: '#2563eb', restAfter: false },
  { code: 'N', name: 'نايت', start: '20:00', end: '08:00', quota: 2, min: 0, max: 12, color: '#7c3aed', restAfter: true },
], maxShiftsPer7Days: 4, maxConsecutiveDaysOff: 31, maxUnavailableDays: 3 }
const room = await call('/api/rooms', { token: tok, body: { name: 'جروب راوند4', names, config } })
assert.equal(room.status, 200, JSON.stringify(room.data))
const roomId = room.data.id
const roomGet = await call(`/api/rooms/${roomId}`, { method: 'GET', token: tok })
const people = roomGet.data.people
const [p1, p2, p3, p4, p5, p6] = people
assert.ok(people.every((p) => p.pinned === false && p.custom === null && p.hasInvite === false),
  'people list carries pinned/custom/hasInvite defaults')
const proj = await call(`/api/rooms/${roomId}/projects`, { token: tok, body: { month: '2027-01' } })
const projectId = proj.data.id
const share = roomGet.data.room.shareToken

// custom validation errors + auth
assert.equal((await call(`/api/rooms/${roomId}/people/${p1.id}/custom`,
  { method: 'PUT', token: tok, body: { quotas: { X: 1 } } })).status, 422)
assert.equal((await call(`/api/rooms/${roomId}/people/${p1.id}/custom`,
  { method: 'PUT', token: tok, body: { quotas: { L: -1 } } })).status, 422)
assert.equal((await call(`/api/rooms/${roomId}/people/${p1.id}/custom`,
  { method: 'PUT', token: tok, body: { exemptions: ['foo'] } })).status, 422)
const stranger = await call('/api/auth/signup', { body: { name: 'غريب', email: 'x@test.local', password: 'password123' } })
assert.equal((await call(`/api/rooms/${roomId}/people/${p1.id}/pin`,
  { token: stranger.data.token, body: { pinned: true } })).status, 404)

// p1: custom quota 14 Long, invite flow submits exactly that
const custom = await call(`/api/rooms/${roomId}/people/${p1.id}/custom`,
  { method: 'PUT', token: tok, body: { quotas: { L: 14, M: 0, N: 0 }, exemptions: [], reason: 'ظروف خاصة' } })
assert.equal(custom.status, 200, JSON.stringify(custom.data))
assert.equal(custom.data.custom.quotas.L, 14)
const invite = await call(`/api/rooms/${roomId}/people/${p1.id}/invite`, { token: tok, body: {} })
assert.equal(invite.status, 200)
assert.equal(invite.data.path, `/invite/${invite.data.token}`)
const inviteGet = await call(`/api/invite/${invite.data.token}`, { method: 'GET' })
assert.equal(inviteGet.status, 200, JSON.stringify(inviteGet.data))
assert.equal(inviteGet.data.person.code, p1.code)
assert.equal(inviteGet.data.config.quotas.L, 14, 'invite config carries custom quota')
assert.equal(inviteGet.data.custom.quotas.L, 14)
assert.equal(inviteGet.data.entries, null)
assert.equal(inviteGet.data.project.month, '2027-01')
const inviteSubmit = await call(`/api/invite/${invite.data.token}/submit`, { body: { entries: fourteenL } })
assert.equal(inviteSubmit.status, 200, JSON.stringify(inviteSubmit.data))
assert.ok(inviteSubmit.data.editCode)
const inviteGet2 = await call(`/api/invite/${invite.data.token}`, { method: 'GET' })
assert.equal(inviteGet2.data.entries.length, 14)
const fifteen = [...fourteenL, { day: 29, shift: 'L' }]
assert.equal((await call(`/api/invite/${invite.data.token}/submit`, { body: { entries: fifteen } })).status, 422,
  '15th Long blocked by custom quota 14')
// public identify also exposes custom quotas after identify
const ident = await call(`/api/public/${share}/identify`,
  { body: { name: p1.fullName, editCode: inviteSubmit.data.editCode } })
assert.equal(ident.data.cfg.quotas.L, 14)
assert.equal(ident.data.effectiveQuotas.L, 14)
assert.equal(ident.data.custom.reason, 'ظروف خاصة')

// p2: R-05 exemption honoured by admin preference edit
await call(`/api/rooms/${roomId}/people/${p2.id}/custom`,
  { method: 'PUT', token: tok, body: { quotas: {}, exemptions: ['R-05'], reason: 'سفر' } })
const p2Prefs = await call(`/api/projects/${projectId}/preferences`,
  { method: 'PUT', token: tok, body: { personId: p2.id, entries: sixInRow } })
assert.equal(p2Prefs.status, 200, JSON.stringify(p2Prefs.data))

// p3: preferences, pin, builder preserves exactly
const p3Entries = [
  { day: 2, shift: 'M' }, { day: 16, shift: 'M' },
  ...[4, 7, 10, 13, 19, 22].map((day) => ({ day, shift: 'L' })),
  { day: 25, shift: 'N' }, { day: 29, shift: 'N' },
]
assert.equal((await call(`/api/projects/${projectId}/preferences`,
  { method: 'PUT', token: tok, body: { personId: p3.id, entries: p3Entries } })).status, 200)
assert.equal((await call(`/api/rooms/${roomId}/people/${p3.id}/pin`,
  { token: tok, body: { pinned: true } })).data.pinned, true)
const build1 = await call(`/api/projects/${projectId}/build`, { token: tok, body: { confirmOpen: true, force: true } })
assert.equal(build1.status, 200, JSON.stringify(build1.data).slice(0, 500))
let state = (await call(`/api/projects/${projectId}`, { method: 'GET', token: tok })).data
const cellsOf = (st, pid) => st.assignments.filter((a) => a.personId === pid)
  .map((a) => `${a.day}|${a.shift}`).sort()
assert.deepEqual(cellsOf(state, p3.id), p3Entries.map((e) => `${e.day}|${e.shift}`).sort(),
  'pinned without previous assignments = submitted preferences exactly')
assert.equal(state.assignments.filter((a) => a.personId === p1.id && a.shift === 'L').length, 14,
  'builder exact custom quota 14 Long')
assert.equal(state.assignments.filter((a) => a.personId === p1.id && a.shift !== 'L').length, 0)
assert.ok(state.people.find((p) => p.id === p1.id).hasInvite)
assert.ok(state.people.find((p) => p.id === p3.id).pinned)

// manual edit of pinned -> 409; unpin, move, re-pin, rebuild preserves previous
const moved = state.assignments.map((a) => a.personId === p3.id && a.day === 4 ? { ...a, day: 5 } : a)
const manualPinned = await call(`/api/projects/${projectId}/assignments`,
  { method: 'PUT', token: tok, body: { assignments: moved } })
assert.equal(manualPinned.status, 409, JSON.stringify(manualPinned.data))
assert.equal(manualPinned.data.error, 'pinned')
await call(`/api/rooms/${roomId}/people/${p3.id}/pin`, { token: tok, body: { pinned: false } })
assert.equal((await call(`/api/projects/${projectId}/assignments`,
  { method: 'PUT', token: tok, body: { assignments: moved } })).status, 200)
await call(`/api/rooms/${roomId}/people/${p3.id}/pin`, { token: tok, body: { pinned: true } })
const beforeRebuild = cellsOf((await call(`/api/projects/${projectId}`, { method: 'GET', token: tok })).data, p3.id)
assert.ok(beforeRebuild.includes('5|L') && !beforeRebuild.includes('4|L'))
assert.equal((await call(`/api/projects/${projectId}/build`,
  { token: tok, body: { confirmOpen: true, force: true } })).status, 200)
state = (await call(`/api/projects/${projectId}`, { method: 'GET', token: tok })).data
assert.deepEqual(cellsOf(state, p3.id), beforeRebuild,
  'pinned previous assignments preserved exactly across rebuild (not prefs)')

// --- preferences CSV export -> edit -> dryRun diff -> apply -> re-export ---
const csvPath = `/api/rooms/${roomId}/projects/${projectId}/preferences.csv`
const exp1 = await call(csvPath, { method: 'GET', token: tok })
assert.equal(exp1.status, 200)
assert.ok(exp1.headers.get('content-type').includes('text/csv; charset=utf-8'))
assert.ok(exp1.text.startsWith('\uFEFF#'), 'BOM + instruction comments')
assert.ok(exp1.text.includes('student_code,student_name,listed,excluded,pinned,filler,custom_quotas,submitted_at,day_01'))
assert.ok(exp1.text.includes('day_31'))
const editCsv = (csv, code, day, value) => csv.split('\r\n').map((line) => {
  if (!line.startsWith(code + ',')) return line
  const cells = line.split(',')
  cells[8 + day - 1] = value
  return cells.join(',')
}).join('\r\n')
const rowOf = (csv, code) => csv.split('\r\n').find((l) => l.startsWith(code + ',')).split(',')
assert.equal(rowOf(exp1.text, p1.code)[6], 'L=14;M=0;N=0', 'custom_quotas column')
assert.equal(rowOf(exp1.text, p3.code)[4], '1', 'pinned column')
const edited = editCsv(exp1.text, p4.code, 2, 'L')
const dry = await call(`/api/rooms/${roomId}/projects/${projectId}/preferences/import`,
  { token: tok, body: { csv: edited, dryRun: true } })
assert.equal(dry.status, 200, JSON.stringify(dry.data))
assert.deepEqual([dry.data.ok, dry.data.applied], [true, false])
assert.deepEqual(dry.data.diff, [{ code: p4.code, name: p4.fullName, changes: [{ day: 2, from: '', to: 'L' }] }])
state = (await call(`/api/projects/${projectId}`, { method: 'GET', token: tok })).data
assert.ok(!state.prefs.some((p) => p.personId === p4.id), 'dryRun applied nothing')
const applied = await call(`/api/rooms/${roomId}/projects/${projectId}/preferences/import`,
  { token: tok, body: { csv: edited, dryRun: false } })
assert.deepEqual([applied.data.ok, applied.data.applied], [true, true])
assert.equal(applied.data.createdEditCodes.length, 1, 'submission created with edit code')
const exp2 = await call(csvPath, { method: 'GET', token: tok })
assert.equal(rowOf(exp2.text, p4.code)[8 + 1], 'L', 're-export matches applied import')
const submittedAt1 = rowOf(exp2.text, p4.code)[7]
assert.ok(submittedAt1)
const edited2 = editCsv(exp2.text, p4.code, 4, 'L')
await call(`/api/rooms/${roomId}/projects/${projectId}/preferences/import`,
  { token: tok, body: { csv: edited2, dryRun: false } })
const exp3 = await call(csvPath, { method: 'GET', token: tok })
assert.equal(rowOf(exp3.text, p4.code)[7], submittedAt1, 'submitted_at preserved on CSV re-import')

// import errors apply nothing: bad value + unknown code + pinned change
const badCsv = editCsv(editCsv(exp3.text, p5.code, 1, 'X'), p6.code, 1, 'L')
const bad = await call(`/api/rooms/${roomId}/projects/${projectId}/preferences/import`,
  { token: tok, body: { csv: badCsv, dryRun: false } })
assert.deepEqual([bad.data.ok, bad.data.applied], [false, false])
assert.ok(bad.data.errors.some((e) => e.code === p5.code))
state = (await call(`/api/projects/${projectId}`, { method: 'GET', token: tok })).data
assert.ok(!state.prefs.some((p) => p.personId === p6.id), 'error import applied nothing (p6 untouched)')
const unknownCsv = exp3.text + `P-999,طالب مجهول,1,0,0,,${','.repeat(31)}\r\n`
const unknown = await call(`/api/rooms/${roomId}/projects/${projectId}/preferences/import`,
  { token: tok, body: { csv: unknownCsv, dryRun: false } })
assert.ok(unknown.data.errors.some((e) => e.code === 'P-999'))
const pinnedCsv = editCsv(exp3.text, p3.code, 4, 'M')
const pinnedImport = await call(`/api/rooms/${roomId}/projects/${projectId}/preferences/import`,
  { token: tok, body: { csv: pinnedCsv, dryRun: false } })
assert.deepEqual([pinnedImport.data.ok, pinnedImport.data.applied], [false, false])
assert.ok(pinnedImport.data.errors.some((e) => e.code === p3.code && e.message.includes('pinned')))

// --- integrity: coverage gap, fulfilment, suggestion apply, publish gate ---
state = (await call(`/api/projects/${projectId}`, { method: 'GET', token: tok })).data
const gapped = state.assignments.filter((a) => !(a.day === 20 && a.shift === 'L'))
assert.ok(gapped.length < state.assignments.length, 'day 20 had Long assignments to remove')
assert.equal((await call(`/api/projects/${projectId}/assignments`,
  { method: 'PUT', token: tok, body: { assignments: gapped } })).status, 200)
const integrity = await call(`/api/rooms/${roomId}/projects/${projectId}/integrity`,
  { method: 'GET', token: tok })
assert.equal(integrity.status, 200, JSON.stringify(integrity.data).slice(0, 300))
assert.equal(integrity.data.basis, 'assignments')
assert.equal(integrity.data.status, 'blocking')
assert.ok(integrity.data.issues.some((i) => i.type === 'coverage_under' && i.day === 20 && i.shiftId === 'L'),
  'coverage gap detected')
assert.ok(integrity.data.issues.some((i) => i.type === 'quota_deficit'), 'quota deficit detected')
assert.equal(typeof integrity.data.fulfilment.overallPct, 'number')
assert.equal(integrity.data.fulfilment.perPerson.length, 12)
assert.ok(integrity.data.fulfilment.perShift.some((s) => s.shiftId === 'L' && typeof s.pct === 'number'))
assert.ok(integrity.data.suggestions.length >= 1, 'suggestions offered')
assert.ok(integrity.data.suggestions.every((s) => s.personId !== p3.id), 'no suggestion moves pinned')
const publishBlocked = await call(`/api/projects/${projectId}/status`,
  { token: tok, body: { status: 'published' } })
assert.equal(publishBlocked.status, 409)
assert.equal(publishBlocked.data.error, 'integrity_blocking')
assert.ok(publishBlocked.data.issues.length >= 1)
const blockingBefore = integrity.data.counts.blocking
const applySug = await call(`/api/rooms/${roomId}/projects/${projectId}/integrity/apply`,
  { token: tok, body: { suggestion: integrity.data.suggestions[0] } })
assert.equal(applySug.status, 200, JSON.stringify(applySug.data).slice(0, 400))
assert.ok(applySug.data.integrity.counts.blocking < blockingBefore ||
  applySug.data.integrity.issues.filter((i) => i.type === 'coverage_under' && i.day === 20).length <
  integrity.data.issues.filter((i) => i.type === 'coverage_under' && i.day === 20).length,
  'suggestion reduced blocking issues')
const stale = await call(`/api/rooms/${roomId}/projects/${projectId}/integrity/apply`,
  { token: tok, body: { suggestion: integrity.data.suggestions[0] } })
assert.equal(stale.status, 409, 're-applying same suggestion is stale')
const publishForce = await call(`/api/projects/${projectId}/status`,
  { token: tok, body: { status: 'published', force: true } })
assert.equal(publishForce.status, 200, JSON.stringify(publishForce.data).slice(0, 300))
state = (await call(`/api/projects/${projectId}`, { method: 'GET', token: tok })).data
assert.equal(state.project.status, 'published')

// unchanged CSV rows are not re-validated against today's custom quotas:
// lower p2's Long quota below their submitted 6, re-import the export as-is.
await call(`/api/rooms/${roomId}/people/${p2.id}/custom`,
  { method: 'PUT', token: tok, body: { quotas: { L: 2 }, exemptions: ['R-05'], reason: 'تخفيض' } })
const exp4 = await call(csvPath, { method: 'GET', token: tok })
const unchanged = await call(`/api/rooms/${roomId}/projects/${projectId}/preferences/import`,
  { token: tok, body: { csv: exp4.text, dryRun: true } })
assert.deepEqual([unchanged.data.ok, unchanged.data.diff.length], [true, 0],
  JSON.stringify(unchanged.data.errors))

// invite revoke + regenerate
assert.equal((await call(`/api/rooms/${roomId}/people/${p1.id}/invite`,
  { method: 'DELETE', token: tok })).status, 200)
assert.equal((await call(`/api/invite/${invite.data.token}`, { method: 'GET' })).status, 404)
const invite2 = await call(`/api/rooms/${roomId}/people/${p1.id}/invite`, { token: tok, body: {} })
assert.notEqual(invite2.data.token, invite.data.token)
assert.equal((await call(`/api/invite/${invite2.data.token}`, { method: 'GET' })).status, 200)

console.log('round4-backend: custom quota 14 validation+builder, exemptions, pin preserved/manual 409, ' +
  'invite submit/revoke, CSV export/dryRun/apply/re-export + error atomicity, ' +
  'integrity coverage/fulfilment/suggestion/publish gate — all passed')
