// Roster Manager Worker: JSON API + embedded app HTML.
// Architecture: this Worker is the ONLY backend. It re-validates every
// intake/build/import rule server-side (shared code in src/), enforces room
// isolation and roles, and is the only client of the database.
// Live DB: Cloudflare D1 `roster-manager` (binding DB). The Supabase project
// roster-manager (rxjpczmndjusadbwkhid) has the same schema + RLS applied
// (supabase/migrations/001_init.sql) but the Worker cannot obtain a
// publishable key yet: the Supabase MCP grant lacks the secrets:read scope
// (verified 2026-12-16, get_publishable_keys -> 403). No key is in the repo
// or frontend. Switching to Supabase later = PostgREST adapter + secret
// binding; API and UI stay the same.
// The HTML placeholder below is replaced at deploy with the gzipped build.
import { validatePreferences, validateAssignments, blocking, mirrorDiff } from '../src/rules.ts'
import type { Shift, DayEntry } from '../src/rules.ts'
import {
  defaultConfig, daysInMonthOf, monthLabelOf, normalizeName, priorityRanks,
  feasibility, fulfilment, normalizeConfig, validateConfig, shiftName, restAfterShifts, similarNames, isPendingUnlisted, matchNameQuery,
} from '../src/domain.ts'
import type { RoomConfig, Person, PrefCell, AssignCell } from '../src/domain.ts'
import { buildRoster, assignDepartments } from '../src/builder.ts'
import { exportXlsx, importXlsx } from '../src/xlsx.ts'
import { allMessages, messagesCsv } from '../src/messages.ts'
import { pdfHtml } from '../src/pdf.ts'
import schemaSql from './schema.sql'

interface Env { DB: any; SUPABASE_URL?: string }
const json = (o: unknown, s = 200) =>
  new Response(JSON.stringify(o), { status: s, headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' } })
const err = (code: string, message: string, s = 400, extra: object = {}) =>
  json({ error: code, message, ...extra }, s)
const now = () => new Date().toISOString()
const uid = () => crypto.randomUUID()
const rand = (n: number) => {
  const a = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'
  const b = new Uint8Array(n); crypto.getRandomValues(b)
  return [...b].map((x) => a[x % a.length]).join('')
}
// Abuse protection for public share-link endpoints: generous per-IP+room
// buckets so a whole WhatsApp group rushing in is fine, scripted abuse is
// not. In-memory per isolate (best-effort) — D1 stays the source of truth.
const rateBuckets = new Map<string, { n: number; reset: number }>()
function rateLimited(key: string, limit: number, windowMs = 60000): boolean {
  const nowMs = Date.now()
  const b = rateBuckets.get(key)
  if (!b || nowMs > b.reset) { rateBuckets.set(key, { n: 1, reset: nowMs + windowMs }); return false }
  if (rateBuckets.size > 5000) rateBuckets.clear()
  return ++b.n > limit
}
async function sha256(s: string) {
  const h = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s))
  return [...new Uint8Array(h)].map((x) => x.toString(16).padStart(2, '0')).join('')
}
async function hashPassword(password: string, salt: string) {
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(password), 'PBKDF2', false, ['deriveBits'])
  const bits = await crypto.subtle.deriveBits(
    { name: 'PBKDF2', salt: new TextEncoder().encode(salt), iterations: 100000, hash: 'SHA-256' }, key, 256)
  return [...new Uint8Array(bits)].map((x) => x.toString(16).padStart(2, '0')).join('')
}

let migrated = false
async function migrate(env: Env) {
  if (migrated) return
  const stmts = schemaSql.split(/;\s*\n/).map((s) => s.trim()).filter((s) => s && !s.startsWith('--') || s.includes('CREATE'))
  for (const s of stmts) {
    const clean = s.split('\n').filter((l) => !l.trim().startsWith('--')).join('\n').trim()
    if (clean) await env.DB.prepare(clean).run()
  }
  // Additive column for DBs created before edit_code existed (live-safe).
  await env.DB.prepare('ALTER TABLE submissions ADD COLUMN edit_code TEXT').run().catch(() => {})
  // Additive unlisted-registration columns (2026-12-17, live-safe).
  for (const col of ['listed INTEGER NOT NULL DEFAULT 1',
    "review_status TEXT NOT NULL DEFAULT 'listed'", "source TEXT NOT NULL DEFAULT 'owner'",
    'merged_into TEXT'])
    await env.DB.prepare(`ALTER TABLE people ADD COLUMN ${col}`).run().catch(() => {})
  await env.DB.prepare('ALTER TABLE people ADD COLUMN exclude_reason TEXT').run().catch(() => {})
  migrated = true
}
const all = async (env: Env, sql: string, ...binds: unknown[]) =>
  (await env.DB.prepare(sql).bind(...binds).all()).results as any[]
const one = async (env: Env, sql: string, ...binds: unknown[]) =>
  (await env.DB.prepare(sql).bind(...binds).first()) as any
const run = async (env: Env, sql: string, ...binds: unknown[]) =>
  env.DB.prepare(sql).bind(...binds).run()

async function audit(env: Env, roomId: string | null, projectId: string | null, actor: string, action: string, target = '', after: unknown = null) {
  await run(env, 'INSERT INTO audit_log (id,room_id,project_id,actor,action,target,after_json,created_at) VALUES (?,?,?,?,?,?,?,?)',
    uid(), roomId, projectId, actor, action, target, after == null ? null : JSON.stringify(after), now())
}

async function accountOf(env: Env, req: Request) {
  const token = (req.headers.get('authorization') ?? '').replace(/^Bearer\s+/i, '')
  if (!token) return null
  return one(env, 'SELECT a.* FROM sessions s JOIN accounts a ON a.id=s.account_id WHERE s.token=?', token)
}
/** role in room: 'owner' | 'admin' | 'viewer' | null */
async function roomRole(env: Env, account: any, roomId: string): Promise<string | null> {
  if (!account) return null
  if (account.role === 'owner') return 'owner'
  if (await one(env, 'SELECT 1 x FROM room_admins WHERE room_id=? AND account_id=?', roomId, account.id)) return 'admin'
  if (await one(env, 'SELECT 1 x FROM room_viewers WHERE room_id=? AND account_id=?', roomId, account.id)) return 'viewer'
  return null
}
const parseCfg = (s: string): RoomConfig => normalizeConfig(JSON.parse(s))
const personOut = (p: any): Person => ({
  id: p.id, code: p.code, fullName: p.full_name, phone: p.phone,
  protected: !!p.protected, mirrorOf: p.mirror_of, mirrorTolerance: p.mirror_tolerance, excluded: !!p.excluded,
  listed: p.listed == null ? true : !!p.listed, excludeReason: p.exclude_reason ?? null,
  reviewStatus: p.review_status ?? 'listed', source: p.source ?? 'owner',
})

async function projectState(env: Env, projectId: string) {
  const project = await one(env, 'SELECT * FROM projects WHERE id=?', projectId)
  if (!project) return null
  const room = await one(env, 'SELECT * FROM rooms WHERE id=?', project.room_id)
  const people = (await all(env, 'SELECT * FROM people WHERE room_id=? ORDER BY code', project.room_id)).map(personOut)
  const submissions = await all(env, 'SELECT * FROM submissions WHERE project_id=?', projectId)
  const prefs = (await all(env, 'SELECT * FROM preferences WHERE project_id=?', projectId))
    .map((p: any): PrefCell => ({ personId: p.person_id, day: p.day, shift: p.shift, unavailable: !!p.unavailable }))
  const assignments = (await all(env, 'SELECT * FROM assignments WHERE project_id=?', projectId))
    .map((a: any): AssignCell => ({ personId: a.person_id, day: a.day, shift: a.shift, department: a.department, source: a.source }))
  const exceptions = await all(env, 'SELECT * FROM exceptions WHERE project_id=? ORDER BY created_at DESC', projectId)
  const exports_ = await all(env, 'SELECT * FROM export_jobs WHERE project_id=? ORDER BY created_at DESC LIMIT 50', projectId)
  return { project, room, people, submissions, prefs, assignments, exceptions, exports: exports_ }
}
function workbookData(state: any) {
  return {
    roomName: state.room.name, month: state.project.month, version: state.project.roster_version,
    people: state.people, prefs: state.prefs, assignments: state.assignments,
    submittedIds: new Set<string>(state.submissions.map((s: any) => s.person_id)),
    cfg: parseCfg(state.project.config_snapshot_json),
  }
}
function buildCfgOf(state: any) {
  const cfg = parseCfg(state.project.config_snapshot_json)
  return {
    cfg,
    rulesCfg: {
      shiftTypes: cfg.shiftTypes, quotas: cfg.quotas, maxShiftsPer7Days: cfg.maxShiftsPer7Days,
      maxConsecutiveDaysOff: cfg.maxConsecutiveDaysOff, maxUnavailableDays: cfg.maxUnavailableDays,
      daysInMonth: daysInMonthOf(state.project.month), monthLabel: monthLabelOf(state.project.month),
      daily: Object.fromEntries(cfg.shiftTypes.map((s) => [s, cfg.daily[s] ?? { min: 0, max: 999 }])),
      disabledRules: cfg.disabledRules,
      shiftNames: Object.fromEntries(cfg.shifts.map((s) => [s.code, s.name])),
      restAfterShifts: restAfterShifts(cfg),
    },
  }
}
async function saveAssignments(env: Env, state: any, assignments: AssignCell[], version: number) {
  const stmts = [env.DB.prepare('DELETE FROM assignments WHERE project_id=?').bind(state.project.id),
    ...assignments.map((a) => env.DB.prepare(
      'INSERT INTO assignments (project_id,person_id,day,shift,department,source,version) VALUES (?,?,?,?,?,?,?)')
      .bind(state.project.id, a.personId, a.day, a.shift, a.department ?? null, a.source ?? 'build', version)),
    env.DB.prepare('UPDATE projects SET roster_version=? WHERE id=?').bind(version, state.project.id)]
  if (env.DB.batch) await env.DB.batch(stmts)
  else for (const s of stmts) await s.run()
}

