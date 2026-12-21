// Regression 2026-12-21 live bug: 41-person room, Jan 2027, v0 (no build
// yet), quotas M=1/L=13 — «ابني من الرغبات» and فحص سلامة الروستر both
// died with «حصلت مشكلة» (Worker CPU kill: builder >2 s local CPU).
// Fixture mirrors that room's shape (41 active, 2 protected, clustered
// preferences) with synthetic names/prefs only.
import assert from 'node:assert'
import { execSync } from 'node:child_process'
import { DatabaseSync } from 'node:sqlite'

execSync('./node_modules/.bin/esbuild worker/index.ts --bundle --format=esm --platform=neutral ' +
  '--loader:.sql=text --outfile=/tmp/roster-worker-buildcpu-test.mjs', { stdio: 'pipe' })
const worker = (await import('/tmp/roster-worker-buildcpu-test.mjs')).default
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

const owner = await call('/api/auth/signup',
  { body: { name: 'المالك', email: 'o@test.local', password: 'password123' } })
const tok = owner.data.token
const names = Array.from({ length: 41 }, (_, i) => ({ name: `طالب بناء ${i + 1}` }))
const room = await call('/api/rooms', { token: tok, body: { name: 'غرفة البناء', names, config: { shifts: [
  { code: 'M', name: 'مورنينج', start: '08:00', end: '14:00', quota: 1, min: 1, max: 2, color: '#d97706', restAfter: false },
  { code: 'L', name: 'لونج', start: '08:00', end: '17:00', quota: 13, min: 17, max: 21, color: '#2563eb', restAfter: false },
], maxShiftsPer7Days: 5, maxConsecutiveDaysOff: 5, maxUnavailableDays: 3 } } })
assert.equal(room.status, 200, JSON.stringify(room.data))
const roomId = room.data.id
const roomGet = await call(`/api/rooms/${roomId}`, { method: 'GET', token: tok })
const people = roomGet.data.people
assert.equal(people.length, 41)
const proj = await call(`/api/rooms/${roomId}/projects`, { token: tok, body: { month: '2027-01' } })
const projectId = proj.data.id

// Seed submissions+preferences directly (intake itself is covered elsewhere):
// clustered prefs like the live room — everyone wants similar L days.
let seed = 42
const rnd = () => (seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648
const now = new Date().toISOString()
people.forEach((p, i) => {
  if (i < 2) db.prepare('UPDATE people SET protected=1 WHERE id=?').run(p.id)
  db.prepare(`INSERT INTO submissions (id,room_id,project_id,person_id,edit_code_hash,submitted_at,updated_at)
    VALUES (?,?,?,?,?,?,?)`).run('sub-' + i, roomId, projectId, p.id, 'x', now, now)
  const days = Array.from({ length: 31 }, (_, d) => d + 1).sort(() => rnd() - 0.5)
  const ins = db.prepare(`INSERT INTO preferences (project_id,person_id,day,shift,unavailable,updated_at)
    VALUES (?,?,?,?,?,?)`)
  ins.run(projectId, p.id, days[0], 'M', 0, now)
  for (const d of days.slice(1, 14)) ins.run(projectId, p.id, d, 'L', 0, now)
  for (const d of days.slice(14, 16)) ins.run(projectId, p.id, d, null, 1, now)
})

// v0 integrity (preferences basis, zero assignments) must answer, fast.
let t = Date.now()
const integrity = await call(`/api/rooms/${roomId}/projects/${projectId}/integrity`,
  { method: 'GET', token: tok })
const integrityMs = Date.now() - t
assert.equal(integrity.status, 200, JSON.stringify(integrity.data).slice(0, 300))
assert.equal(integrity.data.basis, 'preferences')
assert.ok(integrityMs < 1000, `v0 integrity too slow: ${integrityMs}ms`)

// Build must complete well inside a Worker CPU budget (was >2 s local).
t = Date.now()
const build = await call(`/api/projects/${projectId}/build`,
  { token: tok, body: { confirmOpen: true, force: true } })
const buildMs = Date.now() - t
assert.equal(build.status, 200, JSON.stringify(build.data).slice(0, 300))
assert.equal(build.data.version, 1)
assert.ok(buildMs < 1500, `41-person build too slow: ${buildMs}ms`)
const assigned = db.prepare('SELECT COUNT(*) n FROM assignments WHERE project_id=?').get(projectId).n
assert.equal(assigned, 41 * 14, 'exact quotas for everyone')

// Integrity after build (assignments basis) also answers.
const integrity2 = await call(`/api/rooms/${roomId}/projects/${projectId}/integrity`,
  { method: 'GET', token: tok })
assert.equal(integrity2.status, 200)
assert.equal(integrity2.data.basis, 'assignments')

console.log(`build-cpu: v0 integrity ${integrityMs}ms, 41-person build ${buildMs}ms, ` +
  `changedCells=${build.data.changedCells}, violations=${build.data.violations.length} — passed`)
