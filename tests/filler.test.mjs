// «سدّ عجز» (filler) people: preferences are not a goal, assigned last to
// fill coverage deficits; everyone else's behaviour unchanged. Builder unit
// checks + Worker E2E (toggle/roles/exclusivity/audit/CSV/integrity).
import assert from 'node:assert'
import { execSync } from 'node:child_process'
import { DatabaseSync } from 'node:sqlite'
import { buildRoster } from '../src/builder.ts'
import { normalizeConfig, fulfilment } from '../src/domain.ts'

const cfg = normalizeConfig({ shifts: [
  { code: 'L', name: 'لونج', start: '08:00', end: '17:00', quota: 2, min: 1, max: 2, color: '#2563eb', restAfter: false },
  { code: 'N', name: 'نايت', start: '20:00', end: '08:00', quota: 1, min: 1, max: 2, color: '#7c3aed', restAfter: true },
], maxShiftsPer7Days: 7, maxConsecutiveDaysOff: 31, maxUnavailableDays: 3 })
const people = [
  { id: 'a', code: 'P-001', fullName: 'أ', custom: { quotas: { N: 0 }, exemptions: [] } },
  { id: 'b', code: 'P-002', fullName: 'ب', custom: { quotas: { N: 0 }, exemptions: [] } },
  { id: 'f', code: 'P-003', fullName: 'ج', filler: true },
]
const prefs = [
  { personId: 'a', day: 1, shift: 'L' }, { personId: 'a', day: 2, shift: 'L' },
  { personId: 'b', day: 3, shift: 'L' }, { personId: 'b', day: 4, shift: 'L' },
  // Filler asked for days 1-2 (already covered) and can't attend day 5.
  { personId: 'f', day: 1, shift: 'L' }, { personId: 'f', day: 2, shift: 'L' },
  { personId: 'f', day: 5, unavailable: true },
]
const input = { people, prefs, submittedIds: new Set(['a', 'b', 'f']),
  submittedAt: new Map([['a', '2026-12-01'], ['b', '2026-12-02'], ['f', '2026-12-03']]),
  cfg, month: '2027-01', force: true }
const result = buildRoster(input)
const cellsOf = (id) => result.assignments.filter((x) => x.personId === id)
  .map((x) => `${x.day}|${x.shift}`).sort()
// Non-filler people keep their preferences exactly (unchanged behaviour).
assert.deepEqual(cellsOf('a'), ['1|L', '2|L'])
assert.deepEqual(cellsOf('b'), ['3|L', '4|L'])
// Filler: exact quota (2L + 1N), placed on deficit days (not 1-4, already
// at coverage min), never on can't-attend day 5, night closes next day.
const fCells = result.assignments.filter((x) => x.personId === 'f')
assert.equal(fCells.filter((x) => x.shift === 'L').length, 2, 'filler L quota exact')
assert.equal(fCells.filter((x) => x.shift === 'N').length, 1, 'filler N quota exact')
// L days 1-4 already at coverage min, so filler Longs land on deficit days
// only; the Night deficit is every day (nobody else takes nights).
assert.ok(fCells.filter((x) => x.shift === 'L').every((x) => x.day > 4),
  `filler Longs fill deficits only, got ${JSON.stringify(fCells)}`)
assert.ok(fCells.every((x) => x.day !== 5), 'cant-attend day never assigned')
const fDays = new Set(fCells.map((x) => x.day))
const night = fCells.find((x) => x.shift === 'N')
assert.ok(!fDays.has(night.day + 1), 'rest-after-night respected for filler')
assert.equal(result.changedCells, 0, 'filler cells are not counted as changed preferences')
assert.ok(!result.violations.some((v) => ['R-22', 'R-28', 'R-31'].includes(v.code)),
  `no quota/cant-attend/hard violations: ${JSON.stringify(result.violations)}`)
