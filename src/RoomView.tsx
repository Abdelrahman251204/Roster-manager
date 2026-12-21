import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { api, copyText, download, downloadAuthed, normalizeCustom, RULE_LABELS, EXEMPTABLE_RULES, token, toast } from './api.ts'
import type { CustomRules } from './api.ts'
import { ConfigEditor, NamesInput } from './ConfigEditor.tsx'
import ExcludePicker from './ExcludePicker.tsx'
import { matchNameQuery } from './domain.ts'
import { shareLink } from './App.tsx'
import { statusAr } from './App.tsx'
import { Icon, ThemeIcon } from './icons.tsx'
import {
  WEEKDAYS_AR, weekdayOf, daysInMonthOf, coverage, normalizeConfig, shiftName, shiftColor, bandOf,
} from './domain.ts'
import type { RoomConfig, Person, PrefCell, AssignCell } from './domain.ts'
import type { Shift } from './rules.ts'

const TABS = [
  ['dashboard', 'الداشبورد', 'home'], ['prefs', 'الرغبات', 'edit'], ['builder', 'البناء', 'grid'],
  ['people', 'الناس', 'users'], ['analytics', 'التحليلات', 'chart'],
  ['violations', 'مخالفات', 'alert'], ['exports', 'تصدير', 'download'],
  ['messages', 'الرسايل', 'message'], ['rules', 'الإعدادات', 'settings'], ['audit', 'السجل', 'list'],
] as const
const PRIMARY_TABS = TABS.slice(0, 4)
const MORE_TABS = TABS.slice(4)
export const initials = (name: string) =>
  name.trim().split(/\s+/).slice(0, 2).map((w) => w[0]).join(' ')
export const UnlistedBadge = () => <span className="badge unlisted">مش في القائمة</span>

export default function RoomView({ roomId, account, back, theme, toggleTheme }: { roomId: string; account: any; back: () => void; theme?: string; toggleTheme?: () => void }) {
  const [data, setData] = useState<any>(null)
  const [projectId, setProjectId] = useState<string>('')
  const [state, setState] = useState<any>(null)
  const [tab, setTab] = useState<string>('dashboard')
  const [moreOpen, setMoreOpen] = useState(false)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [month, setMonth] = useState(() => {
    const saved = localStorage.getItem('roster_month_' + roomId)
    if (saved) return saved
    const d = new Date(); d.setMonth(d.getMonth() + 1)
    return d.toISOString().slice(0, 7)
  })

  async function loadRoom() {
    const r = await api(`/api/rooms/${roomId}`)
    setData(r)
    if (!projectId && r.projects.length) {
      const saved = localStorage.getItem('roster_project_' + roomId)
      setProjectId(r.projects.some((p: any) => p.id === saved) ? saved! : r.projects[0].id)
    }
    return r
  }
  async function loadState(pid = projectId) {
    if (!pid) { setState(null); return }
    setState(await api(`/api/projects/${pid}`))
  }
  useEffect(() => { loadRoom().catch((e) => setError(e.message)) }, [])
  useEffect(() => { loadState().catch((e) => setError(e.message)) }, [projectId])
  useEffect(() => { if (projectId) localStorage.setItem('roster_project_' + roomId, projectId) }, [projectId, roomId])
  const refresh = async () => { await loadRoom(); await loadState() }
  const act = async (fn: () => Promise<any>, okMsg?: string) => {
    setError(''); setNotice('')
    try { const r = await fn(); if (okMsg || r?.message) { setNotice(okMsg ?? r.message); toast(okMsg ?? r.message) } await refresh(); return r }
    catch (e: any) { setError(e.message); toast(e.message, 'err'); if (e.data?.violations) setNotice(e.data.violations.map((v: any) => `${v.code}: ${v.message}`).join('\n')); throw e }
  }

  if (!data) return <main className="wrap"><div className="card">{error || 'بنحمّل…'}</div></main>
  const room = data.room
  const write = data.role === 'owner' || data.role === 'admin'
  const shareUrl = `${location.origin}/r/${room.shareToken}`

  const pendingUnlisted: any[] = state?.unlistedPending ?? []
  return (
    <main className="wrap">
      <div className="topbar">
        <button className="btn small secondary" onClick={back}><Icon name="back" size={17} /> كل الغرف</button>
        <span className="grow" />
        {toggleTheme && <button className="icon-btn" onClick={toggleTheme} aria-label="الوضع الليلي">
          <ThemeIcon theme={theme} /></button>}
      </div>
      <div className="card room-head">
        <div className="room-title-row">
          <div className="grow">
            <h1>{room.name}</h1>
            <div className="row" style={{ marginTop: 6 }}>
              <span className="badge">{data.role === 'owner' ? 'المالك' : data.role === 'admin' ? 'أدمن الغرفة' : 'مشاهد'}</span>
              {room.shareState !== 'open' && <span className="badge warn">اللينك مقفول</span>}
              {pendingUnlisted.length > 0 &&
                <span className="badge unlisted">{pendingUnlisted.length} سجّل من بره القائمة</span>}
            </div>
          </div>
        </div>
        <p className="section-label" style={{ marginTop: 18 }}>لينك تسجيل الرغبات — ابعته في جروب الواتساب</p>
        <div className="share-url">
          <Icon name="link" size={19} />
          <code>{shareUrl}</code>
        </div>
        <div className="action-grid">
          <button className="btn" onClick={() => shareLink(shareUrl, room.name)}>
            <Icon name="share" size={18} /> شارك في واتساب</button>
          <button className="btn secondary" onClick={() => copyText(shareUrl)}>
            <Icon name="copy" size={18} /> انسخ اللينك</button>
          {write && <button className="btn secondary" onClick={() => {
            if (confirm('لينك جديد هيوقف القديم فورًا. متأكد؟'))
              act(() => api(`/api/rooms/${roomId}/share/regenerate`, { body: {} }), 'اتعمل لينك جديد، القديم وقف.')
          }}><Icon name="refresh" size={18} /> لينك جديد</button>}
          {write && <button className="btn secondary" onClick={() => act(() => api(`/api/rooms/${roomId}`, {
            method: 'PATCH', body: { shareState: room.shareState === 'open' ? 'closed' : 'open' } }),
            room.shareState === 'open' ? 'اللينك اتقفل.' : 'اللينك اتفتح.')}>
            <Icon name="lock" size={18} /> {room.shareState === 'open' ? 'اقفل اللينك' : 'افتح اللينك'}</button>}
        </div>
      </div>

      <div className="card">
        <div className="card-head">
          <h2>الشهر (المشروع)</h2>
          {state && <span className="badge">{statusAr(state.project.status)} · v{state.project.version}</span>}
        </div>
        <div className="month-grid">
          <select value={projectId} aria-label="اختيار الشهر"
            onChange={(e) => setProjectId(e.target.value)}>
            {!data.projects.length && <option value="">لسه مفيش شهر</option>}
            {data.projects.map((p: any) => <option key={p.id} value={p.id}>{p.name} — {statusAr(p.status)} v{p.version}</option>)}
          </select>
          {write && <>
            <input type="month" value={month} aria-label="شهر جديد"
              onChange={(e) => { setMonth(e.target.value); localStorage.setItem('roster_month_' + roomId, e.target.value) }} />
            <button className="btn" onClick={() => act(async () => {
              const r = await api(`/api/rooms/${roomId}/projects`, { body: { month } })
              setProjectId(r.id); return r
            }, 'اتفتح شهر جديد والتسجيل شغال على اللينك.')}>
              <Icon name="plus" size={18} /> شهر جديد</button>
          </>}
        </div>
        {!data.projects.length && (
          <div className="empty" style={{ padding: '24px 12px 8px' }}>
            <div className="empty-ic"><Icon name="calendar" size={34} /></div>
            <h2>اعمل أول شهر عشان التسجيل يشتغل</h2>
            <p>اختار الشهر من فوق ودوس «شهر جديد» — التسجيل هيفتح على اللينك فورًا،
              والبناء والنشر هيبقوا متاحين.</p>
          </div>
        )}
      </div>

      {error && <div className="msg err">{error}</div>}
      {notice && <div className="msg ok">{notice}</div>}
      {data.approvals?.some((a: any) => a.status === 'pending') && (
        <div className="card"><h2>طلبات موافقة معلّقة</h2>
          {data.approvals.filter((a: any) => a.status === 'pending').map((a: any) => (
            <div key={a.id} className="row spread">
              <span>{a.kind === 'publish' ? 'نشر الروستر' : 'تغيير قواعد'} — من {a.requested_by}</span>
              {account.role === 'owner' && <span className="row">
                <button className="btn small" onClick={() => act(() => api(`/api/approvals/${a.id}/decide`, { body: { approve: true } }), 'اتّوافق.')}>موافقة</button>
                <button className="btn small danger" onClick={() => act(() => api(`/api/approvals/${a.id}/decide`, { body: { approve: false } }), 'اترفض.')}>رفض</button>
              </span>}
            </div>))}
        </div>
      )}
      {data.addMe?.some((a: any) => a.status === 'pending') && write && (
        <div className="card"><h2>طلبات إضافة «اسمي مش في الكشف»</h2>
          {data.addMe.filter((a: any) => a.status === 'pending').map((a: any) => (
            <div key={a.id} className="row spread"><span>{a.typed_name} {a.phone ?? ''}</span>
              <span className="row">
                <button className="btn small" onClick={() => act(() => api(`/api/rooms/${roomId}/add-me/${a.id}`, { body: { approve: true } }), 'اتضاف للكشف.')}>ضيفه</button>
                <button className="btn small secondary" onClick={() => act(() => api(`/api/rooms/${roomId}/add-me/${a.id}`, { body: { approve: false } }))}>ارفض</button>
              </span></div>))}
        </div>
      )}

      {pendingUnlisted.length > 0 && write && (
        <UnlistedReview pending={pendingUnlisted} people={data.people} roomId={roomId} act={act} />
      )}

      <div className="tabs" role="tablist" aria-label="أقسام الغرفة">
        {TABS.map(([k, label, ic]) => (
          <button key={k} role="tab" aria-selected={tab === k}
            className={'tab' + (tab === k ? ' on' : '')} onClick={() => setTab(k)}>
            <Icon name={ic} size={19} /> {label}
            {k === 'violations' && state && state.violations.length > 0 &&
              <span className="count">{state.violations.length}</span>}
            {k === 'people' && pendingUnlisted.length > 0 &&
              <span className="count" style={{ background: 'var(--warn)' }}>{pendingUnlisted.length}</span>}
          </button>
        ))}
      </div>
      <nav className="bottomnav" aria-label="أقسام الغرفة">
        {PRIMARY_TABS.map(([k, label, ic]) => (
          <button key={k} className={tab === k ? 'on' : ''} aria-current={tab === k}
            onClick={() => { setTab(k); scrollTo({ top: 0, behavior: 'smooth' }) }}>
            <span className="pill"><Icon name={ic} size={23} /></span>{label}
            {k === 'people' && pendingUnlisted.length > 0 &&
              <span className="count">{pendingUnlisted.length}</span>}
          </button>
        ))}
        <button className={MORE_TABS.some(([k]) => k === tab) ? 'on' : ''}
          onClick={() => setMoreOpen(true)}>
          <span className="pill"><Icon name="more" size={23} /></span>المزيد
          {state && state.violations.length > 0 && <span className="count">{state.violations.length}</span>}
        </button>
      </nav>
      {moreOpen && <>
        <div className="scrim" onClick={() => setMoreOpen(false)} />
        <div className="sheet" role="dialog" aria-label="باقي أقسام الغرفة">
          <h2>باقي الأقسام</h2>
          <div className="more-grid">
            {MORE_TABS.map(([k, label, ic]) => (
              <button key={k} className={tab === k ? 'on' : ''}
                onClick={() => { setTab(k); setMoreOpen(false); scrollTo({ top: 0, behavior: 'smooth' }) }}>
                <Icon name={ic} size={22} /> {label}
                {k === 'violations' && state && state.violations.length > 0 && ` (${state.violations.length})`}
              </button>
            ))}
          </div>
          <button className="btn secondary big" style={{ marginTop: 14 }}
            onClick={() => setMoreOpen(false)}>إغلاق</button>
        </div>
      </>}

      {!state && tab !== 'people' && tab !== 'rules' && data.projects.length > 0 &&
        <div className="card"><div className="skeleton" /><div className="skeleton" style={{ width: '70%' }} /></div>}
      {state && tab === 'dashboard' && <Dashboard state={state} data={data} write={write} act={act} setTab={setTab} />}
      {state && tab === 'analytics' && <Analytics state={state} data={data} />}
      {tab === 'people' && <People data={data} state={state} roomId={roomId} write={write} owner={data.role === 'owner'} act={act} />}
      {tab === 'rules' && <Rules data={data} roomId={roomId} write={write} act={act} back={back} />}
      {state && tab === 'prefs' && <Prefs state={state} roomId={roomId} write={write} act={act} />}
      {state && tab === 'builder' && <Builder state={state} roomId={roomId} write={write} owner={data.role === 'owner'} act={act} refresh={refresh} />}
      {state && tab === 'violations' && <Violations state={state} owner={data.role === 'owner'} act={act} />}
      {state && tab === 'exports' && <Exports state={state} roomId={roomId} roomName={data.room.name} write={write} owner={data.role === 'owner'} act={act} />}
      {state && tab === 'messages' && <Messages state={state} />}
      {tab === 'audit' && <Audit data={data} state={state} />}
    </main>
  )
}

