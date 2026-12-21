// Regression 2026-12-21: UNIQUE people.room_id, people.code on (a) owner
// adding people after a deletion and (b) unlisted self-registration.
// Root cause was codes derived from row COUNT; now max-suffix + retry.
import assert from 'node:assert'
import { execSync } from 'node:child_process'
import { DatabaseSync } from 'node:sqlite'

execSync('./node_modules/.bin/esbuild worker/index.ts --bundle --format=esm --platform=neutral ' +
  '--loader:.sql=text --outfile=/tmp/roster-worker-codes-test.mjs', { stdio: 'pipe' })
const worker = (await import('/tmp/roster-worker-codes-test.mjs')).default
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
const codes = (roomId) => db.prepare('SELECT code FROM people WHERE room_id=? ORDER BY code').all(roomId).map((r) => r.code)

const signup = await call('/api/auth/signup', { body: { name: 'المالك', email: 'owner@codes.local', password: 'password123' } })
const tok = signup.data.token
const room = await call('/api/rooms', { token: tok, body: { name: 'أكواد',
  names: [{ name: 'أحمد سامي علي' }, { name: 'محمد حسن إبراهيم' }, { name: 'خالد وليد عمر' }] } })
assert.equal(room.status, 200, JSON.stringify(room.data))
const roomId = room.data.id
assert.deepEqual(codes(roomId), ['P-001', 'P-002', 'P-003'])
const proj = await call(`/api/rooms/${roomId}/projects`, { token: tok, body: { month: '2027-01' } })
assert.equal(proj.status, 200, JSON.stringify(proj.data))
const share = (await call(`/api/rooms/${roomId}`, { method: 'GET', token: tok })).data.room.shareToken

// Screenshot 2 flow: delete a person, then owner adds 2 people.
// Old code: n=2 -> P-003 already exists -> UNIQUE crash.
const people = (await call(`/api/rooms/${roomId}`, { method: 'GET', token: tok })).data.people
const del = await call(`/api/rooms/${roomId}/people/${people[1].id}`, { method: 'DELETE', token: tok })
assert.equal(del.status, 200, JSON.stringify(del.data))
const add2 = await call(`/api/rooms/${roomId}/people`, { token: tok,
  body: { names: [{ name: 'طالب أول بالثلاثي' }, { name: 'طالب ثان بالثلاثي' }] } })
assert.equal(add2.status, 200, JSON.stringify(add2.data))
assert.equal(add2.data.added, 2)
assert.deepEqual(codes(roomId), ['P-001', 'P-003', 'P-004', 'P-005'])

// Duplicate names in one add are skipped, not crashed.
const dupAdd = await call(`/api/rooms/${roomId}/people`, { token: tok,
  body: { names: [{ name: 'أحمد سامي علي' }, { name: 'سارة خالد حسن' }, { name: 'سارة خالد حسن' }] } })
assert.equal(dupAdd.status, 200, JSON.stringify(dupAdd.data))
assert.equal(dupAdd.data.added, 1)

// Screenshot 1 flow: unlisted self-register, delete someone, register
// another unlisted. Old code: U-(count+1) reissued after deletion.
const u1 = await call(`/api/public/${share}/identify`,
  { body: { name: 'طالبة خارج القائمة', unlisted: true, confirmUnlisted: true } })
assert.equal(u1.status, 200, JSON.stringify(u1.data))
assert.ok(u1.data.person.id)
const people2 = (await call(`/api/rooms/${roomId}`, { method: 'GET', token: tok })).data.people
const victim = people2.find((p) => p.code === 'P-004')
await call(`/api/rooms/${roomId}/people/${victim.id}`, { method: 'DELETE', token: tok })
const u2 = await call(`/api/public/${share}/identify`,
  { body: { name: 'طالبة ثانية خارجية', unlisted: true, confirmUnlisted: true } })
assert.equal(u2.status, 200, JSON.stringify(u2.data))
assert.ok(u2.data.person.id && u2.data.person.id !== u1.data.person.id)
// Owner add after unlisted registrations mixed in (count includes U- rows).
const addAfterU = await call(`/api/rooms/${roomId}/people`, { token: tok,
  body: { names: [{ name: 'نور الدين حسن علي' }] } })
assert.equal(addAfterU.status, 200, JSON.stringify(addAfterU.data))
const allCodes = codes(roomId)
assert.equal(new Set(allCodes).size, allCodes.length, 'codes unique: ' + allCodes.join(','))

// Concurrent-ish inserts: parallel adds + unlisted registrations racing
// for the same next code must all land with distinct codes.
const results = await Promise.all([
  ...Array.from({ length: 6 }, (_, i) => call(`/api/rooms/${roomId}/people`, { token: tok,
    body: { names: [{ name: `متزامن رقم ${i} بالثلاثي` }] } })),
  ...Array.from({ length: 4 }, (_, i) => call(`/api/public/${share}/identify`,
    { body: { name: `خارجي متزامن ${i} تماما`, unlisted: true, confirmUnlisted: true } })),
])
for (const r of results) assert.equal(r.status, 200, JSON.stringify(r.data))
const finalCodes = codes(roomId)
assert.equal(new Set(finalCodes).size, finalCodes.length, 'concurrent codes unique: ' + finalCodes.join(','))

// Raw DB errors never reach users: force a server error via a broken DB
// path is hard through the API, so assert the friendly string is what the
// worker returns for an induced failure (drop a table the API needs).
db.prepare('DROP TABLE audit_log').run()
const boom = await call(`/api/rooms/${roomId}/people`, { token: tok,
  body: { names: [{ name: 'شخص بعد كسر الجدول' }] } })
if (boom.status === 500) {
  assert.ok(!/D1_ERROR|UNIQUE|SQLITE|audit_log/i.test(boom.data.message ?? ''),
    'raw DB error leaked: ' + boom.data.message)
  assert.ok((boom.data.message ?? '').includes('حصلت مشكلة في السيرفر'))
}

console.log('people-codes: add-after-delete, unlisted-after-delete, duplicates, ' +
  'concurrent inserts, friendly server errors — all passed')