// Fulfilment: filler neutral (no %), normals 100%.
const ful = fulfilment(people, prefs, result.assignments, input.submittedIds, cfg.bands, cfg.quotas)
assert.equal(ful.find((x) => x.personId === 'f').pct, null, 'filler fulfilment neutral')
assert.equal(ful.find((x) => x.personId === 'a').pct, 100)
// No-filler baseline: same fixture with flag off is deterministic and the
// normals still get exactly their prefs (flag defaults off = old behaviour).
const base = buildRoster({ ...input, people: people.map((p) => ({ ...p, filler: false })) })
assert.deepEqual(base.assignments.filter((x) => x.personId === 'a').map((x) => `${x.day}|${x.shift}`).sort(), ['1|L', '2|L'])
assert.equal(JSON.stringify(buildRoster(input).assignments), JSON.stringify(result.assignments), 'deterministic')

// --- Worker E2E ---
execSync('./node_modules/.bin/esbuild worker/index.ts --bundle --format=esm --platform=neutral ' +
  '--loader:.sql=text --outfile=/tmp/roster-worker-filler-test.mjs', { stdio: 'pipe' })
const worker = (await import('/tmp/roster-worker-filler-test.mjs')).default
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
  return { status: res.status, data, text }
}
const owner = await call('/api/auth/signup', { body: { name: 'المالك', email: 'o@test.local', password: 'password123' } })
const tok = owner.data.token
const names = Array.from({ length: 6 }, (_, i) => ({ name: `طالب سد عجز ${i + 1}` }))
const room = await call('/api/rooms', { token: tok, body: { name: 'غرفة سد العجز', names, config: { shifts: [
  { code: 'M', name: 'مورنينج', start: '08:00', end: '14:00', quota: 1, min: 0, max: 6, color: '#d97706', restAfter: false },
  { code: 'L', name: 'لونج', start: '08:00', end: '17:00', quota: 3, min: 1, max: 6, color: '#2563eb', restAfter: false },
  { code: 'N', name: 'نايت', start: '20:00', end: '08:00', quota: 1, min: 0, max: 6, color: '#7c3aed', restAfter: true },
], maxShiftsPer7Days: 5, maxConsecutiveDaysOff: 31, maxUnavailableDays: 3 } } })
assert.equal(room.status, 200, JSON.stringify(room.data))
const roomId = room.data.id
let roomGet = await call(`/api/rooms/${roomId}`, { method: 'GET', token: tok })
const [p1, p2, p3] = roomGet.data.people
assert.ok(roomGet.data.people.every((p) => p.filler === false), 'filler defaults off for everyone')
const proj = await call(`/api/rooms/${roomId}/projects`, { token: tok, body: { month: '2027-01' } })
const projectId = proj.data.id

// Roles: stranger 404, viewer 403, admin allowed.
const stranger = await call('/api/auth/signup', { body: { name: 'غريب', email: 's@test.local', password: 'password123' } })
assert.equal((await call(`/api/rooms/${roomId}/people/${p1.id}/filler`,
  { token: stranger.data.token, body: { filler: true } })).status, 404)
const viewer = await call('/api/auth/signup', { body: { name: 'مشاهد', email: 'v@test.local', password: 'password123' } })
await call(`/api/rooms/${roomId}/admins`, { token: tok, body: { email: 'v@test.local', role: 'viewer' } })
assert.equal((await call(`/api/rooms/${roomId}/people/${p1.id}/filler`,
  { token: viewer.data.token, body: { filler: true } })).status, 403, 'viewer cannot toggle filler')
const admin = await call('/api/auth/signup', { body: { name: 'أدمن', email: 'a@test.local', password: 'password123' } })
await call(`/api/rooms/${roomId}/admins`, { token: tok, body: { email: 'a@test.local', role: 'admin' } })
const on = await call(`/api/rooms/${roomId}/people/${p1.id}/filler`,
  { token: admin.data.token, body: { filler: true } })
assert.equal(on.status, 200, JSON.stringify(on.data))
assert.equal(on.data.filler, true, 'room admin can toggle filler')

// Exclusivity both directions with clear 409s.
assert.equal((await call(`/api/rooms/${roomId}/people/${p1.id}/pin`,
  { token: tok, body: { pinned: true } })).status, 409, 'pin blocked while filler')
assert.equal((await call(`/api/rooms/${roomId}/people/${p1.id}`,
  { method: 'PATCH', token: tok, body: { protected: true } })).status, 409, 'protect blocked while filler')