function UnlistedReview({ pending, people, roomId, act }: any) {
  const [targets, setTargets] = useState<Record<string, string>>({})
  const listed = people.filter((p: Person) => p.reviewStatus === 'listed' || p.reviewStatus === 'approved')
  return (
    <div className="card" style={{ borderColor: 'var(--warn)' }}>
      <div className="card-head">
        <h2>سجّلوا من بره القائمة ({pending.length})</h2>
        <span className="badge unlisted">محتاج مراجعة</span>
      </div>
      <p className="sub">دول دخلوا من اللينك وسجّلوا رغباتهم عادي، بس اسمهم مش في القائمة اللي رفعتها.
        رغباتهم محفوظة ومميّزة، ومش هيخشوا البناء إلا لو اعتمدتهم أو فعّلت ضمّهم صراحة في البناء.</p>
      {pending.map((u: any) => (
        <div key={u.id} className="person-row">
          <div className="avatar unlisted">{initials(u.name)}</div>
          <div className="person-main">
            <b>{u.name}</b> <UnlistedBadge />
            <div className="small">{u.phone ? <span dir="ltr">{u.phone}</span> : 'من غير موبايل'} ·
              {u.submitted ? ' سجّل رغبته خلاص' : ' لسه ما سلّمش رغبة'}</div>
          </div>
          <div className="person-actions">
            <button className="btn small" onClick={() => act(() =>
              api(`/api/rooms/${roomId}/people/${u.id}/review`, { body: { action: 'approve' } }),
              `${u.name} بقى في القائمة رسميًا.`)}>
              <Icon name="check" size={17} /> اعتمد وضيفه للقائمة</button>
            <select aria-label={`دمج ${u.name} في`} style={{ width: 190, minHeight: 46 }}
              value={targets[u.id] ?? ''} onChange={(e) => setTargets({ ...targets, [u.id]: e.target.value })}>
              <option value="">ادمجه في شخص موجود…</option>
              {listed.map((p: Person) => <option key={p.id} value={p.id}>{p.fullName}</option>)}
            </select>
            <button className="btn small secondary" disabled={!targets[u.id]}
              onClick={() => act(() => api(`/api/rooms/${roomId}/people/${u.id}/review`,
                { body: { action: 'merge', targetId: targets[u.id] } }),
                'اتدمج، ورغباته وترتيبه اتنقلوا للشخص الصح.')}>ادمج</button>
            <button className="btn small danger" onClick={() => {
              if (confirm(`رفض ${u.name} واستبعاده من الروستر؟ تسجيله هيفضل في السجل.`))
                act(() => api(`/api/rooms/${roomId}/people/${u.id}/review`, { body: { action: 'reject' } }),
                  'اترفض واستُبعد.')
            }}>ارفض</button>
          </div>
        </div>
      ))}
    </div>
  )
}

function Dashboard({ state, data, write, act, setTab }: any) {
  const people = state.people.filter((p: Person) => !p.excluded)
  const submitted = new Set(state.submissions.map((s: any) => s.personId))
  const cov = coverage(state.assignments, state.cfg, state.project.month)
  const out = cov.filter((c) => c.state !== 'in')
  const notSubmitted = people.filter((p: Person) => !submitted.has(p.id))
  const pct = people.length ? Math.round(submitted.size / people.length * 100) : 0
  const [closeAt, setCloseAt] = useState(String(state.project.intakeClosesAt ?? '').slice(0, 16))
  const steps = [
    { done: people.length > 0, label: `ناس الغرفة موجودين (${people.length} شخص)`, tab: 'people' },
    { done: true, label: `شهر ${state.project.month} مفتوح — ${statusAr(state.project.status)}`, tab: 'dashboard' },
    { done: submitted.size > 0, label: submitted.size ? `التسجيل شغال: ${submitted.size} من ${people.length} سجّل (${pct}%)` : 'ابعت لينك الغرفة في الجروب وخلي الناس تسجّل', tab: 'prefs' },
    { done: state.assignments.length > 0, label: state.assignments.length ? `الروستر اتبنى (نسخة v${state.project.version})` : 'ابني الروستر من الرغبات', tab: 'builder' },
    { done: state.project.status === 'published', label: state.project.status === 'published' ? 'الروستر منشور وكل واحد شايف أيامه' : 'راجع المخالفات وبعدين انشر', tab: 'violations' },
    { done: false, label: 'ابعت لكل واحد رسالته جاهزة للنسخ', tab: 'messages' },
  ]
  return (
    <>
      <div className="kpi">
        <div className="card"><b>{people.length}</b>شخص في الغرفة</div>
        <div className="card"><b>{pct}%</b>سجّل رغبته ({submitted.size})</div>
        <div className="card"><b>{state.violations.length}</b>مخالفة</div>
        <div className="card"><b>{out.length}</b>يوم/شيفت بره النطاق</div>
        <div className="card"><b>v{state.project.version}</b>{statusAr(state.project.status)}</div>
        {(state.unlistedPending?.length ?? 0) > 0 &&
          <div className="card"><b style={{ color: 'var(--warn)' }}>{state.unlistedPending.length}</b>مش في القائمة — راجعهم</div>}
      </div>
      <div className="card">
        <h2>خطة الشهر خطوة خطوة</h2>
        <ul className="checklist">
          {steps.map((s, i) => (
            <li key={i} className={s.done ? 'done' : ''}>
              <span className="st">{s.done ? '✓' : i + 1}</span>
              <span className="grow">{s.label}</span>
              {!s.done && <button className="btn small secondary" onClick={() => setTab(s.tab)}>يلا</button>}
            </li>))}
        </ul>
        <div className="progress" style={{ marginTop: 14 }}><i style={{ width: pct + '%' }} /></div>
        <p className="small">نسبة التسجيل لحد دلوقتي: {submitted.size} من {people.length} ({pct}%)</p>
      </div>
      <div className="card">
        <h2>حالة الشهر والتسجيل</h2>
        <div className={'msg ' + (state.feasibility.ok ? 'ok' : 'err')}>{state.feasibility.lines.join('\n')}</div>
        {write && <>
          <label>التسجيل يقفل إمتى؟ (تقدر تغيّره أي وقت)</label>
          <div className="row">
            <input type="datetime-local" value={closeAt} style={{ maxWidth: 280 }}
              onChange={(e) => setCloseAt(e.target.value)} />
            <button className="btn secondary" onClick={() => act(() =>
              api(`/api/projects/${state.project.id}/status`, { body: { status: state.project.status, intakeClosesAt: closeAt } }),
              'معاد قفل التسجيل اتحدّث.')}>احفظ المعاد</button>
          </div>
          <div className="row" style={{ marginTop: 14 }}>
            {state.project.status === 'intake_open' &&
              <button className="btn secondary" onClick={() => act(() => api(`/api/projects/${state.project.id}/status`, { body: { status: 'intake_closed' } }), 'التسجيل اتقفل.')}>اقفل التسجيل</button>}
            {state.project.status === 'intake_closed' &&
              <button className="btn secondary" onClick={() => act(() => api(`/api/projects/${state.project.id}/status`, { body: { status: 'intake_open' } }), 'التسجيل اتفتح تاني.')}>افتح التسجيل تاني</button>}
            <button className="btn" onClick={() => setTab('builder')}>ابني الروستر</button>
            {state.project.status !== 'published' &&
              <button className="btn secondary" onClick={() => act(() => api(`/api/projects/${state.project.id}/status`, { body: { status: 'published' } }), 'الروستر اتنشر، وكل واحد يقدر يشوف أيامه من اللينك.')}>انشر الروستر</button>}
          </div>
        </>}
      </div>
      <div className="card">
        <h2>لسه ما سجّلش ({notSubmitted.length})</h2>
        {notSubmitted.length
          ? <>{notSubmitted.map((p: Person) => <span key={p.id} className="name-chip">{p.fullName}
                {p.reviewStatus === 'pending' && <UnlistedBadge />}</span>)}
              <div className="row" style={{ marginTop: 12 }}>
                <button className="btn small secondary"
                  onClick={() => copyText(notSubmitted.map((p: Person) => p.fullName).join('\n'))}>
                  <Icon name="copy" size={16} /> انسخ الأسماء</button>
                <button className="btn small"
                  onClick={() => copyText(
                    `يا جماعة، لسه ما سجّلش رغبته في روستر ${state.project.month}:\n` +
                    notSubmitted.map((p: Person) => `• ${p.fullName}`).join('\n') +
                    `\nسجّلوا من لينك الغرفة قبل ما التسجيل يقفل. اللي اسمه مش في القائمة يقدر يسجّل برضه من نفس اللينك.`)}>
                  <Icon name="message" size={16} /> انسخ رسالة تذكير جاهزة للجروب</button>
              </div>
              <p className="small">التطبيق ما بيبعتش واتساب بنفسه — انسخ الرسالة والصقها في الجروب.</p></>
          : <p className="msg ok">الكل سجّل. جاهز تبني الروستر.</p>}
      </div>
    </>
  )
}


function Analytics({ state, data }: any) {
  const cov = coverage(state.assignments, state.cfg, state.project.month)
  const ful = state.fulfilment.filter((f: any) => f.pct != null)
  const overall = ful.length ? Math.round(ful.reduce((s: number, f: any) => s + f.matched, 0) /
    Math.max(1, ful.reduce((s: number, f: any) => s + f.requested, 0)) * 1000) / 10 : null
  const demand = useMemo(() => {
    const m = new Map<string, number>()
    for (const p of state.prefs) if (p.shift) m.set(`${p.day}|${p.shift}`, (m.get(`${p.day}|${p.shift}`) ?? 0) + 1)
    return [...m.entries()].sort((a, b) => b[1] - a[1]).slice(0, 10)
  }, [state])
  const bands = { green: 0, yellow: 0, white: 0 }
  for (const f of ful) bands[f.band as keyof typeof bands]++
  return (
    <>
      <div className="kpi">
        <div className="card"><b>{overall != null ? overall + '%' : '—'}</b>نسبة التحقيق العامة</div>
        <div className="card"><b>{bands.green}</b>فوق {state.cfg.bands.greenAbove}% (أخضر)</div>
        <div className="card"><b>{bands.yellow}</b>{state.cfg.bands.yellowMin}–{state.cfg.bands.yellowMax}% (أصفر)</div>
        <div className="card"><b>{bands.white}</b>غير كده (أبيض)</div>
        <div className="card"><b>{state.exceptions.length}</b>استثناء في الشهر</div>
      </div>
      <div className="card">
        <h2>التغطية يوم بيوم</h2>
        {(state.cfg.shiftTypes as Shift[]).map((s) => (
          <div key={s}><h3>{shiftName(state.cfg, s)}</h3><div className="covbar">
            {cov.filter((c) => c.shift === s).map((c) => (
              <div key={c.day} className={'covday ' + (c.state === 'in' ? '' : c.state)} title={`${c.min}–${c.max}`}>
                {c.day}<br /><b>{c.count}</b></div>
            ))}</div></div>
        ))}
      </div>
      <div className="card">
        <h2>أكتر أيام مطلوبة في الرغبات</h2>
        {demand.length ? demand.map(([k, n]) => { const [d, s] = k.split('|')
          return <div key={k} className="row" style={{ margin: '7px 0' }}>
            <span style={{ minWidth: 150 }}>يوم {d} {shiftName(state.cfg, s)}</span>
            <span className="bar grow"><i style={{ width: (n / demand[0][1] * 100) + '%', background: shiftColor(state.cfg, s) }} /></span>
            <b>{n}</b></div> }) : <p>لسه مفيش رغبات.</p>}
        <h3>شهور الغرفة</h3>
        <p className="small">{data.projects.map((p: any) => `${p.month}: ${statusAr(p.status)} v${p.version}`).join(' · ')}</p>
      </div>
      <div className="card scrollx">
        <h2>نسبة التحقيق لكل شخص</h2>
        <table><thead><tr><th>الاسم</th><th>طلب</th><th>اتحقق</th><th>النسبة</th><th></th></tr></thead>
          <tbody>{state.fulfilment.map((f: any) => {
            const p = state.people.find((x: Person) => x.id === f.personId)
            return <tr key={f.personId}><td>{p?.fullName}
                {p?.reviewStatus === 'pending' && <> <UnlistedBadge /></>}</td><td>{f.requested}</td><td>{f.matched}</td>
              <td className={'band-' + f.band}>{p?.filler ? 'سدّ عجز' : f.pct != null ? f.pct + '%' : 'ما سجّلش'}</td>
              <td style={{ minWidth: 120 }}><div className="bar"><i className={f.band} style={{ width: (f.pct ?? 0) + '%' }} /></div></td></tr>
          })}</tbody></table>
      </div>
    </>
  )
}


