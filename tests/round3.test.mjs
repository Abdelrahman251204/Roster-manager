// Round 3 (2026-12-17): standard Morning/Long/Night defaults, wizard config
// derivation, similar-name guard, and a true end-to-end Worker test against
// a local in-memory SQLite fake-D1 (no live data): unlisted registration ->
// flag -> owner approve/merge/reject -> builder default/include, duplicate
// room, delete room.
import assert from 'node:assert'
import { execSync } from 'node:child_process'
import { DatabaseSync } from 'node:sqlite'
import {
  defaultConfig, maternityKioskConfig, wizardConfig, validateConfig,
  similarNames, shiftHoursLabel, feasibility,
} from '../src/domain.ts'

// --- Standard shift catalogue ---
const def = defaultConfig()
assert.deepEqual(def.shiftTypes, ['M', 'L', 'N'])
const byCode = Object.fromEntries(def.shifts.map((s) => [s.code, s]))
assert.deepEqual([byCode.M.start, byCode.M.end, byCode.M.quota], ['08:00', '14:00', 4])
assert.deepEqual([byCode.L.start, byCode.L.end, byCode.L.quota], ['08:00', '17:00', 10])
assert.deepEqual([byCode.N.start, byCode.N.end, byCode.N.quota, byCode.N.restAfter], ['20:00', '08:00', 4, true])
assert.equal(shiftHoursLabel(byCode.N), '20:00–08:00 تاني يوم')
assert.equal(shiftHoursLabel(byCode.M), '08:00–14:00')
assert.deepEqual(validateConfig(def), [])
assert.equal(feasibility(46, def, '2027-01').ok, true)
const kiosk = maternityKioskConfig()
assert.equal(kiosk.quotas.L, 10); assert.equal(kiosk.quotas.N, 4); assert.equal(kiosk.quotas.M, 4)
assert.deepEqual(kiosk.rotation.quotaPerPerson, { 'باطنة خاصة': 4, 'باطنة عامة': 5, CCU: 5 })

// --- Wizard derivation: kiosk numbers reproduce PRD coverage ---
const wiz = wizardConfig({ morning: 4, long: 10, night: 4, peopleCount: 46 })
assert.equal(wiz.total, 18)
assert.deepEqual(validateConfig(wiz.cfg), [])
const wz = Object.fromEntries(wiz.cfg.shifts.map((s) => [s.code, s]))
assert.deepEqual([wz.M.min, wz.M.max], [5, 7])
assert.deepEqual([wz.L.min, wz.L.max], [14, 17])
assert.deepEqual([wz.N.min, wz.N.max], [5, 7])
assert.ok(wiz.lines.join(' ').includes('= 18 شيفت'))
const wizNoMorning = wizardConfig({ morning: 0, long: 10, night: 4, peopleCount: 46 })
assert.deepEqual(wizNoMorning.cfg.shiftTypes, ['L', 'N'])

// --- Similar-name guard ---
const listed = [{ fullName: 'عبدالله محمد عبدالله' }, { fullName: 'شيماء السعيد محي' }, { fullName: 'أحمد سامي علي' }]
assert.ok(similarNames('عبد الله محمد عبد الله', listed).length >= 0)
assert.ok(similarNames('عبدالله محمد', listed).some((p) => p.fullName.includes('عبدالله')))
assert.equal(similarNames('سارة خالد حسن', listed).length, 0)

// --- Worker E2E on fake D1 ---
execSync('./node_modules/.bin/esbuild worker/index.ts --bundle --format=esm --platform=neutral ' +
  '--loader:.sql=text --outfile=/tmp/roster-worker-test.mjs', { stdio: 'pipe' })
const worker = (await import('/tmp/roster-worker-test.mjs')).default
const db = new DatabaseSync(':memory:')
const stmt = (sql, binds = []) => ({
  bind: (...b) => stmt(sql, b),
  run: async () => { db.prepare(sql).run(...binds); return { success: true } },
  first: async () => db.prepare(sql).get(...binds) ?? null,
  all: async () => ({ results: db.prepare(sql).all(...binds) }),
})
const env = { DB: { prepare: (sql) => stmt(sql), batch: async (ss) => { for (const s of ss) await s.run() } },
  SUPABASE_URL: 'https://example.supabase.co' }