async function handleApi(req: Request, env: Env, url: URL): Promise<Response> {
  const path = url.pathname
  const method = req.method
  const declared = Number(req.headers.get('content-length') ?? 0)
  if (declared > 8 * 1024 * 1024) return err('too_large', 'الطلب كبير زيادة عن اللزوم.', 413)
  const body = method === 'GET' ? {} : await req.json().catch(() => ({})) as any
  if (Array.isArray(body?.entries) && body.entries.length > 62)
    return err('too_many', 'عدد الأيام المبعوتة أكبر من أيام الشهر.', 413)
  if (Array.isArray(body?.names) && body.names.length > 1000)
    return err('too_many', 'أقصى عدد أسماء في المرة الواحدة 1000.', 413)
  const seg = path.split('/').filter(Boolean) // ['api', ...]

  if (path === '/api/health') {
    let db = 'not-provisioned'
    try { await migrate(env); await one(env, 'SELECT 1 x'); db = 'd1' } catch { db = 'error' }
    return json({ ok: true, app: 'roster-manager', db, supabase: env.SUPABASE_URL ? 'schema-applied' : 'not-provisioned', time: now() })
  }
  await migrate(env)

  // ---- auth -------------------------------------------------------------
  if (path === '/api/auth/signup' && method === 'POST') {
    const { name, email, password } = body
    if (!name || !email || !password || String(password).length < 8)
      return err('invalid', 'الاسم والإيميل وكلمة سر 8 حروف على الأقل مطلوبين.')
    if (await one(env, 'SELECT id FROM accounts WHERE email=?', String(email).toLowerCase()))
      return err('exists', 'الإيميل ده مسجّل قبل كده. سجّل دخول.', 409)
    const count = (await one(env, 'SELECT COUNT(*) n FROM accounts')).n as number
    const role = count === 0 ? 'owner' : 'admin' // first signup = owner; later accounts see nothing until assigned
    const salt = rand(16)
    const id = uid()
    await run(env, 'INSERT INTO accounts (id,name,email,password_hash,salt,role,created_at) VALUES (?,?,?,?,?,?,?)',
      id, name, String(email).toLowerCase(), await hashPassword(password, salt), salt, role, now())
    const token = rand(40)
    await run(env, 'INSERT INTO sessions (token,account_id,created_at) VALUES (?,?,?)', token, id, now())
    return json({ token, account: { id, name, email: String(email).toLowerCase(), role } })
  }
  if (path === '/api/auth/login' && method === 'POST') {
    const acc = await one(env, 'SELECT * FROM accounts WHERE email=?', String(body.email ?? '').toLowerCase())
    if (!acc || (await hashPassword(String(body.password ?? ''), acc.salt)) !== acc.password_hash)
      return err('bad_login', 'الإيميل أو كلمة السر غلط.', 401)
    const token = rand(40)
    await run(env, 'INSERT INTO sessions (token,account_id,created_at) VALUES (?,?,?)', token, acc.id, now())
    return json({ token, account: { id: acc.id, name: acc.name, email: acc.email, role: acc.role } })
  }

  // ---- public share-link intake -----------------------------------------
  if (seg[1] === 'public' && seg[2]) return handlePublic(req, env, seg, body)

  const account = await accountOf(env, req)
  if (!account) return err('unauthorized', 'سجّل دخول الأول.', 401)
  if (path === '/api/auth/me') return json({ account: { id: account.id, name: account.name, email: account.email, role: account.role } })
  if (path === '/api/auth/logout' && method === 'POST') {
    await run(env, 'DELETE FROM sessions WHERE token=?', (req.headers.get('authorization') ?? '').replace(/^Bearer\s+/i, ''))
    return json({ ok: true })
  }

  // ---- group pre-seeds (owner only; names live in D1, never in repo/bundle) --
  if (path === '/api/seeds' && method === 'GET') {
    if (account.role !== 'owner') return err('forbidden', 'قوائم الجروبات الجاهزة للمالك بس.', 403)
    const rows = await all(env, 'SELECT id, name, names_json FROM group_seeds ORDER BY id')
    return json({ seeds: rows.map((r: any) => {
      let n = 0; try { n = (JSON.parse(r.names_json) as unknown[]).length } catch {}
      return { id: r.id, name: r.name, people: n }
    }) })
  }

  if (seg[1] === 'seeds' && seg[2] && seg[3] === 'names' && method === 'GET') {
    if (account.role !== 'owner') return err('forbidden', 'قوائم الجروبات الجاهزة للمالك بس.', 403)
    const seed = await one(env, 'SELECT * FROM group_seeds WHERE id=?', seg[2])
    if (!seed) return err('seed_not_found', 'قائمة الجروب دي مش موجودة.', 404)
    const allNames = parseNames(JSON.parse(seed.names_json)).map((x) => x.name)
    const q = new URL(req.url).searchParams.get('q') ?? ''
    return json({ names: q ? matchNameQuery(allNames, q) : allNames, total: allNames.length })
  }

  // ---- rooms ------------------------------------------------------------
  if (path === '/api/rooms' && method === 'GET') {
    const rooms = account.role === 'owner'
      ? await all(env, 'SELECT * FROM rooms ORDER BY created_at')
      : await all(env, `SELECT r.* FROM rooms r WHERE r.id IN
          (SELECT room_id FROM room_admins WHERE account_id=?) OR r.id IN
          (SELECT room_id FROM room_viewers WHERE account_id=?) ORDER BY r.created_at`, account.id, account.id)
    const out = []
    for (const r of rooms) {
      const people = (await one(env, "SELECT COUNT(*) n FROM people WHERE room_id=? AND excluded=0 AND review_status IN ('listed','approved')", r.id)).n
      const unlistedPending = (await one(env, "SELECT COUNT(*) n FROM people WHERE room_id=? AND review_status='pending'", r.id)).n
      const project = await one(env, 'SELECT * FROM projects WHERE room_id=? ORDER BY month DESC LIMIT 1', r.id)
      let submitted = 0, outOfRange = 0
      if (project) {
        submitted = (await one(env, 'SELECT COUNT(*) n FROM submissions WHERE project_id=?', project.id)).n
        const cfg = parseCfg(project.config_snapshot_json)
        const counts = await all(env,
          'SELECT day, shift, COUNT(*) n FROM assignments WHERE project_id=? GROUP BY day, shift', project.id)
        const cmap = new Map(counts.map((c: any) => [`${c.day}|${c.shift}`, c.n]))
        const dim = daysInMonthOf(project.month)
        for (let d = 1; d <= dim; d++) for (const s of cfg.shiftTypes) {
          const range = cfg.daily[s]; if (!range) continue
          const n = cmap.get(`${d}|${s}`) ?? 0
          if (n < range.min || n > range.max) outOfRange++
        }
      }
      out.push({
        id: r.id, name: r.name, status: r.status, shareToken: r.share_token, shareState: r.share_state,
        config: parseCfg(r.config_json), people, role: await roomRole(env, account, r.id),
        project: project ? { id: project.id, month: project.month, status: project.status, version: project.roster_version } : null,
        submitted, outOfRange, unlistedPending, createdAt: r.created_at,
      })
    }
    return json({ rooms: out })
  }
  if (path === '/api/rooms' && method === 'POST') {
    if (account.role !== 'owner') {
      const anyAdmin = await one(env, 'SELECT 1 x FROM room_admins WHERE account_id=?', account.id)
      if (!anyAdmin) return err('forbidden', 'إنشاء الغرف للمالك أو أدمن غرفة موجودة.', 403)
    }
    let cfg: RoomConfig = normalizeConfig(body.config ?? defaultConfig())
    if (body.copyFromRoomId) {
      const src = await one(env, 'SELECT * FROM rooms WHERE id=?', body.copyFromRoomId)
      if (!src || !(await roomRole(env, account, src.id))) return err('not_found', 'الغرفة المصدر مش موجودة.', 404)
      cfg = body.config ? normalizeConfig(body.config) : parseCfg(src.config_json)
    }
    const cfgErrs = validateConfig(cfg)
    if (cfgErrs.length) return err('bad_config', cfgErrs.join('\n'), 422, { errors: cfgErrs })
    let seed: any = null, seedNames: Array<{ name: string }> = []
    if (body.seedId) {
      if (account.role !== 'owner') return err('forbidden', 'قوائم الجروبات الجاهزة للمالك بس.', 403)
      seed = await one(env, 'SELECT * FROM group_seeds WHERE id=?', String(body.seedId))
      if (!seed) return err('seed_not_found', 'قائمة الجروب دي مش موجودة.', 404)
      seedNames = parseNames(JSON.parse(seed.names_json))
      if (!seedNames.length) return err('seed_empty', 'قائمة الجروب دي فاضية.', 422)
    }
    const roomName = String(body.name ?? '').trim() || seed?.name || ''
    if (!roomName) return err('bad_name', 'اكتب اسم الغرفة.')
    const names = [...seedNames, ...parseNames(body.names)]
    if (!seed && body.names != null && names.length === 0)
      return err('bad_names', 'ملف الأسماء ما طلّعش ولا اسم. راجع الشكل: مصفوفة أسماء أو كائنات فيها name.')
    const id = uid()
    await run(env, 'INSERT INTO rooms (id,name,owner_id,share_token,share_state,config_json,status,created_at) VALUES (?,?,?,?,?,?,?,?)',
      id, roomName, account.id, rand(10).toLowerCase(), 'open', JSON.stringify(cfg), 'open', now())
    const added = await insertPeople(env, id, names)
    let excludedCount = 0
    const excludeNames = parseNames(body.excludeNames).map((x) => normalizeName(x.name))
    if (excludeNames.length) {
      const rows = await all(env, 'SELECT id, full_name FROM people WHERE room_id=?', id)
      for (const r of rows) if (excludeNames.includes(normalizeName(r.full_name))) {
        await run(env, 'UPDATE people SET excluded=1, exclude_reason=? WHERE id=?',
          String(body.excludeReason ?? 'مستبعد من البداية (نقل/ساب المكان)'), r.id)
        excludedCount++
      }
    }
    await audit(env, id, null, account.email, 'room.create', roomName,
      { people: added - excludedCount, total: added, excluded: excludedCount, seedId: seed?.id ?? null })
    return json({ id, people: added - excludedCount, total: added, excluded: excludedCount, seedId: seed?.id ?? null })
  }

  const roomId = seg[1] === 'rooms' ? seg[2] : null
  if (roomId) {
    const room = await one(env, 'SELECT * FROM rooms WHERE id=?', roomId)
    const role = room ? await roomRole(env, account, roomId) : null
    if (!room || !role) return err('not_found', 'الغرفة مش موجودة أو مالكش صلاحية عليها.', 404)
    const write = role === 'owner' || role === 'admin'

    if (seg.length === 3 && method === 'GET') {
      const people = (await all(env, 'SELECT * FROM people WHERE room_id=? ORDER BY code', roomId)).map(personOut)
      const projects = await all(env, 'SELECT * FROM projects WHERE room_id=? ORDER BY month DESC', roomId)
      const admins = await all(env, `SELECT a.id,a.name,a.email,'admin' role FROM room_admins ra JOIN accounts a ON a.id=ra.account_id WHERE ra.room_id=?
        UNION SELECT a.id,a.name,a.email,'viewer' FROM room_viewers rv JOIN accounts a ON a.id=rv.account_id WHERE rv.room_id=?`, roomId, roomId)
      const addMe = write ? await all(env, 'SELECT * FROM add_me_requests WHERE room_id=? ORDER BY created_at DESC', roomId) : []
      const approvals = await all(env, 'SELECT * FROM approvals WHERE room_id=? ORDER BY created_at DESC LIMIT 50', roomId)
      const auditLog = write ? await all(env, 'SELECT * FROM audit_log WHERE room_id=? ORDER BY created_at DESC LIMIT 100', roomId) : []
      return json({
        room: { id: room.id, name: room.name, status: room.status, shareToken: room.share_token, shareState: room.share_state, config: parseCfg(room.config_json) },
        role, people, admins, addMe, approvals, audit: auditLog,
        projects: projects.map((p: any) => ({ id: p.id, name: p.name, month: p.month, status: p.status, version: p.roster_version, intakeClosesAt: p.intake_closes_at, config: parseCfg(p.config_snapshot_json), firstDayLock: p.first_day_lock_json ? JSON.parse(p.first_day_lock_json) : null })),
      })
    }
    if (seg.length === 3 && method === 'PATCH') {
      if (!write) return err('forbidden', 'مالكش صلاحية تعديل.', 403)
      if (body.config) {
        const cfgErrs = validateConfig(body.config)
        if (cfgErrs.length) return err('bad_config', cfgErrs.join('\n'), 422, { errors: cfgErrs })
      }
      if (body.config && role === 'admin') { // rule change needs owner approval (PRD §4)
        const id = uid()
        await run(env, 'INSERT INTO approvals (id,room_id,kind,payload_json,requested_by,status,created_at) VALUES (?,?,?,?,?,?,?)',
          id, roomId, 'rule_change', JSON.stringify(normalizeConfig(body.config)), account.email, 'pending', now())
        await audit(env, roomId, null, account.email, 'approval.request.rule_change')
        return json({ approvalRequested: id, message: 'تغيير القواعد محتاج موافقة المالك. الطلب اتبعت.' })
      }
      if (body.config) await run(env, 'UPDATE rooms SET config_json=? WHERE id=?', JSON.stringify(normalizeConfig(body.config)), roomId)
      if (body.name) await run(env, 'UPDATE rooms SET name=? WHERE id=?', body.name, roomId)
      if (body.shareState) await run(env, 'UPDATE rooms SET share_state=? WHERE id=?', body.shareState, roomId)
      if (body.status) {
        if (body.status === 'archived' && role !== 'owner') return err('forbidden', 'الأرشفة للمالك.', 403)
        await run(env, 'UPDATE rooms SET status=? WHERE id=?', body.status, roomId)
        if (body.status === 'archived') await run(env, "UPDATE rooms SET share_state='closed' WHERE id=?", roomId)
      }
      await audit(env, roomId, null, account.email, 'room.update', '', body)
      return json({ ok: true })
    }
    if (seg.length === 3 && method === 'DELETE') {
      if (role !== 'owner') return err('forbidden', 'حذف الغرفة للمالك بس.', 403)
      for (const t of ['assignments', 'preferences', 'submissions', 'exceptions', 'export_jobs', 'approvals'])
        await run(env, `DELETE FROM ${t} WHERE project_id IN (SELECT id FROM projects WHERE room_id=?)`, roomId).catch(() => {})
      await run(env, 'DELETE FROM projects WHERE room_id=?', roomId)
      await run(env, 'DELETE FROM people WHERE room_id=?', roomId)
      await run(env, 'DELETE FROM room_admins WHERE room_id=?', roomId)
      await run(env, 'DELETE FROM room_viewers WHERE room_id=?', roomId)
      await run(env, 'DELETE FROM add_me_requests WHERE room_id=?', roomId)
      await run(env, 'DELETE FROM rooms WHERE id=?', roomId)
      await audit(env, null, null, account.email, 'room.delete', room.name)
      return json({ ok: true })
    }
    if (seg[3] === 'share' && seg[4] === 'regenerate' && method === 'POST') {
      if (!write) return err('forbidden', 'مالكش صلاحية.', 403)
      const token = rand(10).toLowerCase()
      await run(env, 'UPDATE rooms SET share_token=? WHERE id=?', token, roomId)
      await audit(env, roomId, null, account.email, 'room.share.regenerate')
      return json({ shareToken: token })
    }
    if (seg[3] === 'people' && seg[4] && seg[5] === 'review' && method === 'POST') {
      if (!write) return err('forbidden', 'مالكش صلاحية.', 403)
      const p = await one(env, 'SELECT * FROM people WHERE id=? AND room_id=?', seg[4], roomId)
      if (!p) return err('not_found', 'الشخص مش موجود.', 404)
      const action = body.action
      if (action === 'approve') {
        await run(env, "UPDATE people SET listed=1, review_status='approved', excluded=0 WHERE id=?", p.id)
        await audit(env, roomId, null, account.email, 'unlisted.approve', p.full_name)
        return json({ ok: true, message: `${p.fullName ?? p.full_name} بقى في القائمة رسميًا.` })
      }
      if (action === 'reject') {
        await run(env, "UPDATE people SET review_status='rejected', excluded=1 WHERE id=?", p.id)
        await audit(env, roomId, null, account.email, 'unlisted.reject', p.full_name)
        return json({ ok: true, message: 'اترفض واستُبعد من الروستر. تسجيله محفوظ في السجل.' })
      }
      if (action === 'merge') {
        const target = await one(env, 'SELECT * FROM people WHERE id=? AND room_id=?', body.targetId, roomId)
        if (!target || target.id === p.id) return err('bad_target', 'اختار الشخص الصح اللي هيدمج فيه.')
        // Move prefs/submissions/assignments to target; target wins conflicts,
        // earliest submitted_at (R-18 rank) is preserved.
        const srcSubs = await all(env, 'SELECT * FROM submissions WHERE person_id=?', p.id)
        for (const s of srcSubs) {
          const existing = await one(env, 'SELECT * FROM submissions WHERE project_id=? AND person_id=?', s.project_id, target.id)
          if (!existing)
            await run(env, 'UPDATE submissions SET person_id=? WHERE id=?', target.id, s.id)
          else {
            if (s.submitted_at < existing.submitted_at)
              await run(env, 'UPDATE submissions SET submitted_at=? WHERE id=?', s.submitted_at, existing.id)
            await run(env, 'DELETE FROM submissions WHERE id=?', s.id)
          }
        }
        const srcPrefs = await all(env, 'SELECT * FROM preferences WHERE person_id=?', p.id)
        for (const pr of srcPrefs) {
          const clash = await one(env, 'SELECT 1 x FROM preferences WHERE project_id=? AND person_id=? AND day=?',
            pr.project_id, target.id, pr.day)
          if (clash) await run(env, 'DELETE FROM preferences WHERE project_id=? AND person_id=? AND day=?',
            pr.project_id, p.id, pr.day)
          else await run(env, 'UPDATE preferences SET person_id=? WHERE project_id=? AND person_id=? AND day=?',
            target.id, pr.project_id, p.id, pr.day)
        }
        const srcAssign = await all(env, 'SELECT * FROM assignments WHERE person_id=?', p.id)
        for (const a of srcAssign) {
          const clash = await one(env, 'SELECT 1 x FROM assignments WHERE project_id=? AND person_id=? AND day=?',
            a.project_id, target.id, a.day)
          if (clash) await run(env, 'DELETE FROM assignments WHERE project_id=? AND person_id=? AND day=?',
            a.project_id, p.id, a.day)
          else await run(env, 'UPDATE assignments SET person_id=? WHERE project_id=? AND person_id=? AND day=?',
            target.id, a.project_id, p.id, a.day)
        }
        if (!target.phone && p.phone) await run(env, 'UPDATE people SET phone=? WHERE id=?', p.phone, target.id)
        await run(env, "UPDATE people SET review_status='merged', excluded=1, merged_into=? WHERE id=?", target.id, p.id)
        await audit(env, roomId, null, account.email, 'unlisted.merge', `${p.full_name} -> ${target.full_name}`)
        return json({ ok: true, message: `اتدمج ${p.full_name} في ${target.full_name}، ورغباته وترتيبه اتنقلوا.` })
      }
      return err('bad_action', 'إجراء مش معروف.')
    }
    if (seg[3] === 'people' && method === 'POST') {
      if (!write) return err('forbidden', 'مالكش صلاحية.', 403)
      const names = parseNames(body.names)
      if (!names.length) return err('bad_names', 'ما لقيناش أسماء صالحة في اللي اتبعت.')
      const added = await insertPeople(env, roomId, names)
      await audit(env, roomId, null, account.email, 'people.add', '', { added })
      return json({ added })
    }
    if (seg[3] === 'people' && seg[4] && method === 'PATCH') {
      if (!write) return err('forbidden', 'مالكش صلاحية.', 403)
      const p = await one(env, 'SELECT * FROM people WHERE id=? AND room_id=?', seg[4], roomId)
      if (!p) return err('not_found', 'الشخص مش موجود.', 404)
      const fields: string[] = [], binds: unknown[] = []
      const map: Record<string, string> = { fullName: 'full_name', phone: 'phone', mirrorOf: 'mirror_of', mirrorTolerance: 'mirror_tolerance' }
      for (const [k, col] of Object.entries(map)) if (k in body) { fields.push(`${col}=?`); binds.push(body[k]) }
      if ('protected' in body) { fields.push('protected=?'); binds.push(body.protected ? 1 : 0) }
      if ('excluded' in body) {
        fields.push('excluded=?'); binds.push(body.excluded ? 1 : 0)
        fields.push('exclude_reason=?'); binds.push(body.excluded ? (body.excludeReason ?? 'نقل / ساب المكان') : null)
      }
      if (fields.length) await run(env, `UPDATE people SET ${fields.join(',')} WHERE id=?`, ...binds, seg[4])
      const action = 'excluded' in body ? (body.excluded ? 'people.exclude' : 'people.restore') : 'people.update'
      await audit(env, roomId, null, account.email, action, p.full_name, body)
      let warning: string | null = null
      if (body.excluded) {
        const pub = await one(env, `SELECT p.month FROM projects p JOIN assignments a ON a.project_id=p.id
          WHERE p.room_id=? AND p.status='published' AND a.person_id=? LIMIT 1`, roomId, seg[4])
        if (pub) warning = `تنبيه: ${p.full_name} موجود في روستر منشور (${pub.month}) — الروستر المنشور بقى قديم ومحتاج إعادة بناء ونشر. تسجيله محفوظ ومش هيخش البناء الجاي.`
      }
      const active = (await one(env, "SELECT COUNT(*) n FROM people WHERE room_id=? AND excluded=0 AND review_status IN ('listed','approved')", roomId)).n
      return json({ ok: true, warning, activePeople: active })
    }
    if (seg[3] === 'people' && seg[4] && method === 'DELETE') {
      if (role !== 'owner') return err('forbidden', 'حذف شخص للمالك بس. تقدر تستبعده.', 403)
      await run(env, 'DELETE FROM preferences WHERE person_id=?', seg[4])
      await run(env, 'DELETE FROM assignments WHERE person_id=?', seg[4])
      await run(env, 'DELETE FROM submissions WHERE person_id=?', seg[4])
      await run(env, 'DELETE FROM people WHERE id=? AND room_id=?', seg[4], roomId)
      await audit(env, roomId, null, account.email, 'people.delete', seg[4])
      return json({ ok: true })
    }
    if (seg[3] === 'apply-seed' && method === 'POST') {
      if (role !== 'owner') return err('forbidden', 'قوائم الجروبات الجاهزة للمالك بس.', 403)
      const seed = await one(env, 'SELECT * FROM group_seeds WHERE id=?', String(body.seedId ?? ''))
      if (!seed) return err('seed_not_found', 'قائمة الجروب دي مش موجودة.', 404)
      const existing = (await one(env, 'SELECT COUNT(*) n FROM people WHERE room_id=?', roomId)).n as number
      if (existing > 0) return err('room_not_empty', 'الغرفة فيها ناس خلاص. القائمة الجاهزة بتتطبق على غرفة فاضية بس عشان ما نكررش حد.', 409)
      const added = await insertPeople(env, roomId, parseNames(JSON.parse(seed.names_json)))
      await audit(env, roomId, null, account.email, 'room.apply_seed', seed.id, { people: added })
      return json({ ok: true, added, seedId: seed.id })
    }
    if (seg[3] === 'duplicate' && method === 'POST') {
      if (role !== 'owner') return err('forbidden', 'نسخ الغرفة للمالك بس.', 403)
      const id = uid()
      const name = String(body.name ?? '').trim() || `${room.name} (نسخة)`
      await run(env, 'INSERT INTO rooms (id,name,owner_id,share_token,share_state,config_json,status,created_at) VALUES (?,?,?,?,?,?,?,?)',
        id, name, account.id, rand(10).toLowerCase(), 'open', room.config_json, 'open', now())
      const srcPeople = await all(env, 'SELECT * FROM people WHERE room_id=? ORDER BY code', roomId)
      for (const sp of srcPeople)
        await run(env, `INSERT INTO people (id,room_id,code,full_name,phone,protected,mirror_tolerance,excluded,listed,review_status,source,created_at)
          VALUES (?,?,?,?,?,?,?,?,?,?,?,?)`, uid(), id, sp.code, sp.full_name, sp.phone, sp.protected,
          sp.mirror_tolerance, sp.excluded, sp.listed ?? 1, sp.review_status ?? 'listed', sp.source ?? 'owner', now())
      await audit(env, id, null, account.email, 'room.duplicate', room.name, { people: srcPeople.length })
      return json({ id, people: srcPeople.length })
    }
    if (seg[3] === 'admins' && method === 'POST') {
      if (role !== 'owner') return err('forbidden', 'تعيين الأدمن للمالك بس.', 403)
      const target = await one(env, 'SELECT * FROM accounts WHERE email=?', String(body.email ?? '').toLowerCase())
      if (!target) return err('no_account', 'الإيميل ده مالوش حساب لسه. خليه يعمل حساب الأول وبعدين ضيفه.')
      const table = body.role === 'viewer' ? 'room_viewers' : 'room_admins'
      await run(env, `INSERT OR IGNORE INTO ${table} (room_id,account_id) VALUES (?,?)`, roomId, target.id)
      await audit(env, roomId, null, account.email, 'room.' + (body.role === 'viewer' ? 'viewer' : 'admin') + '.add', target.email)
      return json({ ok: true })
    }
    if (seg[3] === 'add-me' && seg[4] && method === 'POST') {
      if (!write) return err('forbidden', 'مالكش صلاحية.', 403)
      const r = await one(env, 'SELECT * FROM add_me_requests WHERE id=? AND room_id=?', seg[4], roomId)
      if (!r) return err('not_found', 'الطلب مش موجود.', 404)
      if (body.approve) {
        await insertPeople(env, roomId, [{ name: r.typed_name, phone: r.phone }])
        await run(env, "UPDATE add_me_requests SET status='approved' WHERE id=?", seg[4])
      } else await run(env, "UPDATE add_me_requests SET status='rejected' WHERE id=?", seg[4])
      await audit(env, roomId, null, account.email, 'add_me.' + (body.approve ? 'approve' : 'reject'), r.typed_name)
      return json({ ok: true })
    }
    if (seg[3] === 'projects' && method === 'POST') {
      if (!write) return err('forbidden', 'مالكش صلاحية.', 403)
      const month = String(body.month ?? '')
      if (!/^\d{4}-\d{2}$/.test(month)) return err('bad_month', 'الشهر لازم يبقى بصيغة 2027-01.')
      if (await one(env, 'SELECT id FROM projects WHERE room_id=? AND month=?', roomId, month))
        return err('exists', 'فيه مشروع للشهر ده في الغرفة دي خلاص.', 409)
      const id = uid()
      const closes = body.intakeClosesAt ?? defaultClose(month, parseCfg(room.config_json).intake.closeDaysBefore)
      await run(env, `INSERT INTO projects (id,room_id,name,month,config_snapshot_json,status,intake_opens_at,intake_closes_at,roster_version,created_at)
        VALUES (?,?,?,?,?,?,?,?,0,?)`,
        id, roomId, `${room.name}، ${monthLabelOf(month)} ${month.slice(0, 4)}`, month, room.config_json,
        'intake_open', now(), closes, now())
      await audit(env, roomId, id, account.email, 'project.create', month)
      return json({ id })
    }
  }
  return handleProject(req, env, seg, body, account)
}
function defaultClose(month: string, daysBefore = 3) {
  const [y, m] = month.split('-').map(Number)
  return new Date(Date.UTC(y, m - 1, 1) - daysBefore * 864e5).toISOString().slice(0, 10) + 'T23:59:00'
}
function parseNames(input: unknown): Array<{ name: string; phone?: string }> {
  if (typeof input === 'string') {
    const out: Array<{ name: string; phone?: string }> = []
    for (const line of input.split(/\r?\n/)) {
      const s = line.trim(); if (!s) continue
      const m = s.match(/^(.*?)\s*[,\t|\-]\s*(01\d{9})\s*$/) ?? s.match(/^(.*?)\s+(01\d{9})\s*$/)
      out.push(m ? { name: m[1].trim(), phone: m[2] } : { name: s })
    }
    return out.filter((x) => x.name)
  }
  if (!Array.isArray(input)) return []
  const out: Array<{ name: string; phone?: string }> = []
  for (const x of input as any[]) {
    if (typeof x === 'string' && x.trim()) out.push({ name: x.trim() })
    else if (x && typeof x === 'object' && (x.name || x.fullName))
      out.push({ name: String(x.name || x.fullName).trim(), phone: x.phone ? String(x.phone) : undefined })
  }
  return out.filter((x) => x.name)
}
async function insertPeople(env: Env, roomId: string, names: Array<{ name: string; phone?: string }>) {
  const existing = await all(env, 'SELECT full_name, code FROM people WHERE room_id=?', roomId)
  const seen = new Set(existing.map((p: any) => normalizeName(p.full_name)))
  let n = existing.length, added = 0
  for (const { name, phone } of names) {
    if (seen.has(normalizeName(name))) continue
    seen.add(normalizeName(name)); n++; added++
    await run(env, `INSERT INTO people (id,room_id,code,full_name,phone,listed,review_status,source,created_at)
      VALUES (?,?,?,?,?,1,'listed','owner',?)`,
      uid(), roomId, 'P-' + String(n).padStart(3, '0'), name, phone ?? null, now())
  }
  return added
}