/** Badges + one-line summary for pin/custom/invite state on a person. */
export const PinnedBadge = () => <span className="badge pin"><Icon name="pin" size={13} /> مثبّت</span>
export const CustomBadge = () => <span className="badge custom"><Icon name="sliders" size={13} /> قواعد خاصة</span>
export const FillerBadge = () => <span className="badge filler">سدّ عجز</span>
function customSummary(p: any, cfg: any) {
  const c = normalizeCustom(p.custom)
  if (!c) return ''
  const parts: string[] = []
  for (const [code, n] of Object.entries(c.quotas))
    parts.push(`${shiftName(cfg, code)} ${n}`)
  if (c.exemptions.length) parts.push(`مستثنى من ${c.exemptions.join('، ')}`)
  if (c.reason) parts.push(c.reason)
  return parts.join(' · ')
}

/** Custom-rules editor: per-shift quota steppers (opt-in per shift),
 *  rule exemptions multi-select with labels, and a recorded reason. */
function CustomRulesEditor({ person, cfg, onClose, onSave, onClear }: any) {
  const existing = normalizeCustom(person.custom)
  const shifts: any[] = cfg?.shifts ?? []
  const [enabled, setEnabled] = useState<Record<string, boolean>>(() =>
    Object.fromEntries(shifts.map((sh) => [sh.code, existing?.quotas?.[sh.code] != null])))
  const [quotas, setQuotas] = useState<Record<string, number>>(() =>
    Object.fromEntries(shifts.map((sh) => [sh.code, existing?.quotas?.[sh.code] ?? sh.quota ?? 0])))
  const [exemptions, setExemptions] = useState<string[]>(existing?.exemptions ?? [])
  const [reason, setReason] = useState(existing?.reason ?? '')
  const [busy, setBusy] = useState(false)
  const toggleRule = (r: string) =>
    setExemptions(exemptions.includes(r) ? exemptions.filter((x) => x !== r) : [...exemptions, r])
  return (
    <>
      <div className="scrim" onClick={onClose} />
      <div className="modal-card wide" role="dialog" aria-modal="true"
        aria-label={`قواعد خاصة لـ ${person.fullName}`}>
        <div className="card-head">
          <h2>قواعد خاصة — {person.fullName}</h2>
          <button className="btn small secondary" onClick={onClose}>إغلاق</button>
        </div>
        <p className="sub">حصص مختلفة عن باقي الغرفة (زي لونج 14 بدل 10)، أو استثناء من قواعد معينة.
          بتتطبق في فورم التسجيل والبناء، والطالب بيشوفها في لينكه.</p>
        <h3>حصص خاصة</h3>
        {shifts.map((sh) => (
          <div key={sh.code} className="stepper-row">
            <div className="meta">
              <b><span className="shift-dot" style={{ background: sh.color }} /> {sh.name}
                <span className="small"> ({sh.code})</span></b>
              <label className="check" style={{ padding: 0, margin: 0, minHeight: 40 }}>
                <input type="checkbox" checked={!!enabled[sh.code]}
                  onChange={(e) => setEnabled({ ...enabled, [sh.code]: e.target.checked })} />
                حصة خاصة (العام {sh.quota})</label>
            </div>
            <div className="stepper">
              <button type="button" aria-label={`قلّل ${sh.name}`}
                disabled={!enabled[sh.code] || quotas[sh.code] <= 0}
                onClick={() => setQuotas({ ...quotas, [sh.code]: Math.max(0, quotas[sh.code] - 1) })}>−</button>
              <span className="val">{quotas[sh.code]}</span>
              <button type="button" aria-label={`زوّد ${sh.name}`}
                disabled={!enabled[sh.code] || quotas[sh.code] >= 31}
                onClick={() => setQuotas({ ...quotas, [sh.code]: Math.min(31, quotas[sh.code] + 1) })}>+</button>
            </div>
          </div>
        ))}
        <h3>استثناء من قواعد</h3>
        <div className="rule-grid">
          {EXEMPTABLE_RULES.map((r) => (
            <label key={r} className="check rule-check">
              <input type="checkbox" checked={exemptions.includes(r)} onChange={() => toggleRule(r)} />
              <span><b dir="ltr">{r}</b> — {RULE_LABELS[r]}</span>
            </label>
          ))}
        </div>
        <label>السبب (بيتسجل وبيبان للطالب)</label>
        <input value={reason} onChange={(e) => setReason(e.target.value)}
          placeholder="مثال: ظروف صحية / اتفاق مع المشرف / …" />
        <div className="action-grid" style={{ marginTop: 16 }}>
          <button className="btn" disabled={busy} onClick={async () => {
            setBusy(true)
            try {
              await onSave({
                quotas: Object.fromEntries(shifts.filter((sh) => enabled[sh.code])
                  .map((sh) => [sh.code, quotas[sh.code]])),
                exemptions, reason: reason.trim(),
              } as CustomRules)
              onClose()
            } catch { /* error toast already shown by act */ } finally { setBusy(false) }
          }}><Icon name="check" size={18} /> احفظ القواعد الخاصة</button>
          <button className="btn secondary" onClick={onClose}>إلغاء</button>
        </div>
        {existing && <button className="btn ghost big" style={{ marginTop: 8, color: 'var(--bad)' }}
          disabled={busy} onClick={async () => {
            if (!confirm(`شيل كل القواعد الخاصة عن ${person.fullName} وارجع لقواعد الغرفة العامة؟`)) return
            setBusy(true)
            try { await onClear(); onClose() } catch { /* toast shown */ } finally { setBusy(false) }
          }}>شيل القواعد الخاصة وارجع للعام</button>}
      </div>
    </>
  )
}