await call(`/api/rooms/${roomId}/people/${p2.id}/pin`, { token: tok, body: { pinned: true } })
assert.equal((await call(`/api/rooms/${roomId}/people/${p2.id}/filler`,
  { token: tok, body: { filler: true } })).status, 409, 'filler blocked while pinned')
await call(`/api/rooms/${roomId}/people/${p3.id}`, { method: 'PATCH', token: tok, body: { protected: true } })
assert.equal((await call(`/api/rooms/${roomId}/people/${p3.id}/filler`,
  { token: tok, body: { filler: true } })).status, 409, 'filler blocked while protected')
assert.equal((await call(`/api/rooms/${roomId}/people/${p1.id}/filler`,
  { token: tok, body: { filler: 'yes' } })).status, 400, 'boolean required')

// Audit recorded; flag visible in room payload.
roomGet = await call(`/api/rooms/${roomId}`, { method: 'GET', token: tok })
assert.equal(roomGet.data.people.find((p) => p.id === p1.id).filler, true)
assert.ok(roomGet.data.audit.some((a) => a.action === 'people.filler_on'), 'filler toggle audited')

// Preferences + build + integrity: filler neutral, overall excludes filler.
for (const p of roomGet.data.people) {
  const entries = [{ day: 2, shift: 'M' }, { day: 4, shift: 'L' }, { day: 7, shift: 'L' },
    { day: 10, shift: 'L' }, { day: 14, shift: 'N' }]
  const r = await call(`/api/projects/${projectId}/preferences`,
    { method: 'PUT', token: tok, body: { personId: p.id, entries } })
  assert.equal(r.status, 200, JSON.stringify(r.data))
}
const build = await call(`/api/projects/${projectId}/build`, { token: tok, body: { confirmOpen: true, force: true } })
assert.equal(build.status, 200, JSON.stringify(build.data))
const integrity = await call(`/api/rooms/${roomId}/projects/${projectId}/integrity`, { method: 'GET', token: tok })
const fRow = integrity.data.fulfilment.perPerson.find((x) => x.personId === p1.id)
assert.deepEqual([fRow.filler, fRow.pct], [true, null], 'integrity shows filler neutrally')
assert.ok(!integrity.data.issues.some((i) => i.personId === p1.id && i.type === 'quota_deficit'),
  'no quota issue for filler after build')

// CSV: filler column exported; flipped value rejected; old CSV (no column) imports.
const exp = await call(`/api/rooms/${roomId}/projects/${projectId}/preferences.csv`, { method: 'GET', token: tok })
assert.ok(exp.text.includes('student_code,student_name,listed,excluded,pinned,filler,custom_quotas,submitted_at,day_01'))
const rowOf = (csv, code) => csv.split('\r\n').find((l) => l.startsWith(code + ',')).split(',')
assert.equal(rowOf(exp.text, p1.code)[5], '1', 'filler column = 1')
assert.equal(rowOf(exp.text, p2.code)[5], '0', 'filler column = 0')
const flipped = exp.text.split('\r\n').map((line) => {
  if (!line.startsWith(p1.code + ',')) return line
  const cells = line.split(','); cells[5] = '0'; return cells.join(',')
}).join('\r\n')
const flipImport = await call(`/api/rooms/${roomId}/projects/${projectId}/preferences/import`,
  { token: tok, body: { csv: flipped, dryRun: true } })
assert.equal(flipImport.data.ok, false, 'flipping filler in CSV rejected')
const oldCsv = exp.text.split('\r\n').map((line) => {
  if (line.startsWith('#') || !line.trim()) return line
  const cells = line.split(','); cells.splice(5, 1); return cells.join(',')
}).join('\r\n')
const oldImport = await call(`/api/rooms/${roomId}/projects/${projectId}/preferences/import`,
  { token: tok, body: { csv: oldCsv, dryRun: true } })
assert.equal(oldImport.data.ok, true, `old CSV without filler column still imports: ${JSON.stringify(oldImport.data.errors)}`)

// Toggle off restores normal behaviour.
const off = await call(`/api/rooms/${roomId}/people/${p1.id}/filler`, { token: tok, body: { filler: false } })
assert.equal(off.data.filler, false)
console.log('filler: all checks passed (deficit fill, quota exact, cant-attend, rest-after, ' +
  'neutral fulfilment, roles, exclusivity, audit, CSV round-trip + old CSV)')
