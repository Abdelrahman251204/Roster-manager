// Group pre-seeds: owner-only list, wizard seed -> room (name + people),
// apply-seed to empty room only, auth gates. Fake names only — real group
// lists live in D1 + gitignored seeds/groups.local.json, never in the repo.
import assert from 'node:assert'
import { execSync } from 'node:child_process'
import { DatabaseSync } from 'node:sqlite'
import { wizardConfig, matchNameQuery } from '../src/domain.ts'

execSync('./node_modules/.bin/esbuild worker/index.ts --bundle --format=esm --platform=neutral ' +
  '--loader:.sql=text --outfile=/tmp/roster-worker-seeds-test.mjs', { stdio: 'pipe' })
const worker = (await import('/tmp/roster-worker-seeds-test.mjs')).default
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
  return { status: res.status, data: await res.json().catch(() => ({})) }
}

// unauthenticated: seeds list is gated
assert.equal((await call('/api/seeds', { method: 'GET' })).status, 401)

const signup = await call('/api/auth/signup', { body: { name: 'المالك', email: 'owner@test.local', password: 'password123' } })
const tok = signup.data.token
assert.equal(signup.data.account.role, 'owner')

// seed loading (what scripts/seed-groups.py does against live D1)
await call('/api/health', { method: 'GET' }) // triggers migrate -> group_seeds exists
const fakeNames = Array.from({ length: 46 }, (_, i) => `شخص تجريبي رقم ${i + 1}`)
db.prepare('INSERT INTO group_seeds (id,name,names_json,created_at,updated_at) VALUES (?,?,?,?,?)')
  .run('GTEST', 'GTEST', JSON.stringify(fakeNames), '2026-12-17', '2026-12-17')

const list = await call('/api/seeds', { method: 'GET', token: tok })
assert.equal(list.status, 200)
assert.deepEqual(list.data.seeds, [{ id: 'GTEST', name: 'GTEST', people: 46 }])
assert.ok(!JSON.stringify(list.data).includes('تجريبي'), 'list endpoint must not leak names')

// non-owner account cannot see seeds or create from seed
const other = await call('/api/auth/signup', { body: { name: 'حد تاني', email: 'other@test.local', password: 'password123' } })
assert.equal((await call('/api/seeds', { method: 'GET', token: other.data.token })).status, 403)
const wiz = wizardConfig({ morning: 4, long: 10, night: 4, peopleCount: 46 })
assert.equal((await call('/api/rooms', { token: other.data.token, body: { seedId: 'GTEST', config: wiz.cfg } })).status, 403)

// wizard seed -> room: name auto-filled from group, people loaded, count integrity
const room = await call('/api/rooms', { token: tok, body: { seedId: 'GTEST', config: wiz.cfg } })
assert.equal(room.status, 200, JSON.stringify(room.data))
assert.equal(room.data.people, 46)
const roomGet = await call(`/api/rooms/${room.data.id}`, { method: 'GET', token: tok })
assert.equal(roomGet.data.room.name, 'GTEST')
assert.equal(roomGet.data.people.length, 46)
assert.equal(roomGet.data.people[0].fullName, fakeNames[0])
assert.ok(roomGet.data.people.every((p) => p.reviewStatus === 'listed'))

// unknown seed rejected
assert.equal((await call('/api/rooms', { token: tok, body: { seedId: 'NOPE', config: wiz.cfg } })).status, 404)

// apply-seed: empty room ok, non-empty refused, non-owner refused
const empty = await call('/api/rooms', { token: tok, body: { name: 'غرفة فاضية', config: wiz.cfg } })
const applied = await call(`/api/rooms/${empty.data.id}/apply-seed`, { token: tok, body: { seedId: 'GTEST' } })
assert.equal(applied.status, 200); assert.equal(applied.data.added, 46)
assert.equal((await call(`/api/rooms/${empty.data.id}/apply-seed`, { token: tok, body: { seedId: 'GTEST' } })).status, 409)
assert.equal((await call(`/api/rooms/${room.data.id}/apply-seed`, { token: other.data.token, body: { seedId: 'GTEST' } })).status, 404)


// --- autocomplete from seed (Arabic normalisation) ---
assert.deepEqual(matchNameQuery(['فاطمه ياسر كمال', 'منى حماده صابر'], 'فاطمة'), ['فاطمه ياسر كمال'])
assert.deepEqual(matchNameQuery(['ندى على انور'], 'ندي'), ['ندى على انور'])
const ac = await call('/api/seeds/GTEST/names?q=' + encodeURIComponent('تجريبي رقم 4'), { method: 'GET', token: tok })
assert.equal(ac.status, 200); assert.ok(ac.data.names.length >= 1)
assert.equal((await call('/api/seeds/GTEST/names?q=x', { method: 'GET' })).status, 401)
assert.equal((await call('/api/seeds/GTEST/names?q=x', { method: 'GET', token: other.data.token })).status, 403)

// --- seed count drives room; exclude in wizard decrements ---
const room2 = await call('/api/rooms', { token: tok, body: {
  seedId: 'GTEST', config: wiz.cfg,
  excludeNames: [fakeNames[0], fakeNames[1]], excludeReason: 'نقل' } })
assert.equal(room2.status, 200, JSON.stringify(room2.data))
assert.equal(room2.data.total, 46)
assert.equal(room2.data.excluded, 2)
assert.equal(room2.data.people, 44) // 46 from seed - 2 excluded
const roomsList = await call('/api/rooms', { method: 'GET', token: tok })
assert.equal(roomsList.data.rooms.find((r) => r.id === room2.data.id).people, 44)
const room2Get = await call(`/api/rooms/${room2.data.id}`, { method: 'GET', token: tok })
const excludedPeople = room2Get.data.people.filter((p) => p.excluded)
assert.equal(excludedPeople.length, 2)
assert.equal(excludedPeople[0].excludeReason, 'نقل')

// --- exclude / restore in People tab decrements + re-increments ---
const target = room2Get.data.people.find((p) => !p.excluded)
const ex = await call(`/api/rooms/${room2.data.id}/people/${target.id}`,
  { method: 'PATCH', token: tok, body: { excluded: true, excludeReason: 'ساب المكان' } })
assert.equal(ex.data.activePeople, 43)
const restored = await call(`/api/rooms/${room2.data.id}/people/${target.id}`,
  { method: 'PATCH', token: tok, body: { excluded: false } })
assert.equal(restored.data.activePeople, 44)

// --- excluded student cannot register via share link ---
const proj2 = await call(`/api/rooms/${room2.data.id}/projects`, { token: tok, body: { month: '2027-01' } })
assert.equal(proj2.status, 200)
const share2 = room2Get.data.room.shareToken
const blocked = await call(`/api/public/${share2}/identify`, { body: { name: fakeNames[0] } })
assert.equal(blocked.status, 403)
assert.equal(blocked.data.error, 'excluded')
const acPub = await call(`/api/public/${share2}/autocomplete`, { body: { q: fakeNames[0].slice(0, 12) } })
assert.ok(!acPub.data.matches.some((m) => m.name === fakeNames[0]), 'excluded not in public autocomplete')

console.log('seeds.test.mjs OK')