function People({ data, state, roomId, write, owner, act }: any) {
  const [names, setNames] = useState<Array<{ name: string; phone?: string }>>([])
  const [adminEmail, setAdminEmail] = useState('')
  const [adminRole, setAdminRole] = useState('admin')
  const [q, setQ] = useState('')
  const [filter, setFilter] = useState('all')
  const [showAll, setShowAll] = useState(false)
  const [seeds, setSeeds] = useState<Array<{ id: string; name: string; people: number }>>([])
  useEffect(() => {
    if (owner && data.people.length === 0)
      api('/api/seeds').then((r) => setSeeds(r.seeds ?? [])).catch(() => {})
  }, [])
  const [editing, setEditing] = useState<string | null>(null)
  const [customTarget, setCustomTarget] = useState<any>(null)
  const [invites, setInvites] = useState<Record<string, string>>({})
  const [busyId, setBusyId] = useState<string>('')
  const cfg = state?.cfg ?? normalizeConfig(data.room.config)
  const inviteMessage = (p: Person, url: string) =>
    `أهلًا ${p.fullName}، ده لينكك الخاص لتسجيل رغبتك في روستر ${data.room.name}` +
    `${state?.project?.month ? ` شهر ${state.project.month}` : ''}. افتحه واختار أيامك على طول، ` +
    `واحتفظ بكود التعديل اللي هيطلعلك بعد ما تبعت. اللينك ده ليك إنت بس ما تبعتهوش لحد:\n${url}`
  const [editForm, setEditForm] = useState({ fullName: '', phone: '' })
  const people: Person[] = data.people
  const pendingCount = people.filter((p) => p.reviewStatus === 'pending').length
  const filtered = useMemo(() => people.filter((p) =>
    (filter === 'all' ? p.reviewStatus !== 'merged'
      : filter === 'listed' ? (p.reviewStatus === 'listed' || p.reviewStatus === 'approved')
        : filter === 'pending' ? p.reviewStatus === 'pending'
          : filter === 'rejected' ? p.reviewStatus === 'rejected'
            : filter === 'pinned' ? !!(p as any).pinned
              : filter === 'filler' ? !!(p as any).filler
              : filter === 'custom' ? !!normalizeCustom((p as any).custom)
                : p.excluded) &&
    (!q.trim() || p.fullName.includes(q.trim()) || (p.phone ?? '').includes(q.trim()))),
    [people, filter, q])
  const visible = showAll ? filtered : filtered.slice(0, 60)
  const exportCsv = () => {
    const rows = [['code', 'name', 'phone', 'status'],
      ...people.filter((p) => p.reviewStatus !== 'merged')
        .map((p) => [p.code, p.fullName, p.phone ?? '', p.reviewStatus ?? 'listed'])]
    download('people.csv', '\uFEFF' + rows.map((r) => r.map((c) => `"${String(c).replace(/"/g, '""')}"`).join(',')).join('\n'),
      'text/csv;charset=utf-8')
  }
  return (
    <>
      <div className="card">
        <div className="card-head">
          <h2>الناس ({people.filter((p) => !p.excluded && p.reviewStatus !== 'merged' && p.reviewStatus !== 'rejected').length} في الغرفة{people.some((p) => p.excluded && p.reviewStatus !== 'rejected' && p.reviewStatus !== 'merged') ? ` · ${people.filter((p) => p.excluded && p.reviewStatus !== 'rejected' && p.reviewStatus !== 'merged').length} مستبعد` : ''})</h2>
          <button className="btn small secondary" onClick={exportCsv}>
            <Icon name="download" size={16} /> صدّر القائمة CSV</button>
        </div>
        <p className="small" style={{ margin: '0 0 10px' }}>
          <b>محمي:</b> رغبته بتتوزع زي ما كتبها بالظبط والبناء بيظبط الباقيين حواليه.{' '}
          <b>مثبّت:</b> أيامه الحالية في الروستر ما بتتغيّرش لا في البناء ولا يدويًا.{' '}
          <b>مستبعد:</b> برّه العدد والتغطية والبناء وما يقدرش يسجّل، وبياناته محفوظة ويرجع أي وقت — ده مش حذف.{' '}
          <b>سدّ عجز:</b> رغباته مش هتتحقق، وبيتوزع آخر واحد يسد عجز التغطية — أيام «مش متاح» وحصته محترمة، ونسبته مش بتتحسب.
        </p>
        <div className="toolbar">
          <div className="search">
            <Icon name="search" size={20} />
            <input placeholder="دوّر باسم أو رقم…" value={q} aria-label="بحث في الناس"
              onChange={(e) => setQ(e.target.value)} />
          </div>
          <select value={filter} aria-label="فلترة الناس" onChange={(e) => setFilter(e.target.value)}>
            <option value="all">الكل</option>
            <option value="listed">في القائمة</option>
            <option value="pending">مش في القائمة ({pendingCount})</option>
            <option value="rejected">مرفوض</option>
            <option value="pinned">مثبّت</option>
            <option value="filler">سدّ عجز</option>
            <option value="custom">قواعد خاصة</option>
            <option value="excluded">مستبعد</option>
          </select>
        </div>
        {visible.map((p) => {
          const sub = state?.submissions?.find((s: any) => s.personId === p.id)
          return (
            <div key={p.id} className="person-row" style={p.excluded ? { opacity: .55 } : {}}>
              <div className={'avatar' + (p.reviewStatus === 'pending' ? ' unlisted' : '')}>
                {initials(p.fullName)}</div>
              <div className="person-main">
                {editing === p.id
                  ? <div className="grid2">
                      <input value={editForm.fullName} aria-label="الاسم"
                        onChange={(e) => setEditForm({ ...editForm, fullName: e.target.value })} />
                      <input value={editForm.phone} inputMode="tel" aria-label="الموبايل"
                        onChange={(e) => setEditForm({ ...editForm, phone: e.target.value })} />
                    </div>
                  : <><b>{p.fullName}</b>{' '}
                      {p.reviewStatus === 'pending' && <UnlistedBadge />}
                      {p.reviewStatus === 'approved' && <span className="badge">اتعتمد من بره القائمة</span>}
                      {p.reviewStatus === 'rejected' && <span className="badge bad">مرفوض</span>}
                      {p.protected && <span className="badge grey">محمي</span>}
                      {(p as any).pinned && <PinnedBadge />}
                      {(p as any).filler && <FillerBadge />}
                      {normalizeCustom((p as any).custom) && <CustomBadge />}
                      {(p as any).hasInvite && <span className="badge grey"><Icon name="link" size={13} /> لينك خاص شغال</span>}
                      {p.excluded && p.reviewStatus !== 'rejected' && <span className="badge grey">مستبعد</span>}
                    </>}
                <div className="small">
                  {p.code} · {p.phone ? <span dir="ltr">{p.phone}</span> : 'من غير موبايل'} ·
                  {!state ? ' افتح شهر عشان تشوف التسجيل'
                    : sub ? <> سجّل · كود التعديل <code dir="ltr">{sub.editCode ?? 'قديم — اعمل جديد'}</code></>
                      : ' لسه ما سجّلش'}
                  {p.mirrorOf && <> · زي {people.find((x) => x.id === p.mirrorOf)?.fullName}</>}
                </div>
                {customSummary(p, cfg) && <div className="small custom-summary">
                  <Icon name="sliders" size={14} /> {customSummary(p, cfg)}</div>}
                {write && editing !== p.id && (
                  <div className="row" style={{ marginTop: 8 }}>
                    <label className="check" style={{ padding: 0, margin: 0, minHeight: 40 }}>
                      <input type="checkbox" checked={!!p.protected}
                        onChange={(e) => act(() => api(`/api/rooms/${roomId}/people/${p.id}`,
                          { method: 'PATCH', body: { protected: e.target.checked } }))} /> محمي</label>
                    <label className="check" style={{ padding: 0, margin: 0, minHeight: 40 }}>
                      <input type="checkbox" checked={!!p.excluded}
                        onChange={(e) => act(() => api(`/api/rooms/${roomId}/people/${p.id}`,
                          { method: 'PATCH', body: { excluded: e.target.checked } }))} /> مستبعد</label>
                    <select aria-label="زي مين (mirror)" value={p.mirrorOf ?? ''}
                      style={{ width: 190, minHeight: 46 }}
                      onChange={(e) => act(() => api(`/api/rooms/${roomId}/people/${p.id}`,
                        { method: 'PATCH', body: { mirrorOf: e.target.value || null } }))}>
                      <option value="">مش زي حد</option>
                      {people.filter((x) => x.id !== p.id && x.reviewStatus !== 'merged')
                        .map((x) => <option key={x.id} value={x.id}>زي {x.fullName}</option>)}
                    </select>
                  </div>
                )}
                {write && editing !== p.id && (
                  <div className="row" style={{ marginTop: 8 }}>
                    <button className={'btn small ' + ((p as any).pinned ? '' : 'secondary')}
                      disabled={busyId === p.id} aria-pressed={!!(p as any).pinned}
                      title="المثبّت ما بيتغيّرش في البناء ولا بالتعديل اليدوي"
                      onClick={async () => {
                        setBusyId(p.id)
                        try {
                          await act(() => api(`/api/rooms/${roomId}/people/${p.id}/pin`,
                            { body: { pinned: !(p as any).pinned } }),
                            (p as any).pinned ? `${p.fullName} اتفك تثبيته.` : `${p.fullName} بقى مثبّت — البناء والتعديل اليدوي مش هيغيّروه.`)
                        } catch { /* toast shown */ } finally { setBusyId('') }
                      }}>
                      <Icon name="pin" size={16} /> {(p as any).pinned ? 'مثبّت — فك التثبيت' : 'ثبّت'}</button>
                    <button className={'btn small ' + ((p as any).filler ? '' : 'secondary')}
                      disabled={busyId === p.id} aria-pressed={!!(p as any).filler}
                      title="سدّ عجز: رغباته مش هتتحقق، وهيتوزع آخر واحد يسد عجز التغطية"
                      onClick={async () => {
                        setBusyId(p.id)
                        try {
                          await act(() => api(`/api/rooms/${roomId}/people/${p.id}/filler`,
                            { body: { filler: !(p as any).filler } }),
                            (p as any).filler ? `${p.fullName} ما بقاش سدّ عجز.` : `${p.fullName} بقى سدّ عجز — رغباته مش هتتحقق وهيتوزع آخر واحد يسد العجز.`)
                        } catch { /* toast shown */ } finally { setBusyId('') }
                      }}>
                      {(p as any).filler ? 'سدّ عجز — شيله' : 'سدّ عجز'}</button>
                    <button className="btn small secondary" onClick={() => setCustomTarget(p)}>
                      <Icon name="sliders" size={16} /> قواعد خاصة</button>
                    <button className="btn small secondary" disabled={busyId === p.id}
                      onClick={async () => {
                        setBusyId(p.id)
                        try {
                          const r = await api(`/api/rooms/${roomId}/people/${p.id}/invite`, { body: {} })
                          const url = r.path
                            ? (String(r.path).startsWith('http') ? r.path : location.origin + r.path)
                            : `${location.origin}/invite/${r.token}`
                          setInvites({ ...invites, [p.id]: url })
                          toast(`اتعمل لينك خاص لـ ${p.fullName} — انسخه وابعهوله`)
                          await act(async () => ({}))
                        } catch (e: any) { toast(e.message, 'err') } finally { setBusyId('') }
                      }}>
                      <Icon name="link" size={16} /> {(p as any).hasInvite ? 'لينك خاص جديد' : 'لينك خاص'}</button>
                    {(p as any).hasInvite && <button className="btn small ghost" style={{ color: 'var(--bad)' }}
                      disabled={busyId === p.id} onClick={async () => {
                        if (!confirm(`إلغاء اللينك الخاص بـ ${p.fullName}؟ اللينك اللي معاه هيوقف فورًا.`)) return
                        setBusyId(p.id)
                        try {
                          await act(() => api(`/api/rooms/${roomId}/people/${p.id}/invite`, { method: 'DELETE' }),
                            `اللينك الخاص بـ ${p.fullName} اتلغى.`)
                          const next = { ...invites }; delete next[p.id]; setInvites(next)
                        } catch { /* toast shown */ } finally { setBusyId('') }
                      }}>إلغاء اللينك</button>}
                  </div>
                )}
                {invites[p.id] && (
                  <div className="invite-panel">
                    <p className="section-label" style={{ margin: 0 }}>اللينك الخاص بـ {p.fullName} — ليه هو بس</p>
                    <div className="share-url"><Icon name="link" size={18} /><code>{invites[p.id]}</code></div>
                    <div className="row">
                      <button className="btn small" onClick={() => copyText(invites[p.id])}>
                        <Icon name="copy" size={16} /> انسخ اللينك</button>
                      <button className="btn small secondary"
                        onClick={() => copyText(inviteMessage(p, invites[p.id]))}>
                        <Icon name="message" size={16} /> انسخ رسالة جاهزة للواتساب</button>
                    </div>
                    <p className="small" style={{ margin: 0 }}>التطبيق ما بيبعتش واتساب بنفسه — انسخ الرسالة والصقها له.
                      عمل لينك جديد أو إلغاؤه بيوقف اللينك ده.</p>
                  </div>
                )}
              </div>
              <div className="person-actions">
                {write && sub && <button className="btn small secondary" onClick={() => {
                  if (confirm(`كود جديد لـ ${p.fullName}؟ الكود القديم هيوقف.`))
                    act(() => api(`/api/projects/${state.project.id}/edit-code`, { body: { personId: p.id } }))
                }}>كود تعديل جديد</button>}
                {write && editing !== p.id && <button className="btn small secondary" onClick={() => {
                  setEditing(p.id); setEditForm({ fullName: p.fullName, phone: p.phone ?? '' })
                }}>عدّل</button>}
                {editing === p.id && <>
                  <button className="btn small" disabled={!editForm.fullName.trim()} onClick={() => act(async () => {
                    const r = await api(`/api/rooms/${roomId}/people/${p.id}`, { method: 'PATCH',
                      body: { fullName: editForm.fullName.trim(), phone: editForm.phone.trim() || null } })
                    setEditing(null); return r
                  }, 'بيانات الشخص اتعدّلت.')}>احفظ</button>
                  <button className="btn small secondary" onClick={() => setEditing(null)}>إلغاء</button>
                </>}
                {owner && <button className="btn small danger" onClick={() => {
                  if (confirm(`حذف ${p.fullName} نهائيًا من الغرفة؟ رغباته وتعييناته هتتمسح.`))
                    act(() => api(`/api/rooms/${roomId}/people/${p.id}`, { method: 'DELETE' }), 'الشخص اتحذف.')
                }}>حذف</button>}
              </div>
            </div>
          )
        })}
        {!filtered.length && <div className="empty">
          <div className="empty-ic"><Icon name="search" size={32} /></div>
          <h2>مفيش حد مطابق</h2><p>غيّر البحث أو الفلتر.</p></div>}
        {filtered.length > visible.length &&
          <button className="btn secondary big" onClick={() => setShowAll(true)}>
            ورّيني الكل ({filtered.length})</button>}
        <p className="small">القواعد الخاصة: حصص/استثناءات للطالب ده بس.
          أرقام الموبايل ما بتطلعش في أي ملف بيتنشر.</p>
      </div>
      {owner && people.length === 0 && seeds.length > 0 && <div className="card">
        <h2>ابدأ من جروب جاهز</h2>
        <p className="sub">الغرفة لسه فاضية — اختار جروب وهنحط ناسه كلهم هنا على طول.</p>
        <div className="preset-row">
          {seeds.map((x) => (
            <button key={x.id} type="button" className="preset"
              onClick={() => act(() => api(`/api/rooms/${roomId}/apply-seed`, { body: { seedId: x.id } }),
                `اتحط جروب «${x.name}» (${x.people} شخص) في الغرفة.`)}>
              <b>{x.name}</b><span>{x.people} شخص في القائمة</span></button>
          ))}
        </div>
      </div>}
      {write && <div className="card">
        <h2>استبعاد طلبة نقلوا أو سابوا المكان</h2>
        <p className="sub">المستبعد بيتنقص من عدد طلبة الغرفة والتغطية والبناء، وما يقدرش يسجّل من اللينك.
          تاريخه محفوظ وتقدر ترجّعه أي وقت — ده مش حذف.</p>
        <ExcludePicker
          suggest={async (q) => matchNameQuery(
            people.filter((p) => !p.excluded && p.reviewStatus !== 'merged' && p.reviewStatus !== 'rejected')
              .map((p) => p.fullName), q)}
          excluded={people.filter((p) => p.excluded && p.reviewStatus !== 'rejected' && p.reviewStatus !== 'merged')
            .map((p) => p.fullName)}
          onExclude={(n) => {
            const person = people.find((p) => p.fullName === n)
            if (person) act(async () => {
              const r = await api(`/api/rooms/${roomId}/people/${person.id}`,
                { method: 'PATCH', body: { excluded: true, excludeReason: 'نقل / ساب المكان' } })
              if (r.warning) toast(r.warning, 'warn')
              return r
            }, `${n} اتستبعد — عدد طلبة الغرفة نقص.`)
          }}
          onRestore={(n) => {
            const person = people.find((p) => p.fullName === n)
            if (person) act(() => api(`/api/rooms/${roomId}/people/${person.id}`,
              { method: 'PATCH', body: { excluded: false } }), `${n} رجع للغرفة.`)
          }} />
        {people.filter((p) => p.excluded && p.reviewStatus !== 'rejected' && p.reviewStatus !== 'merged').length > 0 && (
          <div style={{ marginTop: 12 }}>
            <b>المستبعدين</b>
            {people.filter((p) => p.excluded && p.reviewStatus !== 'rejected' && p.reviewStatus !== 'merged').map((p) => (
              <div key={p.id} className="person-row" style={{ opacity: .7 }}>
                <div className="person-main"><b>{p.fullName}</b>{' '}
                  <span className="badge grey">مستبعد</span>
                  <div className="small">{p.excludeReason ?? 'نقل / ساب المكان'}</div></div>
                <div className="person-actions">
                  <button className="btn small secondary" onClick={() =>
                    act(() => api(`/api/rooms/${roomId}/people/${p.id}`,
                      { method: 'PATCH', body: { excluded: false } }), `${p.fullName} رجع للغرفة.`)}>رجّع</button>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>}
      {write && <div className="card">
        <h2>ضيف ناس للقائمة</h2>
        <NamesInput value={names} onChange={setNames} />
        <button className="btn big" style={{ marginTop: 12 }} disabled={!names.length}
          onClick={() => act(async () => {
            const r = await api(`/api/rooms/${roomId}/people`, { body: { names } })
            setNames([]); return r
          }, 'اتضافت الأسماء الجديدة (المكرر اتساب زي ما هو).')}>
          ضيف {names.length || ''} للغرفة</button>
      </div>}
      {customTarget && write && <CustomRulesEditor person={customTarget} cfg={normalizeConfig(data.room.config)}
        onClose={() => setCustomTarget(null)}
        onSave={(body: CustomRules) => act(() =>
          api(`/api/rooms/${roomId}/people/${customTarget.id}/custom`, { method: 'PUT', body }),
          `القواعد الخاصة بـ ${customTarget.fullName} اتحفظت.`)}
        onClear={() => act(() =>
          api(`/api/rooms/${roomId}/people/${customTarget.id}/custom`,
            { method: 'PUT', body: { quotas: {}, exemptions: [], reason: '' } }),
          `${customTarget.fullName} رجع لقواعد الغرفة العامة.`)} />}
      {owner && <div className="card">
        <h2>أدمن الغرفة والمشاهدين</h2>
        <p className="small">{data.admins.map((a: any) => `${a.name} (${a.email}) — ${a.role === 'admin' ? 'أدمن' : 'مشاهد'}`).join(' · ') || 'لسه مفيش حد غيرك.'}
          <br />الشخص يعمل حساب الأول بنفس الإيميل، وبعدين تضيفه هنا. أدمن الغرفة ما يشوفش أي غرفة تانية،
          وتغيير الإعدادات أو النشر منه محتاج موافقتك، وما يقدرش يحذف الغرفة.</p>
        <div className="row">
          <input style={{ maxWidth: 280 }} placeholder="إيميل الحساب" inputMode="email" value={adminEmail}
            onChange={(e) => setAdminEmail(e.target.value)} />
          <select style={{ maxWidth: 170 }} value={adminRole} onChange={(e) => setAdminRole(e.target.value)}>
            <option value="admin">أدمن غرفة</option><option value="viewer">مشاهد</option>
          </select>
          <button className="btn" disabled={!adminEmail.trim()}
            onClick={() => act(() => api(`/api/rooms/${roomId}/admins`, { body: { email: adminEmail, role: adminRole } }), 'اتضاف.')}>ضيف</button>
        </div>
      </div>}
    </>
  )
}

function Rules({ data, roomId, write, act, back }: any) {
  const [cfg, setCfg] = useState<RoomConfig>(() => normalizeConfig(data.room.config))
  const [name, setName] = useState(data.room.name)
  const [deleteOpen, setDeleteOpen] = useState(false)
  const [deleteConfirm, setDeleteConfirm] = useState('')
  useEffect(() => { setCfg(normalizeConfig(data.room.config)); setName(data.room.name) }, [data.room.config, data.room.name])
  const dirty = JSON.stringify(cfg) !== JSON.stringify(normalizeConfig(data.room.config)) || name !== data.room.name
  return (
    <div className="card">
      <h2>إعدادات الغرفة — كلها custom</h2>
      <div className="msg warn">تعديل الإعدادات بيطبق على <b>الشهور الجديدة</b> بس. الشهر الحالي شغال على
        نسخة الإعدادات اللي اتفتح بيها، فمفيش حاجة هتتبهدل في تسجيل شغال.
        {data.role === 'admin' && <> وتغيير الإعدادات منك محتاج موافقة المالك.</>}</div>
      <label>اسم الغرفة</label>
      <input value={name} onChange={(e) => setName(e.target.value)} disabled={!write} />
      <ConfigEditor cfg={cfg} onChange={setCfg} />
      {write && <div className="sticky-actions">
        <button className="btn big" disabled={!dirty || !name.trim()}
          onClick={() => act(() => api(`/api/rooms/${roomId}`, { method: 'PATCH', body: { config: cfg, name: name.trim() } }),
            data.role === 'admin' ? undefined : 'اتحفظت إعدادات الغرفة ✓ هتطبق على الشهر الجاي.')}>
          {dirty ? 'احفظ الإعدادات' : 'مفيش تعديلات لسه'}</button>
        {dirty && <button className="btn secondary big" style={{ marginTop: 8 }}
          onClick={() => { setCfg(normalizeConfig(data.room.config)); setName(data.room.name) }}>
          ارجع لآخر نسخة محفوظة</button>}
      </div>}
      {data.role === 'owner' && <div className="danger-zone">
        <h3 style={{ marginTop: 0 }}>منطقة الخطر</h3>
        <p className="small">الأرشفة بتقفل التسجيل وبتحتفظ بكل حاجة قابلة للتصدير.
          الحذف نهائي: الناس والشهور والرغبات والروسترات كلها بتتمسح.</p>
        <div className="row">
          <button className="btn secondary" onClick={() => act(() => api(`/api/rooms/${roomId}`,
            { method: 'PATCH', body: { status: data.room.status === 'archived' ? 'open' : 'archived' } }),
            data.room.status === 'archived' ? 'الغرفة رجعت من الأرشيف.' : 'الغرفة اتأرشفت والتسجيل اتقفل.')}>
            <Icon name="archive" size={18} />
            {data.room.status === 'archived' ? 'رجّع الغرفة من الأرشيف' : 'أرشف الغرفة'}</button>
          <button className="btn danger" onClick={() => { setDeleteOpen(true); setDeleteConfirm('') }}>
            <Icon name="trash" size={18} /> احذف الغرفة نهائيًا</button>
        </div>
        {deleteOpen && <>
          <div className="scrim" onClick={() => setDeleteOpen(false)} />
          <div className="modal-card" role="alertdialog" aria-label="تأكيد حذف الغرفة">
            <h2>حذف غرفة «{data.room.name}» نهائيًا؟</h2>
            <p className="sub">هيتمسح كل حاجة: الناس، كل الشهور، الرغبات المسجلة،
              والروسترات المبنية. مفيش رجوع بعد الحذف.</p>
            <label>اكتب اسم الغرفة للتأكيد: «{data.room.name}»</label>
            <input value={deleteConfirm} autoFocus placeholder={data.room.name}
              onChange={(e) => setDeleteConfirm(e.target.value)} />
            <div className="action-grid">
              <button className="btn secondary" onClick={() => setDeleteOpen(false)}>إلغاء</button>
              <button className="btn danger" disabled={deleteConfirm.trim() !== data.room.name}
                onClick={() => act(async () => {
                  await api(`/api/rooms/${roomId}`, { method: 'DELETE' })
                  back()
                }, 'الغرفة اتحذفت.')}>
                <Icon name="trash" size={18} /> احذف نهائيًا</button>
            </div>
          </div>
        </>}
      </div>}
    </div>
  )
}

/** Roster/preferences grid. Memoised + precomputed maps: a 46x31 grid used
 *  to re-filter cells/submissions per cell on every render. */
const Grid = memo(function Grid({ state, cells, onCell, showUnavail, lockPinned }: any) {
  const dim = daysInMonthOf(state.project.month)
  const { map, prefMap, submitted, counts, fulMap, people } = useMemo(() => {
    const map = new Map<string, any>(cells.map((c: any) => [`${c.personId}|${c.day}`, c]))
    const prefMap = new Map<string, PrefCell>(state.prefs.map((x: PrefCell) => [`${x.personId}|${x.day}`, x]))
    const submitted = new Set(state.submissions.map((x: any) => x.personId))
    const counts = new Map<string, number>()
    for (const c of cells) if (c.shift)
      counts.set(`${c.personId}|${c.shift}`, (counts.get(`${c.personId}|${c.shift}`) ?? 0) + 1)
    const fulMap = new Map<string, any>(state.fulfilment.map((f: any) => [f.personId, f]))
    const people = state.people.filter((x: Person) => !x.excluded)
    return { map, prefMap, submitted, counts, fulMap, people }
  }, [cells, state.prefs, state.submissions, state.fulfilment, state.people])
  const days = useMemo(() => Array.from({ length: dim }, (_, i) => i + 1), [dim])
  return (
    <div className="scrollx"><table className="rostergrid">
      <thead><tr><th className="name">الاسم</th>
        {days.map((d) =>
          <th key={d}>{d}<br /><span className="small">{WEEKDAYS_AR[weekdayOf(state.project.month, d)].slice(0, 4)}</span></th>)}
        {state.cfg.shiftTypes.map((sh: string) => <th key={sh} title={shiftName(state.cfg, sh)}>{sh}</th>)}<th>%</th></tr></thead>
      <tbody>
        {people.map((p: Person) => {
          const f = fulMap.get(p.id)
          const pinned = !!(p as any).pinned
          const locked = lockPinned && pinned
          return <tr key={p.id} className={pinned ? 'pinned-row' : ''}>
            <td className="name" title={p.fullName}>{p.fullName}
              {p.reviewStatus === 'pending' && <> <UnlistedBadge /></>}
              {p.protected && <span className="badge grey">محمي</span>}
              {pinned && <PinnedBadge />}
              {(p as any).filler && <FillerBadge />}
              {normalizeCustom((p as any).custom) && <CustomBadge />}</td>
            {days.map((d) => {
              const c = map.get(`${p.id}|${d}`)
              const pref = prefMap.get(`${p.id}|${d}`)
              const changed = c?.shift && pref?.shift !== c.shift && submitted.has(p.id) && !(p as any).filler
              return <td key={d}>
                <button disabled={locked}
                  className={'cellbtn' + (changed ? ' changed' : '') + (showUnavail && pref?.unavailable ? ' unavail' : '')
                    + (locked ? ' pinned-cell' : '')}
                  style={c?.shift ? { background: shiftColor(state.cfg, c.shift) + '26', color: shiftColor(state.cfg, c.shift) } : {}}
                  title={locked ? `${p.fullName} مثبّت — أيامه ما بتتعدلش يدويًا. فك التثبيت من تبويب الناس لو عايز تعدّل.`
                    : c?.department ?? (pref?.unavailable ? 'مش متاح' : '')}
                  aria-label={locked ? `${p.fullName} يوم ${d} مثبّت` : undefined}
                  onClick={() => onCell?.(p, d, c)}>
                  {c?.shift ?? (showUnavail && pref?.unavailable ? '✕' : '')}
                </button></td>
            })}
            {state.cfg.shiftTypes.map((sh: string) =>
              <td key={sh}>{counts.get(`${p.id}|${sh}`) ?? 0}</td>)}
            <td className={'band-' + (f?.band ?? 'white')}>{(p as any).filler ? 'سدّ عجز' : f?.pct != null ? Math.round(f.pct) : 'ما سجّلش'}</td>
          </tr>
        })}
      </tbody></table></div>
  )
})

function Prefs({ state, roomId, write, act }: any) {
  const [filter, setFilter] = useState('all')
  const [busy, setBusy] = useState(false)
  const [preview, setPreview] = useState<any>(null) // dry-run import result
  const [pendingCsv, setPendingCsv] = useState('')
  const [pendingName, setPendingName] = useState('')
  const fileRef = useRef<HTMLInputElement>(null)
  const submitted = useMemo(() => new Set(state.submissions.map((x: any) => x.personId)),
    [state.submissions])
  const cells = useMemo(() => state.prefs.filter((x: PrefCell) => x.shift), [state.prefs])
  const demand = (sh: Shift) => cells.filter((x: PrefCell) => x.shift === sh).length
  const gridState = useMemo(() => ({ ...state, people: state.people.filter((p: Person) =>
    filter === 'all' ? true : filter === 'submitted' ? submitted.has(p.id)
      : filter === 'unlisted' ? p.reviewStatus === 'pending'
        : filter === 'not' ? !submitted.has(p.id)
        : state.prefs.some((x: PrefCell) => x.personId === p.id && x.unavailable)) }),
    [state, filter, submitted])
  const base = `/api/rooms/${roomId}/projects/${state.project.id}`

  async function exportCsv() {
    setBusy(true)
    try {
      await downloadAuthed(`${base}/preferences.csv`, `preferences-${state.project.month}.csv`)
      toast('اتنزّل ملف الرغبات CSV — عدّله أو ادّيه لذكاء اصطناعي يحسّنه وبعدين استورده تاني')
    } catch (e: any) { toast(e.message, 'err') } finally { setBusy(false) }
  }
  async function pickFile(file: File) {
    setBusy(true)
    try {
      const csv = await file.text()
      setPendingCsv(csv); setPendingName(file.name)
      try {
        setPreview(await api(`${base}/preferences/import`, { body: { csv, dryRun: true } }))
      } catch (e: any) {
        // Validation failures may come back as 4xx with the same payload.
        if (e.data && (e.data.errors || e.data.diff)) setPreview(e.data)
        else throw e
      }
    } catch (e: any) { toast(e.message, 'err') } finally {
      setBusy(false)
      if (fileRef.current) fileRef.current.value = ''
    }
  }
  async function applyImport() {
    setBusy(true)
    try {
      const r = await act(() => api(`${base}/preferences/import`,
        { body: { csv: pendingCsv, dryRun: false } }),
        'اتطبّق الاستيراد — الرغبات اتحدّثت من ملف CSV.')
      if (r && r.ok === false) { setPreview(r); toast('الملف فيه أخطاء، مفيش حاجة اتطبّقت', 'err'); return }
      setPreview(null); setPendingCsv('')
    } catch (e: any) {
      if (e.data && (e.data.errors || e.data.diff)) setPreview(e.data)
    } finally { setBusy(false) }
  }
  const cellLabel = (v: any) =>
    v == null || v === '' ? 'فاضي' : String(v).toUpperCase() === 'OFF' ? 'مش متاح (OFF)'
      : `${shiftName(state.cfg, String(v))} (${v})`
  const diff: any[] = preview?.diff ?? []
  const errors: any[] = preview?.errors ?? []
  const totalChanges = diff.reduce((n, d) => n + (d.changes?.length ?? 0), 0)

  return (
    <div className="card">
      <div className="card-head">
        <h2>الرغبات زي ما اتسجلت</h2>
        <div className="row">
          <button className="btn small secondary" disabled={busy} onClick={exportCsv}>
            <Icon name="download" size={16} /> تصدير CSV</button>
          {write && <>
            <input ref={fileRef} type="file" accept=".csv,text/csv" hidden
              aria-label="اختيار ملف CSV للاستيراد"
              onChange={(e) => e.target.files?.[0] && pickFile(e.target.files[0])} />
            <button className="btn small" disabled={busy} onClick={() => fileRef.current?.click()}>
              <Icon name="upload" size={16} /> {busy ? 'بنراجع الملف…' : 'استيراد CSV'}</button>
          </>}
        </div>
      </div>
      <p className="sub">سجّل {submitted.size} من {state.people.filter((p: Person) => !p.excluded).length} ·
        {state.cfg.shiftTypes.map((sh: string) => `طلبات ${shiftName(state.cfg, sh)} ${demand(sh)}`).join(' · ')} ·
        ✕ = مش متاح. دوس على خلية عشان تعدّل رغبة الشخص (أدمن).</p>
      <details className="help" style={{ margin: '0 0 14px' }}>
        <summary>إزاي أعدّل الرغبات بملف CSV (أو أديه لذكاء اصطناعي)؟</summary>
        <ol>
          <li>دوس «تصدير CSV» — هينزل ملف فيه سطر لكل طالب وأعمدة <code dir="ltr">day_01</code> لحد آخر يوم في الشهر،
            وفي أوله سطور تعليمات بتبدأ بـ <code dir="ltr">#</code> سيبها زي ما هي.</li>
          <li>عدّل الملف بنفسك في Excel، أو ادّيه لأي ذكاء اصطناعي وقوله يحسّن توزيع الرغبات
            عشان نسبة التحقيق تعلى، وبعدين خد الملف المعدّل واستورده من «استيراد CSV».</li>
          <li><b>ما تغيّرش عمود <code dir="ltr">student_code</code> أبدًا</b> — هو اللي بيربط كل سطر بصاحبه.
            وما تضيفش أو تحذفش أعمدة الأيام. أعمدة <code dir="ltr">listed/excluded/pinned/filler/custom_quotas</code>
            للعرض بس — تعديلها من التطبيق، وصفوف المثبّتين (<code dir="ltr">pinned=1</code>) مقفولة:
            أي تغيير فيها بيرفض الاستيراد كله.</li>
          <li>قيمة كل يوم واحدة من: {state.cfg.shiftTypes.map((sh: string) =>
            `${sh} = ${shiftName(state.cfg, sh)}`).join('، ')}، أو <code dir="ltr">OFF</code> = مش متاح،
            أو فاضية = مفيش رغبة في اليوم ده.</li>
          <li>قبل ما أي حاجة تتطبّق، هنوريك معاينة: كل طالب هيتغيّر في إيه بالظبط، وأي أخطاء في الملف سطر سطر.
            إنت اللي بتأكد التطبيق.</li>
        </ol>
        <div className="scrollx"><table dir="ltr" style={{ minWidth: 520 }}>
          <thead><tr><th>student_code</th><th>student_name</th><th>day_01</th><th>day_02</th><th>day_03</th><th>…</th></tr></thead>
          <tbody><tr><td>K-001</td><td>مثال</td>
            <td>{state.cfg.shiftTypes[0] ?? 'M'}</td><td>OFF</td><td></td><td>…</td></tr></tbody>
        </table></div>
      </details>
      <div className="row" style={{ marginBottom: 10 }}>
        <select style={{ maxWidth: 220 }} value={filter} onChange={(e) => setFilter(e.target.value)}>
          <option value="all">الكل</option><option value="submitted">سجّل بس</option>
          <option value="unlisted">مش في القائمة</option>
          <option value="not">ما سجّلش</option><option value="off">عنده مش متاح</option>
        </select>
      </div>
      <Grid state={gridState} cells={cells} showUnavail
        onCell={write ? async (p: Person, d: number) => {
          const cur = state.prefs.find((x: PrefCell) => x.personId === p.id && x.day === d)
          const order: Array<Shift | 'off' | null> = [...state.cfg.shiftTypes, 'off', null]
          const curVal = cur?.unavailable ? 'off' : (cur?.shift ?? null)
          const nextVal = order[(order.indexOf(curVal as any) + 1) % order.length]
          const entries = state.prefs.filter((x: PrefCell) => x.personId === p.id && x.day !== d)
            .map((x: PrefCell) => ({ day: x.day, shift: x.shift ?? undefined, unavailable: !!x.unavailable }))
          if (nextVal === 'off') entries.push({ day: d, unavailable: true })
          else if (nextVal) entries.push({ day: d, shift: nextVal })
          await act(() => api(`/api/projects/${state.project.id}/preferences`, { body: { personId: p.id, entries } })).catch(() => {})
        } : undefined} />

      {preview && <>
        <div className="scrim" onClick={() => !busy && setPreview(null)} />
        <div className="modal-card wide" role="dialog" aria-modal="true" aria-label="معاينة استيراد CSV">
          <div className="card-head">
            <h2>معاينة الاستيراد{pendingName ? ` — ${pendingName}` : ''}</h2>
            <button className="btn small secondary" disabled={busy}
              onClick={() => setPreview(null)}>إغلاق</button>
          </div>
          {errors.length > 0
            ? <div className="msg err">فيه {errors.length} خطأ في الملف — صلّحهم واستورد تاني.
                مفيش حاجة هتتطبّق طول ما فيه أخطاء.</div>
            : totalChanges > 0
              ? <div className="msg ok">الملف سليم. هيتغيّر {totalChanges} يوم عند {diff.length} طالب.
                  راجع التغييرات تحت وبعدين أكّد التطبيق.</div>
              : <div className="msg warn">الملف سليم بس مفيش أي تغيير عن الرغبات الحالية.</div>}
          {errors.length > 0 && (
            <div className="scrollx" style={{ marginBottom: 14 }}><table>
              <thead><tr><th>السطر</th><th>الكود</th><th>الخطأ</th></tr></thead>
              <tbody>{errors.map((e: any, i: number) => (
                <tr key={i}><td>{e.row ?? '—'}</td>
                  <td dir="ltr" style={{ textAlign: 'right' }}>{e.code ?? '—'}</td>
                  <td>{e.message ?? String(e)}</td></tr>
              ))}</tbody></table></div>
          )}
          {diff.filter((d) => d.changes?.length).map((d: any, i: number) => (
            <div key={d.code ?? i} className="diff-block">
              <b>{d.name ?? d.code}</b>{' '}
              <span className="small" dir="ltr">{d.code}</span>{' '}
              <span className="badge grey">{d.changes.length} تغيير</span>
              <div className="chip-row" style={{ margin: '8px 0 0' }}>
                {d.changes.map((c: any, j: number) => (
                  <span key={j} className="diff-chip">يوم {c.day}: {cellLabel(c.from)} ← {cellLabel(c.to)}</span>
                ))}
              </div>
            </div>
          ))}
          <div className="action-grid" style={{ marginTop: 16 }}>
            <button className="btn" disabled={busy || errors.length > 0 || totalChanges === 0}
              onClick={applyImport}>
              <Icon name="check" size={18} /> {busy ? 'بنطبّق…' : `أكّد وطبّق ${totalChanges} تغيير`}</button>
            <button className="btn secondary" disabled={busy}
              onClick={() => setPreview(null)}>إلغاء — ما تطبّقش حاجة</button>
          </div>
        </div>
      </>}
    </div>
  )
}

const INTEGRITY_STATUS: Record<string, { label: string; cls: string; icon: string }> = {
  pass: { label: 'سليم — جاهز للنشر', cls: 'ok', icon: 'shield' },
  ok: { label: 'سليم — جاهز للنشر', cls: 'ok', icon: 'shield' },
  warnings: { label: 'فيه تحذيرات — راجعها قبل النشر', cls: 'warn', icon: 'alert' },
  warning: { label: 'فيه تحذيرات — راجعها قبل النشر', cls: 'warn', icon: 'alert' },
  blocking: { label: 'فيه مشاكل مانعة — ما تنشرش دلوقتي', cls: 'bad', icon: 'alert' },
  blocked: { label: 'فيه مشاكل مانعة — ما تنشرش دلوقتي', cls: 'bad', icon: 'alert' },
  fail: { label: 'فيه مشاكل مانعة — ما تنشرش دلوقتي', cls: 'bad', icon: 'alert' },
}
const BASIS_AR: Record<string, string> = {
  assignments: 'على الروستر المبني الحالي', assignment: 'على الروستر المبني الحالي',
  preferences: 'على الرغبات المسجلة (لسه ما اتبناش روستر)', prefs: 'على الرغبات المسجلة',
  draft: 'على مسودة الروستر', published: 'على الروستر المنشور',
}
const SEVERITY_AR: Record<string, string> = {
  blocking: 'مانعة', block: 'مانعة', error: 'مانعة', critical: 'مانعة',
  warning: 'تحذيرات', warn: 'تحذيرات', info: 'ملاحظات',
}
const ISSUE_TYPE_AR: Record<string, string> = {
  coverage_under: 'تغطية ناقصة', coverage_over: 'تغطية زايدة',
  quota_deficit: 'حصة ناقصة', quota_excess: 'حصة زايدة',
  hard_rule: 'قاعدة صلبة', pinned_conflict: 'تعارض تثبيت',
  excluded_assigned: 'مستبعد ومتعيّن', pending_unlisted: 'مش في القائمة',
  unassigned: 'من غير شيفتات',
}
const severityRank = (sev: string) =>
  ['blocking', 'block', 'error', 'critical'].includes(sev) ? 0
    : ['warning', 'warn'].includes(sev) ? 1 : 2

/** Normalise per-shift / per-person fulfilment of unknown exact shape
 *  (array of rows, or object keyed by shift/person) into row arrays. */
function fulfilmentRows(raw: any, keyField: string): any[] {
  if (Array.isArray(raw)) return raw
  if (raw && typeof raw === 'object')
    return Object.entries(raw).map(([k, v]: [string, any]) =>
      typeof v === 'number' ? { [keyField]: k, pct: v } : { [keyField]: k, ...(v ?? {}) })
  return []
}

const IntegrityPanel = memo(function IntegrityPanel(
  { state, roomId, write, act, onStatus }: any) {
  const [data, setData] = useState<any>(null)
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(true)
  const [applying, setApplying] = useState<string>('')
  const [showAllPeople, setShowAllPeople] = useState(false)
  const base = `/api/rooms/${roomId}/projects/${state.project.id}/integrity`

  const check = useCallback(async () => {
    setLoading(true); setError('')
    try {
      const r = await api(base)
      setData(r); onStatus?.(r.status)
    } catch (e: any) { setError(e.message); onStatus?.(null) }
    finally { setLoading(false) }
  }, [base])
  // Re-check whenever the roster version changes (build / manual edit / apply).
  useEffect(() => { check() }, [check, state.project.version])

  const status = INTEGRITY_STATUS[String(data?.status ?? '').toLowerCase()]
  const issues: any[] = data?.issues ?? []
  const grouped = useMemo(() => {
    const m = new Map<string, any[]>()
    for (const i of issues) {
      const sev = String(i.severity ?? 'info').toLowerCase()
      if (!m.has(sev)) m.set(sev, [])
      m.get(sev)!.push(i)
    }
    return [...m.entries()].sort((a, b) => severityRank(a[0]) - severityRank(b[0]))
  }, [issues])
  const ful = data?.fulfilment ?? {}
  const perShift = fulfilmentRows(ful.perShift, 'shift')
  const perPerson = fulfilmentRows(ful.perPerson, 'personId')
  const nameOf = (row: any) => row.name ?? row.fullName ??
    state.people.find((p: Person) => p.id === row.personId)?.fullName ?? row.code ?? row.personId ?? ''
  const suggestions: any[] = data?.suggestions ?? []

  async function applySuggestion(sug: any) {
    if (!confirm(`تطبيق الاقتراح ده؟\n\n${sug.description ?? ''}\n\nهيتغيّر الروستر الحالي، وتقدر تعيد البناء من الرغبات أي وقت.`)) return
    setApplying(String(sug.id ?? sug.description))
    try {
      await act(() => api(`${base}/apply`, { body: { suggestion: sug } }),
        'اتطبّق الاقتراح — بنعيد فحص السلامة.')
      await check()
    } catch { /* toast shown by act */ } finally { setApplying('') }
  }

  return (
    <div className={'integrity-panel ' + (status?.cls ?? '')}>
      <div className="card-head" style={{ marginBottom: 8 }}>
        <h2 style={{ margin: 0 }}><Icon name="shield" size={20} /> فحص سلامة الروستر</h2>
        <button className="btn small secondary" disabled={loading} onClick={check}>
          <Icon name="refresh" size={16} /> {loading ? 'بنفحص…' : 'أعد الفحص'}</button>
      </div>
      {loading && !data && <><div className="skeleton" /><div className="skeleton" style={{ width: '70%' }} /></>}
      {error && <div className="msg err">فحص السلامة ما اشتغلش: {error}
        <br /><button className="btn small secondary" style={{ marginTop: 8 }} onClick={check}>جرّب تاني</button></div>}
      {data && <>
        <div className={'integrity-status ' + (status?.cls ?? 'warn')} role="status">
          <Icon name={status?.icon ?? 'alert'} size={26} />
          <div className="grow">
            <b>{status?.label ?? `حالة الفحص: ${data.status}`}</b>
            <div className="small">
              الفحص {BASIS_AR[String(data.basis ?? '').toLowerCase()] ?? (data.basis ? `(${data.basis})` : '')}
              {' '}· {issues.length} ملاحظة
              {ful.overallPct != null && <> · نسبة التحقيق العامة <b>{ful.overallPct}%</b></>}
            </div>
          </div>
          {ful.overallPct != null && <div className="integrity-pct">{ful.overallPct}%</div>}
        </div>
        {ful.overallPct != null &&
          <div className="progress" style={{ margin: '12px 0' }}>
            <i style={{ width: Math.min(100, Math.max(0, ful.overallPct)) + '%' }} /></div>}

        {grouped.map(([sev, list]) => (
          <div key={sev} className="issue-group">
            <h3 style={{ margin: '14px 0 6px' }}>
              <span className={'badge ' + (severityRank(sev) === 0 ? 'bad' : severityRank(sev) === 1 ? 'warn' : 'grey')}>
                {SEVERITY_AR[sev] ?? sev} ({list.length})</span></h3>
            <ul className="issue-list">
              {list.map((i: any, idx: number) => (
                <li key={idx}>
                  {i.type && <span className="badge grey">{ISSUE_TYPE_AR[i.type] ?? i.type}</span>}{' '}
                  {i.code && <span className="badge grey" dir="ltr">{i.code}</span>}{' '}
                  {i.message ?? i.description ?? String(i)}
                  {(i.personName || i.name) && <> — <b>{i.personName ?? i.name}</b></>}
                  {i.day != null && <> · يوم {i.day}</>}
                </li>
              ))}
            </ul>
          </div>
        ))}
        {!issues.length && <p className="msg ok">مفيش أي ملاحظات — التغطية والحصص والقواعد كلها سليمة.</p>}

        {perShift.length > 0 && <>
          <h3>نسبة التحقيق لكل شيفت</h3>
          <div className="shift-ful-grid">
            {perShift.map((r: any, i: number) => {
              const code = r.shift ?? r.shiftId ?? r.code ?? ''
              return <div key={code || i} className="legend-card">
                <b><span className="shift-dot" style={{ background: shiftColor(state.cfg, code) }} />
                  {shiftName(state.cfg, code)}</b>
                <div className="integrity-pct small-pct">{r.pct != null ? r.pct + '%' : '—'}</div>
                {(r.matched != null || r.requested != null) &&
                  <span className="small">{r.matched ?? '—'} من {r.requested ?? '—'} طلب اتحقق</span>}
                {r.pct != null && <div className="bar" style={{ marginTop: 6 }}>
                  <i className={bandOf(r.pct, state.cfg.bands)} style={{ width: Math.min(100, r.pct) + '%' }} /></div>}
              </div>
            })}
          </div>
        </>}

        {perPerson.length > 0 && <>
          <h3>نسبة التحقيق لكل طالب</h3>
          <div className="scrollx"><table>
            <thead><tr><th>الطالب</th><th>طلب</th><th>اتحقق</th><th>النسبة</th><th></th></tr></thead>
            <tbody>
              {(showAllPeople ? perPerson : perPerson.slice(0, 60)).map((r: any, i: number) => {
                const band = r.band ?? bandOf(r.pct ?? null, state.cfg.bands)
                return <tr key={r.personId ?? r.code ?? i}>
                  <td>{nameOf(r)}</td><td>{r.requested ?? '—'}</td><td>{r.matched ?? '—'}</td>
                  <td className={'band-' + band}>{r.filler ? 'سدّ عجز' : r.pct != null ? r.pct + '%' : 'ما سجّلش'}</td>
                  <td style={{ minWidth: 110 }}><div className="bar">
                    <i className={band} style={{ width: Math.min(100, r.pct ?? 0) + '%' }} /></div></td>
                </tr>
              })}
            </tbody></table></div>
          {!showAllPeople && perPerson.length > 60 &&
            <button className="btn secondary big" style={{ marginTop: 10 }}
              onClick={() => setShowAllPeople(true)}>ورّيني الكل ({perPerson.length})</button>}
        </>}

        {suggestions.length > 0 && <>
          <h3><Icon name="wand" size={18} /> اقتراحات إصلاح</h3>
          {suggestions.map((sug: any, i: number) => (
            <div key={sug.id ?? i} className="suggestion">
              <div className="grow">
                <b>{sug.description ?? sug.title ?? 'اقتراح'}</b>
                {(sug.preview ?? sug.impact ?? sug.details) &&
                  <div className="small">{typeof (sug.preview ?? sug.impact ?? sug.details) === 'string'
                    ? (sug.preview ?? sug.impact ?? sug.details)
                    : JSON.stringify(sug.preview ?? sug.impact ?? sug.details)}</div>}
                {!Array.isArray(sug.changes) && sug.day != null &&
                  <div className="chip-row" style={{ margin: '8px 0 0' }}>
                    <span className="diff-chip">يوم {sug.day}: {sug.fromShift ? shiftName(state.cfg, sug.fromShift) : 'فاضي'}
                      {' '}← {sug.toShift ? shiftName(state.cfg, sug.toShift) : 'فاضي'}
                      {sug.otherPersonId && <> · وتبديل مع طالب تاني: {sug.otherFromShift ? shiftName(state.cfg, sug.otherFromShift) : 'فاضي'}
                        {' '}← {sug.otherToShift ? shiftName(state.cfg, sug.otherToShift) : 'فاضي'}</>}
                    </span>
                    {sug.improvement != null &&
                      <span className="diff-chip">تحسين {sug.improvement}</span>}
                  </div>}
                {Array.isArray(sug.changes) && sug.changes.length > 0 &&
                  <div className="chip-row" style={{ margin: '8px 0 0' }}>
                    {sug.changes.map((c: any, j: number) => (
                      <span key={j} className="diff-chip">
                        {c.name ?? c.personName ?? ''}{c.day != null ? ` يوم ${c.day}` : ''}:
                        {' '}{c.from ?? 'فاضي'} ← {c.to ?? 'فاضي'}</span>
                    ))}
                  </div>}
              </div>
              {write && <button className="btn small" disabled={!!applying}
                onClick={() => applySuggestion(sug)}>
                {applying === String(sug.id ?? sug.description) ? 'بنطبّق…' : 'طبّق الاقتراح'}</button>}
            </div>
          ))}
        </>}
      </>}
    </div>
  )
})

function Builder({ state, roomId, write, owner, act }: any) {
  const [includeUnlisted, setIncludeUnlisted] = useState(false)
  const [integrityStatus, setIntegrityStatus] = useState<string | null>(null)
  const pending = state.unlistedPending ?? []
  const pinnedPeople = state.people.filter((p: any) => p.pinned && !p.excluded)
  const cov = coverage(state.assignments, state.cfg, state.project.month)
  const ful = state.fulfilment.filter((f: any) => f.pct != null)
  const expected = ful.length ? Math.round(ful.reduce((s: number, f: any) => s + f.matched, 0) /
    Math.max(1, ful.reduce((s: number, f: any) => s + f.requested, 0)) * 100) : null
  const blockingIntegrity = ['blocking', 'blocked', 'fail']
    .includes(String(integrityStatus ?? '').toLowerCase())
  async function build(force = false, confirmOpen = false) {
    try {
      await act(() => api(`/api/projects/${state.project.id}/build`,
        { body: { force, confirmOpen, includeUnlisted } }),
        'اتّبنى الروستر. راجع فحص السلامة والمخالفات والتغطية تحت.')
    } catch (e: any) {
      if (e.data?.error === 'intake_open' && confirm(e.message + '\n\nابني على اللي موجود؟')) build(force, true)
      else if (e.data?.error === 'infeasible' && confirm(e.message + '\n\nتبني برضه على قد ما يقدر؟')) build(true, confirmOpen)
    }
  }
  return (
    <div className="card">
      <div className="row spread">
        <h2>البناء — النسخة v{state.project.version}</h2>
        {write && <div className="row">
          <button className="btn" onClick={() => build()}>ابني من الرغبات</button>
          {state.project.status !== 'published' && (blockingIntegrity && owner
            ? <button className="btn danger"
                title="النشر رغم المشاكل المانعة — هيتسجل في السجل بالمشاكل"
                onClick={() => {
                  if (confirm('فيه مشاكل مانعة في فحص السلامة. تنشر بالقوة؟ النشر القسري هيتسجل في السجل بالمشاكل دي.'))
                    act(() => api(`/api/projects/${state.project.id}/status`,
                      { body: { status: 'published', force: true } }), 'اتنشر بالقوة واتسجل في السجل.')
                }}>انشر بالقوة — مشاكل مانعة</button>
            : <button className={'btn ' + (blockingIntegrity ? 'danger' : 'secondary')}
                disabled={blockingIntegrity}
                title={blockingIntegrity ? 'فيه مشاكل مانعة في فحص السلامة — صلّحها الأول (المالك بس يقدر ينشر بالقوة)' : undefined}
                onClick={() => act(() => api(`/api/projects/${state.project.id}/status`, { body: { status: 'published' } }), 'اتنشر.')}>
                {blockingIntegrity ? 'النشر مقفول — مشاكل مانعة' : 'انشر'}</button>)}
        </div>}
      </div>
      {blockingIntegrity && state.project.status !== 'published' &&
        <div className="msg err">فحص السلامة لقى مشاكل مانعة.
          صلّحها من الاقتراحات أو التعديل اليدوي تحت وبعدين أعد الفحص
          {owner ? ' — أو انشر بالقوة وهيتسجل في السجل.' : ' — النشر مقفول لحد ما تتصلّح (المالك بس يقدر ينشر بالقوة).'}</div>}
      <IntegrityPanel state={state} roomId={roomId} write={write} act={act}
        onStatus={setIntegrityStatus} />
      <p className="sub"><b>{state.violations.length} مخالفة</b> · {cov.filter((c) => c.state !== 'in').length} يوم/شيفت بره النطاق
        {expected != null && <> · نسبة تحقيق متوقعة {expected}%</>} · الخلية بإطار أحمر = اتغيّرت عن الرغبة.
        دوس على خلية لتغييرها يدويًا (القواعد الصلبة بتتراجع مع كل تعديل وبيتسجل في السجل).</p>
      {pinnedPeople.length > 0 && (
        <div className="msg warn"><Icon name="pin" size={16} /> مثبّت ({pinnedPeople.length}):
          {' '}{pinnedPeople.map((p: Person) => p.fullName).join('، ')}.
          أيامهم مقفولة في الجدول وما بتتعدلش يدويًا ولا في البناء —
          فك التثبيت من تبويب «الناس» لو عايز تغيّرهم.</div>
      )}
      <div className={'msg ' + (state.feasibility.ok ? 'ok' : 'err')}>{state.feasibility.lines.join('\n')}</div>
      {pending.length > 0 && (
        <div className="review-panel" style={{ marginBottom: 16 }}>
          <b>{pending.length} سجّل من بره القائمة</b>
          <span className="small"> — {pending.map((u: any) => u.name).join('، ')}.
            الافتراضي: <b>مش هيخشوا البناء</b> لحد ما تعتمدهم من فوق أو من تبويب الناس.</span>
          <label className="check" style={{ marginBottom: 0 }}>
            <input type="checkbox" checked={includeUnlisted}
              onChange={(e) => setIncludeUnlisted(e.target.checked)} />
            ضمّنهم في البناء ده رغم إنهم لسه مش معتمدين (هيبانوا مميّزين في الجدول)</label>
        </div>
      )}
      {(state.cfg.shiftTypes as Shift[]).map((sh) => (
        <div key={sh}><h3>تغطية {shiftName(state.cfg, sh)}</h3><div className="covbar">
          {cov.filter((c) => c.shift === sh).map((c) => (
            <div key={c.day} className={'covday ' + (c.state === 'in' ? '' : c.state)}>{c.day}<br /><b>{c.count}</b><br />{c.min}–{c.max}</div>
          ))}</div></div>
      ))}
      <Grid state={state} cells={state.assignments} showUnavail lockPinned
        onCell={write ? async (p: Person, d: number, c: AssignCell | undefined) => {
          if ((p as any).pinned) {
            toast(`${p.fullName} مثبّت — أيامه ما بتتعدلش يدويًا. فك التثبيت من تبويب الناس الأول.`, 'warn')
            return
          }
          const order: Array<Shift | null> = [...state.cfg.shiftTypes, null]
          const nextVal = order[(order.indexOf(c?.shift ?? null) + 1) % order.length]
          const assignments = state.assignments.filter((a: AssignCell) => !(a.personId === p.id && a.day === d))
          if (nextVal) assignments.push({ personId: p.id, day: d, shift: nextVal, department: c?.department ?? null })
          try {
            await act(() => api(`/api/projects/${state.project.id}/assignments`, { body: { assignments, baseVersion: state.project.version } }))
          } catch (e: any) {
            if (String(e.message).includes('مقفول') && confirm(e.message + '\n\nتأكد التعديل؟'))
              await act(() => api(`/api/projects/${state.project.id}/assignments`, { body: { assignments, confirmFirstDay: true } })).catch(() => {})
          }
        } : undefined} />
      {state.cfg.rotation && <p className="small">الروتيشن: الأقسام بتتوزع بعد الشيفتات حسب حصص الغرفة
        ({Object.entries(state.cfg.rotation.quotaPerPerson).map(([d, n]) => `${d} ${n}`).join(' / ')})،
        وباينة في ملف xlsx شيت الأقسام وعلى الخلية لما تقف عليها.</p>}
    </div>
  )
}

function Violations({ state, owner, act }: any) {
  const [reason, setReason] = useState('')
  const nameOf = (id?: string) => state.people.find((p: Person) => p.id === id)?.fullName ?? ''
  return (
    <div className="card">
      <h2>المخالفات ({state.violations.length})</h2>
      {!state.violations.length && <div className="msg ok">مفيش مخالفات. كل يوم جوه النطاق وكل شخص على حصته.</div>}
      <div className="scrollx"><table>
        <thead><tr><th>الكود</th><th>الشخص</th><th>اليوم</th><th>المخالفة</th><th></th></tr></thead>
        <tbody>{state.violations.map((v: any, i: number) => (
          <tr key={i}><td><span className="badge bad">{v.code}</span></td><td>{nameOf(v.personId)}</td>
            <td>{v.day ?? '—'}</td><td>{v.message}</td>
            <td>{owner && <button className="btn small secondary" onClick={() => {
              if (!reason.trim()) { alert('اكتب سبب الاستثناء الأول تحت.'); return }
              act(() => api(`/api/projects/${state.project.id}/exceptions`,
                { body: { ruleCode: v.code, personId: v.personId, day: v.day, reason } }), 'اتسجل الاستثناء بالسبب.')
            }}>استثناء</button>}</td></tr>
        ))}</tbody></table></div>
      {owner && <><label>سبب الاستثناء (مطلوب وبيتسجل)</label>
        <input value={reason} onChange={(e) => setReason(e.target.value)} placeholder="عيد ميلادها / الفريق كله مسافر / …" /></>}
      <h3>استثناءات الشهر ({state.exceptions.length})</h3>
      <p className="small">{state.exceptions.map((x: any) => `${x.rule_code}: ${x.reason} (${x.actor_id})`).join(' · ') || 'مفيش.'}
        <br />قاعدة بتجمع استثناءات كتير = قاعدة محتاجة تتغيّر.</p>
    </div>
  )
}

function Exports({ state, roomId, roomName, write, owner, act }: any) {
  const [doctorBusy, setDoctorBusy] = useState(false)
  const [diff, setDiff] = useState<any>(null)
  const [violations, setViolations] = useState<any[]>([])
  const [reason, setReason] = useState('')
  const [pendingFile, setPendingFile] = useState<string>('')
  async function downloadXlsx() {
    const res = await fetch(`/api/projects/${state.project.id}/export.xlsx`,
      { headers: { authorization: 'Bearer ' + token() } })
    if (!res.ok) { alert('التصدير فشل'); return }
    download(`roster-${state.project.month}.xlsx`, await res.blob())
    await act(async () => ({}), 'اتصدّر ملف xlsx برقم نسخة جديد.')
  }
  async function downloadDoctor() {
    setDoctorBusy(true)
    try {
      // Lazy: the XLSX writer only downloads when someone exports.
      const mod = await import('./doctor-xlsx.ts')
      const byPerson = new Map<string, Array<{ day: number; shift: string; custom?: boolean }>>()
      for (const a of state.assignments) {
        if (!byPerson.has(a.personId)) byPerson.set(a.personId, [])
        byPerson.get(a.personId)!.push({ day: a.day, shift: a.shift, custom: a.source === 'manual' })
      }
      mod.downloadDoctorXlsx({
        roomName: roomName ?? 'الروستر',
        month: state.project.month,
        version: state.project.version,
        generatedLabel: new Date().toISOString().slice(0, 10),
        daysInMonth: daysInMonthOf(state.project.month),
        shiftTypes: state.cfg.shifts ?? state.cfg.shiftTypes,
        people: state.people.map((p: any) => ({
          code: p.code, name: p.fullName, excluded: p.excluded, reviewStatus: p.reviewStatus,
          pinned: !!p.pinned,
          custom: normalizeCustom(p.custom) ? 'قواعد خاصة' : undefined,
          assignments: byPerson.get(p.id) ?? [],
        })),
      })
      toast('اتنزّل ملف Excel للدكتور — الروستر النهائي وكشف الأسماء')
    } catch (e: any) {
      // Fallback: server-side doctor.xlsx if the client module fails.
      try {
        await downloadAuthed(`/api/rooms/${roomId}/projects/${state.project.id}/doctor.xlsx`,
          `roster-doctor-${state.project.month}.xlsx`)
        toast('اتنزّل ملف Excel للدكتور')
      } catch { toast('تصدير ملف الدكتور فشل: ' + e.message, 'err') }
    } finally { setDoctorBusy(false) }
  }
  async function openPdf(kind: string) {
    const res = await fetch(`/api/projects/${state.project.id}/pdf?kind=${kind}`,
      { headers: { authorization: 'Bearer ' + token() } })
    const html = await res.text()
    const w = window.open('', '_blank')
    if (w) { w.document.write(html); w.document.close(); setTimeout(() => w.print(), 600) }
  }
  async function importFile(file: File, exceptionReason?: string) {
    const buf = new Uint8Array(await file.arrayBuffer())
    let b64 = ''
    for (let i = 0; i < buf.length; i += 32768) b64 += String.fromCharCode(...buf.subarray(i, i + 32768))
    b64 = btoa(b64)
    setPendingFile(b64)
    try {
      const r = await act(() => api(`/api/projects/${state.project.id}/import`,
        { body: { xlsxBase64: b64, exceptionReason } }))
      setDiff(r.diff); setViolations(r.violations ?? [])
    } catch (e: any) {
      setViolations(e.data?.violations ?? []); setDiff(e.data?.diff ?? null)
    }
  }
  return (
    <div className="card">
      <h2>تصدير واستيراد — النسخة الحالية v{state.project.version}</h2>
      <p className="sub">كل تصدير برقم نسخة واسم الغرفة والشهر في أول سطر. أرقام الموبايل ما بتطلعش في أي ملف.</p>
      <div className="row">
        <button className="btn" onClick={downloadXlsx}>نزّل xlsx (5 شيتات)</button>
        <button className="btn secondary" disabled={doctorBusy} onClick={downloadDoctor}>
          <Icon name="file" size={18} /> {doctorBusy ? 'بنجهّز الملف…' : 'Excel للدكتور'}</button>
        <button className="btn secondary" onClick={() => openPdf('day-by-day')}>PDF يوم بيوم</button>
        <button className="btn secondary" onClick={() => openPdf('fulfilment')}>PDF نسبة التحقيق</button>
        <button className="btn secondary" onClick={() => openPdf('before-after')}>PDF قبل وبعد</button>
      </div>
      <p className="small">الـ PDF بيفتح صفحة جاهزة للطباعة (عشان العربي يطلع مظبوط) — اختار «حفظ كـ PDF».
        «Excel للدكتور» هو النسخة الرسمية للتوقيع: الروستر النهائي ملوّن + كشف أسماء،
        والمثبّت باين بإطار تقيل وملاحظة.</p>
      {write && <>
        <h3>استيراد ملف راجع من Excel</h3>
        <label className="file-btn">
          <input type="file" accept=".xlsx" hidden onChange={(e) => e.target.files?.[0] && importFile(e.target.files[0])} />
          اختار ملف xlsx الراجع من Excel
        </label>
        {violations.length > 0 && <>
          <div className="msg err">{violations.length} مخالفة في الملف. مفيش حاجة اتحفظت.</div>
          <ul>{violations.slice(0, 40).map((v: any, i: number) => <li key={i}><b>{v.code}</b> {v.message}</li>)}</ul>
          {owner && <div className="row">
            <input style={{ maxWidth: 360 }} placeholder="سبب الاستثناء المكتوب" value={reason} onChange={(e) => setReason(e.target.value)} />
            <button className="btn secondary" disabled={!reason.trim() || !pendingFile} onClick={async () => {
              const bytes = Uint8Array.from(atob(pendingFile), (c) => c.charCodeAt(0))
              await importFile(new File([bytes as any], 'import.xlsx'), reason)
            }}>وافق على استثناء واحفظ</button>
          </div>}
        </>}
        {diff && <div className="msg ok">الفرق: {diff.cells} خانة اتغيّرت عند {diff.people.length} شخص
          {diff.biggest && ` — أكبر تغيير: ${state.people.find((p: Person) => p.id === diff.biggest.personId)?.fullName ?? ''} (${diff.biggest.cells} أيام)`}.</div>}
      </>}
      <h3>سجل التصدير والاستيراد</h3>
      <p className="small">{state.exports.map((x: any) => `${x.kind} v${x.version} — ${String(x.created_at).slice(0, 16).replace('T', ' ')}`).join(' · ') || 'لسه مفيش.'}</p>
    </div>
  )
}

function Messages({ state }: any) {
  const [msgs, setMsgs] = useState<Array<{ personId: string; name: string; message: string }>>([])
  const [csv, setCsv] = useState('')
  const [q, setQ] = useState('')
  const [showAll, setShowAll] = useState(false)
  useEffect(() => {
    api(`/api/projects/${state.project.id}/messages`).then((r) => { setMsgs(r.messages); setCsv(r.csv) }).catch(() => {})
  }, [state.project.id, state.project.version])
  return (
    <div className="card">
      <h2>رسالة لكل شخص</h2>
      <p className="sub">النص جاهز للنسخ وانت اللي تبعت. <b>التطبيق ما بيبعتش واتساب بنفسه أبدًا.</b></p>
      <div className="row">
        <button className="btn secondary" onClick={() => copyText(msgs.map((m) => m.message).join('\n\n———\n\n'))}>انسخ الكل</button>
        <button className="btn secondary" onClick={() => download(`messages-${state.project.month}.csv`, csv, 'text/csv;charset=utf-8')}>نزّل CSV</button>
      </div>
      <input placeholder="دوّر باسم الشخص…" value={q} style={{ marginTop: 14 }}
        onChange={(e) => setQ(e.target.value)} />
      {msgs.filter((m) => !q.trim() || m.name.includes(q.trim()))
        .slice(0, showAll ? undefined : 20).map((m) => (
        <div key={m.personId} style={{ marginTop: 16 }}>
          <div className="row spread"><b>{m.name}</b>
            <button className="btn small" onClick={() => copyText(m.message)}>انسخ الرسالة</button></div>
          <textarea className="msgtext" readOnly value={m.message} />
        </div>
      ))}
      {!msgs.length && <div className="empty"><div className="empty-ic"><Icon name="message" size={32} /></div>
          <h2>لسه مفيش رسايل</h2><p>ابني الروستر الأول وهتلاقي رسالة جاهزة لكل شخص.</p></div>}
      {!showAll && msgs.length > 20 && !q &&
        <button className="btn secondary big" style={{ marginTop: 14 }} onClick={() => setShowAll(true)}>
          ورّيني كل الرسايل ({msgs.length})</button>}
    </div>
  )
}

function Audit({ data, state }: any) {
  return (
    <div className="card scrollx">
      <h2>سجل التعديلات</h2>
      <table><thead><tr><th>إمتى</th><th>مين</th><th>عمل إيه</th><th>على إيه</th></tr></thead>
        <tbody>{(data.audit ?? []).map((a: any) => (
          <tr key={a.id}><td>{String(a.created_at).slice(0, 16).replace('T', ' ')}</td>
            <td>{a.actor}</td><td dir="ltr" style={{ textAlign: 'right' }}>{a.action}</td><td>{a.target}</td></tr>
        ))}</tbody></table>
      {state && <p className="small">استثناءات الشهر: {state.exceptions.length} · تصديرات: {state.exports.length}</p>}
    </div>
  )
}