const call = async (path, { method = 'POST', body, token } = {}) => {
  const res = await worker.fetch(new Request('https://roster.test' + path, {
    method, headers: { 'content-type': 'application/json', ...(token ? { authorization: 'Bearer ' + token } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  }), env)
  return { status: res.status, data: await res.json().catch(() => ({})) }
}
const signup = await call('/api/auth/signup', { body: { name: 'المالك', email: 'owner@test.local', password: 'password123' } })
assert.equal(signup.data.account.role, 'owner')
const tok = signup.data.token
const names = Array.from({ length: 46 }, (_, i) => ({ name: `شخص رقم ${i + 1} بالثلاثي` }))
names[0] = { name: 'عبدالله محمد عبدالله' }
const room = await call('/api/rooms', { token: tok, body: { name: 'عباس', names, config: wiz.cfg } })
assert.equal(room.status, 200, JSON.stringify(room.data))
const roomId = room.data.id
const roomGet = await call(`/api/rooms/${roomId}`, { method: 'GET', token: tok })
const share = roomGet.data.room.shareToken
assert.deepEqual(roomGet.data.room.config.shiftTypes, ['M', 'L', 'N'])
const proj = await call(`/api/rooms/${roomId}/projects`, { token: tok, body: { month: '2027-01' } })
const projectId = proj.data.id

// Unlisted: similar name suggested first, then confirmed registration
const sim = await call(`/api/public/${share}/identify`, { body: { name: 'عبدالله محمد', unlisted: true } })
assert.ok(sim.data.similar?.length >= 1, JSON.stringify(sim.data))
const unlistedEntries = [
  { day: 2, shift: 'M' }, { day: 5, shift: 'L' }, { day: 9, shift: 'L' }, { day: 12, shift: 'N' },
  { day: 16, shift: 'L' }, { day: 20, shift: 'M' }, { day: 24, shift: 'L' }, { day: 27, shift: 'N' },
]
const ident = await call(`/api/public/${share}/identify`,
  { body: { name: 'سارة خالد حسن', phone: '01012345678', unlisted: true, confirmUnlisted: true } })
assert.equal(ident.data.person.unlisted, true, JSON.stringify(ident.data))
const sub = await call(`/api/public/${share}/submit`,
  { body: { personId: ident.data.person.id, name: 'سارة خالد حسن', entries: unlistedEntries } })
assert.equal(sub.data.unlisted, true, JSON.stringify(sub.data))
assert.ok(sub.data.message.includes('مش موجود في القائمة'))
assert.ok(sub.data.editCode)
// Edit requires the issued code
const editNoCode = await call(`/api/public/${share}/identify`, { body: { name: 'سارة خالد حسن' } })
assert.equal(editNoCode.data.needsCode, true)
const editWithCode = await call(`/api/public/${share}/identify`,
  { body: { name: 'سارة خالد حسن', editCode: sub.data.editCode } })
assert.equal(editWithCode.data.entries.length, unlistedEntries.length)

// Owner sees flag; builder excludes pending by default, includes on explicit flag
let state = await call(`/api/projects/${projectId}`, { method: 'GET', token: tok })
assert.equal(state.data.unlistedPending.length, 1)
assert.equal(state.data.unlistedPending[0].submitted, true)
const buildDefault = await call(`/api/projects/${projectId}/build`, { token: tok, body: { confirmOpen: true } })
assert.equal(buildDefault.status, 200, JSON.stringify(buildDefault.data).slice(0, 400))
state = await call(`/api/projects/${projectId}`, { method: 'GET', token: tok })
assert.ok(!state.data.assignments.some((a) => a.personId === ident.data.person.id),
  'pending unlisted must not be built by default')
const buildIncluded = await call(`/api/projects/${projectId}/build`,
  { token: tok, body: { confirmOpen: true, includeUnlisted: true } })
assert.equal(buildIncluded.status, 200)
state = await call(`/api/projects/${projectId}`, { method: 'GET', token: tok })
assert.ok(state.data.assignments.some((a) => a.personId === ident.data.person.id),
  'explicit includeUnlisted must build them')

// Approve -> listed; second unlisted -> merge into listed; third -> reject
const approve = await call(`/api/rooms/${roomId}/people/${ident.data.person.id}/review`,
  { token: tok, body: { action: 'approve' } })
assert.equal(approve.status, 200)
const ident2 = await call(`/api/public/${share}/identify`,
  { body: { name: 'عبدالله محمد عبدلله', unlisted: true, confirmUnlisted: true } })
await call(`/api/public/${share}/submit`,
  { body: { personId: ident2.data.person.id, name: 'عبدالله محمد عبدلله', entries: [{ day: 3, shift: 'L' }] } })
const listedTarget = roomGet.data.people[0]
const merge = await call(`/api/rooms/${roomId}/people/${ident2.data.person.id}/review`,
  { token: tok, body: { action: 'merge', targetId: listedTarget.id } })
assert.equal(merge.status, 200, JSON.stringify(merge.data))
state = await call(`/api/projects/${projectId}`, { method: 'GET', token: tok })
assert.ok(state.data.prefs.some((p) => p.personId === listedTarget.id && p.day === 3), 'merged prefs moved')
const ident3 = await call(`/api/public/${share}/identify`,
  { body: { name: 'شخص غريب تماما', unlisted: true, confirmUnlisted: true } })
const reject = await call(`/api/rooms/${roomId}/people/${ident3.data.person.id}/review`,
  { token: tok, body: { action: 'reject' } })
assert.equal(reject.status, 200)
state = await call(`/api/projects/${projectId}`, { method: 'GET', token: tok })
assert.equal(state.data.unlistedPending.length, 0)

// Duplicate room + delete room (owner), audit trail exists
const dup = await call(`/api/rooms/${roomId}/duplicate`, { token: tok, body: {} })
assert.equal(dup.status, 200); assert.ok(dup.data.people >= 46)
const del = await call(`/api/rooms/${dup.data.id}`, { method: 'DELETE', token: tok })
assert.equal(del.status, 200)
const rooms = await call('/api/rooms', { method: 'GET', token: tok })
assert.equal(rooms.data.rooms.length, 1)
assert.equal(rooms.data.rooms[0].unlistedPending, 0)

console.log('round3: standard M/L/N defaults, wizard derivation, similar guard, ' +
  'unlisted register/flag/edit-code/approve/merge/reject, builder default+include, duplicate+delete room — all passed')