async function handleProject(req: Request, env: Env, seg: string[], body: any, account: any): Promise<Response> {
  const method = req.method
  if (seg[1] === 'approvals' && seg[2] && seg[3] === 'decide' && method === 'POST') {
    if (account.role !== 'owner') return err('forbidden', 'الموافقات للمالك بس.', 403)
    const ap = await one(env, 'SELECT * FROM approvals WHERE id=?', seg[2])
    if (!ap || ap.status !== 'pending') return err('not_found', 'الطلب مش موجود أو اتحسم.', 404)
    if (body.approve) {
      if (ap.kind === 'rule_change')
        await run(env, 'UPDATE rooms SET config_json=? WHERE id=?', JSON.stringify(normalizeConfig(JSON.parse(ap.payload_json))), ap.room_id)
      if (ap.kind === 'publish' && ap.project_id)
        await run(env, "UPDATE projects SET status='published' WHERE id=?", ap.project_id)
    }
    await run(env, 'UPDATE approvals SET status=?, decided_by=?, decided_at=? WHERE id=?',
      body.approve ? 'approved' : 'rejected', account.email, now(), seg[2])
    await audit(env, ap.room_id, ap.project_id, account.email, 'approval.' + (body.approve ? 'approve' : 'reject'), ap.kind)
    return json({ ok: true })
  }
  if (seg[1] !== 'projects' || !seg[2]) return err('not_found', 'مش موجود.', 404)
  const state = await projectState(env, seg[2])
  if (!state) return err('not_found', 'المشروع مش موجود.', 404)
  const role = await roomRole(env, account, state.room.id)
  if (!role) return err('not_found', 'المشروع مش موجود أو مالكش صلاحية.', 404)
  const write = role === 'owner' || role === 'admin'
  const { cfg, rulesCfg } = buildCfgOf(state)
  const submittedIds = new Set<string>(state.submissions.map((s: any) => s.person_id))
  const submittedAt = new Map<string, string>(state.submissions.map((s: any) => [s.person_id, s.submitted_at]))
  const action = seg[3]

  if (!action && method === 'GET') {
    const assignedIds = new Set(state.assignments.map((a: AssignCell) => a.personId))
    const validationPeople = state.people.filter((p: Person) =>
      !isPendingUnlisted(p) || assignedIds.has(p.id))
    const violations = validateAssignments(validationPeople, state.assignments as any, state.prefs, rulesCfg,
      { firstDayLock: state.project.first_day_lock_json ? JSON.parse(state.project.first_day_lock_json) : null })
    const includedCount = state.people.filter((p: Person) => !p.excluded && !isPendingUnlisted(p)).length
    const feas = feasibility(includedCount, cfg, state.project.month)
    return json({
      project: { id: state.project.id, name: state.project.name, month: state.project.month, status: state.project.status,
        version: state.project.roster_version, intakeClosesAt: state.project.intake_closes_at,
        firstDayLock: state.project.first_day_lock_json ? JSON.parse(state.project.first_day_lock_json) : null },
      room: { id: state.room.id, name: state.room.name, shareToken: state.room.share_token },
      role, cfg, people: state.people, prefs: state.prefs, assignments: state.assignments,
      submissions: state.submissions.map((s: any) => ({ personId: s.person_id, submittedAt: s.submitted_at, updatedAt: s.updated_at, editCode: role === 'viewer' ? null : (s.edit_code ?? null) })),
      violations, feasibility: feas, exceptions: state.exceptions, exports: state.exports,
      unlistedPending: state.people.filter((p: Person) => isPendingUnlisted(p))
        .map((p: Person) => ({ id: p.id, name: p.fullName, phone: p.phone ?? null,
          submitted: submittedIds.has(p.id) })),
      fulfilment: fulfilment(state.people, state.prefs, state.assignments, submittedIds, cfg.bands),
      ranks: Object.fromEntries(priorityRanks(state.prefs, submittedAt, cfg, state.project.month)),
    })
  }
  if (!write) return err('forbidden', 'مالكش صلاحية تعديل في الغرفة دي.', 403)

  if (action === 'status' && method === 'POST') {
    if (body.status === 'published' && role === 'admin') {
      const id = uid()
      await run(env, 'INSERT INTO approvals (id,room_id,project_id,kind,payload_json,requested_by,status,created_at) VALUES (?,?,?,?,?,?,?,?)',
        id, state.room.id, state.project.id, 'publish', '{}', account.email, 'pending', now())
      return json({ approvalRequested: id, message: 'النشر محتاج موافقة المالك. الطلب اتبعت.' })
    }
    await run(env, 'UPDATE projects SET status=? WHERE id=?', body.status, state.project.id)
    if (body.intakeClosesAt) await run(env, 'UPDATE projects SET intake_closes_at=? WHERE id=?', body.intakeClosesAt, state.project.id)
    if ('firstDayLock' in body)
      await run(env, 'UPDATE projects SET first_day_lock_json=? WHERE id=?',
        body.firstDayLock ? JSON.stringify(body.firstDayLock) : null, state.project.id)
    await audit(env, state.room.id, state.project.id, account.email, 'project.status', body.status)
    return json({ ok: true })
  }
  if (action === 'build' && method === 'POST') {
    const includeUnlisted = !!body.includeUnlisted
    const buildPeople = state.people.filter((p: Person) =>
      !p.excluded && (includeUnlisted || !isPendingUnlisted(p)))
    const active = buildPeople
    const feas = feasibility(active.length, cfg, state.project.month)
    if (!feas.ok && !body.force) return err('infeasible', feas.lines.join('\n'), 422, { feasibility: feas })
    if (state.project.status === 'intake_open' && !body.confirmOpen)
      return err('intake_open', `التسجيل لسه مفتوح، وسجّل ${submittedIds.size} من ${active.length}. تبني على اللي موجود ولا تستنى؟`, 409,
        { submitted: submittedIds.size, total: active.length })
    const result = buildRoster({
      people: buildPeople, prefs: state.prefs, submittedIds, submittedAt, cfg,
      month: state.project.month,
      firstDayLock: state.project.first_day_lock_json ? JSON.parse(state.project.first_day_lock_json) : null,
    })
    if (!result.assignments.length) return err('build_failed', result.feasibility.lines.join('\n'), 422, { feasibility: result.feasibility })
    const withDept = assignDepartments(result.assignments, cfg)
    const version = state.project.roster_version + 1
    await saveAssignments(env, state, withDept, version)
    await audit(env, state.room.id, state.project.id, account.email, 'project.build', 'v' + version,
      { changedCells: result.changedCells, violations: result.violations.length, includeUnlisted })
    return json({ version, changedCells: result.changedCells, violations: result.violations, feasibility: result.feasibility })
  }
  if (action === 'assignments' && method === 'PUT') {
    if (body.baseVersion != null && body.baseVersion !== state.project.roster_version)
      return err('conflict', 'الروستر اتغيّر من حد تاني وانت شغال. حدّث الصفحة وشوف أحدث نسخة قبل ما تعدّل.', 409,
        { version: state.project.roster_version })
    const assignments: AssignCell[] = (body.assignments ?? []).map((a: any) => ({
      personId: a.personId, day: Number(a.day), shift: a.shift, department: a.department ?? null, source: 'manual',
    }))
    const violations = validateAssignments(state.people, assignments as any, state.prefs, rulesCfg,
      { firstDayLock: body.confirmFirstDay ? null : (state.project.first_day_lock_json ? JSON.parse(state.project.first_day_lock_json) : null) })
    const hard = violations.filter((v) => ['R-23', 'R-25', 'R-26', 'R-27', 'R-28', 'R-31'].includes(v.code))
    if (hard.length) return err('rule_block', hard[0].message, 422, { violations: hard })
    const version = state.project.roster_version + 1
    await saveAssignments(env, state, assignDepartments(assignments, cfg), version)
    await audit(env, state.room.id, state.project.id, account.email, 'project.manual_edit', 'v' + version, { cells: assignments.length })
    return json({ version, violations })
  }
  if (action === 'edit-code' && method === 'POST') { // lost-code help, audited
    const person = state.people.find((p: Person) => p.id === body.personId)
    const sub = state.submissions.find((s: any) => s.person_id === body.personId)
    if (!person || !sub) return err('not_found', 'الشخص ده لسه ما سجّلش في الشهر ده.', 404)
    const code = `K-${person.code.replace(/\D/g, '')}-${rand(4)}`
    await run(env, 'UPDATE submissions SET edit_code=?, edit_code_hash=? WHERE id=?', code, await sha256(code), sub.id)
    await audit(env, state.room.id, state.project.id, account.email, 'edit_code.reset', person.fullName)
    return json({ editCode: code, message: `كود تعديل جديد لـ ${person.fullName}: ${code}` })
  }
  if (action === 'exceptions' && method === 'POST') {
    if (role !== 'owner') return err('forbidden', 'الاستثناءات للمالك بس، وبسبب مكتوب.', 403)
    if (!body.reason?.trim()) return err('reason_required', 'الاستثناء محتاج سبب مكتوب.')
    await run(env, 'INSERT INTO exceptions (id,project_id,rule_code,person_id,day,reason,actor_id,created_at) VALUES (?,?,?,?,?,?,?,?)',
      uid(), state.project.id, body.ruleCode, body.personId ?? null, body.day ?? null, body.reason, account.email, now())
    await audit(env, state.room.id, state.project.id, account.email, 'exception', body.ruleCode, body)
    return json({ ok: true })
  }
  if (action === 'export.xlsx' && method === 'GET') {
    const version = state.project.roster_version + 1
    const data = { ...workbookData(state), version }
    const bytes = exportXlsx(data)
    await run(env, 'UPDATE projects SET roster_version=? WHERE id=?', version, state.project.id)
    await run(env, 'INSERT INTO export_jobs (id,project_id,kind,version,file_hash,created_at) VALUES (?,?,?,?,?,?)',
      uid(), state.project.id, 'xlsx', version, await sha256(String.fromCharCode(...bytes.slice(0, 4096))), now())
    await audit(env, state.room.id, state.project.id, account.email, 'export.xlsx', 'v' + version)
    return new Response(bytes as any, { headers: {
      'content-type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      'content-disposition': `attachment; filename="roster-${state.project.month}-v${version}.xlsx"` } })
  }
  if (action === 'import' && method === 'POST') {
    const bytes = Uint8Array.from(atob(body.xlsxBase64 ?? ''), (c) => c.charCodeAt(0))
    const result = await importXlsx(bytes, workbookData(state))
    const rosterViolations = result.assignments.length
      ? validateAssignments(state.people, result.assignments as any, state.prefs, rulesCfg) : []
    const violations = [...result.violations, ...rosterViolations]
    if (violations.length && !(body.exceptionReason?.trim() && role === 'owner'))
      return err('import_violations', `${violations.length} مخالفة في الملف. مفيش حاجة اتحفظت. عدّلهم في الملف أو في الشاشة، أو وافق على استثناء مكتوب السبب.`,
        422, { violations, diff: result.diff })
    if (!result.assignments.length) return err('import_empty', 'الملف ما طلّعش روستر.', 422, { violations })
    const version = state.project.roster_version + 1
    await saveAssignments(env, state, assignDepartments(result.assignments, cfg), version)
    if (violations.length)
      for (const v of violations)
        await run(env, 'INSERT INTO exceptions (id,project_id,rule_code,person_id,day,reason,actor_id,created_at) VALUES (?,?,?,?,?,?,?,?)',
          uid(), state.project.id, v.code, (v as any).personId ?? null, v.day ?? null, body.exceptionReason, account.email, now())
    await run(env, 'INSERT INTO export_jobs (id,project_id,kind,version,diff_json,created_at) VALUES (?,?,?,?,?,?)',
      uid(), state.project.id, 'import', version, JSON.stringify(result.diff), now())
    await audit(env, state.room.id, state.project.id, account.email, 'import', 'v' + version, result.diff)
    return json({ version, diff: result.diff, violations })
  }
  if (action === 'messages' && method === 'GET') {
    const input = { ...workbookData(state), submittedAt, deadlineLabel: body.deadlineLabel }
    return json({ messages: allMessages(input as any), csv: messagesCsv(input as any) })
  }
  if (action === 'pdf' && method === 'GET') {
    const kind = (new URL(req.url).searchParams.get('kind') ?? 'day-by-day') as any
    const html = pdfHtml(kind, { ...workbookData(state), exportDateLabel: now().slice(0, 10) })
    await run(env, 'INSERT INTO export_jobs (id,project_id,kind,version,created_at) VALUES (?,?,?,?,?)',
      uid(), state.project.id, 'pdf', state.project.roster_version, now())
    return new Response(html, { headers: { 'content-type': 'text/html; charset=utf-8' } })
  }
  if (action === 'preferences' && method === 'PUT') { // admin edits a person's preferences
    const person = state.people.find((p: Person) => p.id === body.personId)
    if (!person) return err('not_found', 'الشخص مش موجود.', 404)
    const entries: DayEntry[] = body.entries ?? []
    const violations = validatePreferences(entries, rulesCfg)
    if (blocking(violations).length) return err('rule_block', blocking(violations)[0].message, 422, { violations })
    await savePrefs(env, state, person.id, entries)
    if (!submittedIds.has(person.id))
      await run(env, 'INSERT INTO submissions (id,room_id,project_id,person_id,edit_code_hash,submitted_at,updated_at) VALUES (?,?,?,?,?,?,?)',
        uid(), state.room.id, state.project.id, person.id, await sha256(rand(12)), now(), now())
    await audit(env, state.room.id, state.project.id, account.email, 'preferences.admin_edit', person.fullName)
    return json({ ok: true, warnings: violations.filter((v) => v.severity === 'warn') })
  }
  return err('not_found', 'مش موجود.', 404)
}
async function savePrefs(env: Env, state: any, personId: string, entries: DayEntry[]) {
  const stmts = [env.DB.prepare('DELETE FROM preferences WHERE project_id=? AND person_id=?')
      .bind(state.project.id, personId),
    ...entries.map((e) => env.DB.prepare(
      'INSERT INTO preferences (project_id,person_id,day,shift,unavailable,updated_at) VALUES (?,?,?,?,?,?)')
      .bind(state.project.id, personId, e.day, e.unavailable ? null : (e.shift ?? null), e.unavailable ? 1 : 0, now()))]
  if (env.DB.batch) await env.DB.batch(stmts)
  else for (const s of stmts) await s.run()
}

async function handlePublic(req: Request, env: Env, seg: string[], body: any): Promise<Response> {
  const token = seg[2]
  const ip = req.headers.get('cf-connecting-ip') ?? 'unknown'
  const action0 = seg[3] ?? 'info'
  const limits: Record<string, number> = { autocomplete: 90, identify: 90, submit: 40, 'add-me': 12, info: 240 }
  if (rateLimited(`${ip}|${token}|${action0}`, limits[action0] ?? 90))
    return err('rate_limited', 'طلبات كتير بسرعة. استنى دقيقة وجرّب تاني — اختياراتك محفوظة.', 429)
  const room = await one(env, 'SELECT * FROM rooms WHERE share_token=?', token)
  if (!room || room.status === 'archived') return err('not_found', 'اللينك ده مش شغال. كلّم الأدمن.', 404)
  const project = await one(env, 'SELECT * FROM projects WHERE room_id=? ORDER BY month DESC LIMIT 1', room.id)
  const cfg = project ? parseCfg(project.config_snapshot_json) : parseCfg(room.config_json)
  const action = seg[3]
  const people = (await all(env, 'SELECT * FROM people WHERE room_id=? AND excluded=0 ORDER BY code', room.id)).map(personOut)
  const closed = !project || project.status !== 'intake_open' || room.share_state !== 'open' ||
    (project.intake_closes_at && now() > project.intake_closes_at)

  if (!action && req.method === 'GET') {
    return json({
      roomName: room.name, month: project?.month ?? null,
      monthLabel: project ? `${monthLabelOf(project.month)} ${project.month.slice(0, 4)}` : null,
      status: project?.status ?? 'none', closed, intakeClosesAt: project?.intake_closes_at ?? null,
      cfg: { shiftTypes: cfg.shiftTypes, shiftHours: cfg.shiftHours, quotas: cfg.quotas, shifts: cfg.shifts,
        maxShiftsPer7Days: cfg.maxShiftsPer7Days, maxConsecutiveDaysOff: cfg.maxConsecutiveDaysOff,
        maxUnavailableDays: cfg.maxUnavailableDays, daily: cfg.daily, allowEdits: cfg.intake.allowEdits },
      daysInMonth: project ? daysInMonthOf(project.month) : 31,
    })
  }
  if (action === 'autocomplete' && req.method === 'POST') {
    const q = normalizeName(String(body.q ?? ''))
    if (q.length < 3) return json({ matches: [] }) // privacy: matches only, after 3+ chars
    return json({ matches: people.filter((p: Person) =>
        p.reviewStatus !== 'pending' && p.reviewStatus !== 'rejected' && p.reviewStatus !== 'merged' &&
        normalizeName(p.fullName).includes(q))
      .slice(0, 8).map((p: Person) => ({ id: p.id, name: p.fullName })) })
  }
  if (action === 'add-me' && req.method === 'POST') {
    if (!body.name?.trim()) return err('invalid', 'اكتب اسمك بالثلاثي.')
    await run(env, 'INSERT INTO add_me_requests (id,room_id,typed_name,phone,status,created_at) VALUES (?,?,?,?,?,?)',
      uid(), room.id, body.name.trim(), body.phone ?? null, 'pending', now())
    await audit(env, room.id, project?.id ?? null, 'public', 'add_me.request', body.name)
    return json({ ok: true, message: 'طلب الإضافة وصل للأدمن. هو اللي هيضيفك وبعدين تسجّل.' })
  }
  if (!project) return err('no_project', 'لسه مفيش شهر مفتوح للتسجيل في الغرفة دي.', 409)

  const state = await projectState(env, project.id)
  const submittedAt = new Map<string, string>(state.submissions.map((s: any) => [s.person_id, s.submitted_at]))
  const identify = async () => {
    let person: Person | undefined
    if (body.personId) person = people.find((p: Person) => p.id === body.personId)
    if (!person && body.name) {
      const matches = people.filter((p: Person) => normalizeName(p.fullName) === normalizeName(body.name) &&
        p.reviewStatus !== 'merged' && p.reviewStatus !== 'rejected')
      if (matches.length > 1) return { candidates: matches.map((p: Person) => ({ id: p.id, name: p.fullName })) }
      person = matches[0]
    }
    if (!person && body.unlisted) {
      // Not on the owner's list: still register normally, flagged pending
      // for owner review (user, 2026-12-17). Similar listed names are
      // suggested first (typo guard) but never block proceeding.
      const typed = String(body.name ?? '').trim()
      if (typed.length < 3) return { error: err('invalid', 'اكتب اسمك بالثلاثي.') }
      const listedPeople = people.filter((p: Person) =>
        p.reviewStatus === 'listed' || p.reviewStatus === 'approved')
      const similar = similarNames(typed, listedPeople)
      if (similar.length && !body.confirmUnlisted)
        return { similar: similar.map((p: Person) => ({ id: p.id, name: p.fullName })) }
      const count = (await one(env, 'SELECT COUNT(*) n FROM people WHERE room_id=?', room.id)).n as number
      const id = uid()
      await run(env, `INSERT INTO people (id,room_id,code,full_name,phone,listed,review_status,source,created_at)
        VALUES (?,?,?,?,?,0,'pending','self',?)`,
        id, room.id, 'U-' + String(count + 1).padStart(3, '0'), typed, body.phone ?? null, now())
      await audit(env, room.id, project.id, typed, 'unlisted.register', typed)
      person = { id, code: 'U-' + String(count + 1).padStart(3, '0'), fullName: typed,
        phone: body.phone ?? null, listed: false, reviewStatus: 'pending', source: 'self' }
      people.push(person)
    }
    if (!person && (body.personId || body.name)) {
      const allPeople = (await all(env, 'SELECT * FROM people WHERE room_id=?', room.id)).map(personOut)
      const ex = allPeople.find((p: Person) => p.excluded &&
        (p.id === body.personId || (body.name && normalizeName(p.fullName) === normalizeName(body.name))))
      if (ex) return { error: err('excluded', 'اسمك مستبعد من الغرفة دي (غالبًا نقلت أو سبت المكان). لو ده غلط، كلّم أدمن الغرفة يرجّعك.', 403) }
    }
    if (!person) return { error: err('R-15', 'الاسم اللي كتبته مش في القائمة. اتأكد من كتابته بالثلاثي، أو دوس «اسمي مش موجود» وسجّل عادي — الأدمن هيشوفك مميّز عنده ويراجعك.', 422) }
    const sub = state.submissions.find((s: any) => s.person_id === person!.id)
    // First submission needs NO code. Editing an existing submission needs
    // the edit code issued after that first submission (user, 2026-12-17).
    if (sub) {
      const codeOk = body.editCode &&
        (await sha256(String(body.editCode).trim().toUpperCase())) === sub.edit_code_hash
      if (!codeOk) return { person, sub, needsCode: true }
    }
    return { person, sub }
  }

  if (action === 'identify' && req.method === 'POST') {
    const r: any = await identify()
    if (r.error) return r.error
    if (r.candidates) return json({ candidates: r.candidates })
    if (r.similar) return json({ similar: r.similar,
      message: 'فيه اسم قريب من اللي كتبته في القائمة. قصدك حد من دول؟ لو لأ، كمّل وسجّل عادي.' })
    if (r.needsCode) return json({ needsCode: true, person: { id: r.person.id, name: r.person.fullName },
      message: 'إنت مسجّل قبل كده. اكتب كود التعديل اللي طلعلك بعد التسجيل عشان تشوف رغبتك وتعدّلها. نسيته؟ كلّم أدمن الغرفة يجيبهولك.' })
    const counts: Record<string, number> = {}
    for (const p of state.prefs) if (p.shift && !p.unavailable) counts[`${p.day}|${p.shift}`] = (counts[`${p.day}|${p.shift}`] ?? 0) + 1
    const published = project.status === 'published'
    const mine = state.assignments.filter((a: AssignCell) => a.personId === r.person.id)
    const myPrefs = state.prefs.filter((p: PrefCell) => p.personId === r.person.id)
    const ful = fulfilment([r.person], state.prefs, state.assignments, new Set(submittedAt.keys()), cfg.bands)[0]
    return json({
      person: { id: r.person.id, name: r.person.fullName, unlisted: isPendingUnlisted(r.person) },
      entries: myPrefs.map((p: PrefCell) => ({ day: p.day, shift: p.shift ?? undefined, unavailable: !!p.unavailable })),
      submitted: !!r.sub, counts, closed, published,
      myDays: published ? mine : [], fulfilment: published ? ful : null,
      ranks: Object.fromEntries([...priorityRanks(state.prefs, submittedAt, cfg, project.month)]
        .filter(([k]) => k.startsWith(r.person.id + '|'))),
    })
  }
  if (action === 'submit' && req.method === 'POST') {
    if (closed)
      return err('R-11', `التسجيل قفل${project.intake_closes_at ? ' يوم ' + project.intake_closes_at.slice(0, 10) : ''}. لو محتاج تعديل، كلّم الأدمن.`, 422)
    const r: any = await identify()
    if (r.error) return r.error
    if (r.candidates) return json({ candidates: r.candidates }, 409)
    if (r.similar) return json({ similar: r.similar }, 409)
    if (r.needsCode)
      return err('need_code', 'التعديل محتاج كود التعديل اللي طلعلك بعد التسجيل. نسيته؟ كلّم أدمن الغرفة.', 401)
    if (r.sub && cfg.intake.allowEdits === false)
      return err('edits_closed', 'إنت سجّلت خلاص، والتعديل مقفول في الغرفة دي. لو محتاج تعديل كلّم الأدمن.', 422)
    const person: Person = r.person
    const entries: DayEntry[] = (body.entries ?? []).map((e: any) => ({
      day: Number(e.day), shift: e.shift, unavailable: !!e.unavailable }))
    const { rulesCfg } = buildCfgOf(state)
    const violations = validatePreferences(entries, rulesCfg)
    // R-16 mirror warning
    if (person.mirrorOf) {
      const mirrorPrefs = state.prefs.filter((p: PrefCell) => p.personId === person.mirrorOf && p.shift)
        .map((p: PrefCell) => ({ personId: p.personId, day: p.day, shift: p.shift! }))
      const mine = entries.filter((e) => e.shift && !e.unavailable)
        .map((e) => ({ personId: person.id, day: e.day, shift: e.shift! }))
      const diff = mirrorDiff(mine, mirrorPrefs)
      const tol = person.mirrorTolerance ?? 2
      if (mirrorPrefs.length && diff > tol)
        violations.push({ code: 'R-16', severity: 'warn',
          message: `إنت متسجّل «زي» زميلك. رغبتك مختلفة عنه في ${diff} شيفتات والمسموح ${tol}. لو ده مقصود قول للأدمن.` })
    }
    if (blocking(violations).length)
      return err('rule_block', blocking(violations)[0].message, 422, { violations })
    const isNew = !r.sub
    let editCode: string | null = null
    if (isNew) {
      editCode = `K-${person.code.replace(/\D/g, '')}-${rand(4)}`
      await run(env, 'INSERT INTO submissions (id,room_id,project_id,person_id,edit_code_hash,edit_code,submitted_at,updated_at) VALUES (?,?,?,?,?,?,?,?)',
        uid(), room.id, project.id, person.id, await sha256(editCode), editCode, now(), now())
      if (body.phone) await run(env, 'UPDATE people SET phone=? WHERE id=?', body.phone, person.id)
    } else {
      // R-18: submitted_at (priority rank) never changes on edit
      await run(env, 'UPDATE submissions SET updated_at=? WHERE id=?', now(), r.sub.id)
      if (body.phone) await run(env, 'UPDATE people SET phone=? WHERE id=?', body.phone, person.id)
    }
    await savePrefs(env, state, person.id, entries)
    await audit(env, room.id, project.id, person.fullName, isNew ? 'submission.create' : 'submission.edit')
    // R-13/R-18 capacity warnings with the person's position
    const fresh = await projectState(env, project.id)
    const freshAt = new Map<string, string>(fresh.submissions.map((s: any) => [s.person_id, s.submitted_at]))
    const ranks = priorityRanks(fresh.prefs, freshAt, cfg, project.month)
    const warnings = violations.filter((v) => v.severity === 'warn')
    for (const e of entries) {
      if (!e.shift || e.unavailable) continue
      const rk = ranks.get(`${person.id}|${e.day}`)
      if (!rk) continue
      const total = fresh.prefs.filter((p: PrefCell) => p.day === e.day && p.shift === e.shift && !p.unavailable).length
      if (rk.atRisk)
        warnings.push({ code: 'R-13', severity: 'warn', day: e.day,
          message: `ال${shiftName(cfg, e.shift)} يوم ${e.day} اتملى قبلك (إنت رقم ${rk.rank} من ${rk.cap}). رغبتك اتسجلت، بس احتمال كبير يتغيّرلك اليوم ده.` })
      else if (total >= rk.cap)
        warnings.push({ code: 'R-13', severity: 'warn', day: e.day,
          message: `ال${shiftName(cfg, e.shift)} يوم ${e.day} اتملى (${total} من ${rk.cap})، بس إنت سابق اللي سجّلوا بعده، فاليوم ليك لحد دلوقتي.` })
    }
    const unlisted = isPendingUnlisted(person)
    return json({ ok: true, editCode, warnings, unlisted,
      message: (unlisted
        ? 'انت مش موجود في القائمة اللي الأدمن رفعها، بس رغبتك اتسجلت عادي وهتبان عنده مميّزة «مش في القائمة» عشان يراجعك ويضيفك. '
        : '') + (isNew
        ? 'اتسجلت ✓ ده كود التعديل بتاعك — احتفظ بيه (صوّره أو انسخه)، هتحتاجه لو عايز تعدّل رغبتك.'
        : 'رغبتك اتعدّلت ووصلت ✓ ترتيبك الأصلي في الأولوية زي ما هو.') })
  }
  return err('not_found', 'مش موجود.', 404)
}

let htmlCache: string | null = null
async function appHtml(env: Env) {
  if (htmlCache) return htmlCache
  // Deploy stores the gzipped single-file frontend in D1 app_assets chunks
  // (the bundle + HTML together exceed the deploy CLI argument limit).
  let b64 = '__HTML_GZ_B64__'
  if (!b64) {
    await migrate(env)
    const rows = await all(env, 'SELECT chunk FROM app_assets ORDER BY idx')
    b64 = rows.map((r: any) => r.chunk).join('')
  }
  const bytes = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0))
  const stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip'))
  htmlCache = await new Response(stream).text()
  return htmlCache
}

export default {
  async fetch(req: Request, env: Env) {
    const url = new URL(req.url)
    if (url.pathname.startsWith('/api/')) {
      try { return await handleApi(req, env, url) }
      catch (e: any) { return err('server', 'حصلت مشكلة في السيرفر: ' + (e?.message ?? e), 500) }
    }
    return new Response(await appHtml(env), { headers: { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'public, max-age=60, stale-while-revalidate=300' } })
  },
}
