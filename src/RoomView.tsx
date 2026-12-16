import { useEffect, useMemo, useState } from 'react'
import { api, copyText, download, token, toast } from './api.ts'
import { ConfigEditor, NamesInput } from './ConfigEditor.tsx'
import { shareLink } from './App.tsx'
import { statusAr } from './App.tsx'
import {
  WEEKDAYS_AR, weekdayOf, daysInMonthOf, coverage, normalizeConfig, shiftName, shiftColor,
} from './domain.ts'
import type { RoomConfig, Person, PrefCell, AssignCell } from './domain.ts'
import type { Shift } from './rules.ts'

const TABS = [
  ['dashboard', 'الداشبورد', '🏠'], ['analytics', 'التحليلات', '📊'], ['people', 'الناس', '👥'],
  ['rules', 'الإعدادات', '⚙️'], ['prefs', 'الرغبات', '✍️'], ['builder', 'البناء', '🧩'],
  ['violations', 'مخالفات', '⚠️'], ['exports', 'تصدير', '📁'], ['messages', 'الرسايل', '💬'], ['audit', 'السجل', '🧾'],
] as const

export default function RoomView({ roomId, account, back, theme, toggleTheme }: { roomId: string; account: any; back: () => void; theme?: string; toggleTheme?: () => void }) {
  const [data, setData] = useState<any>(null)
  const [projectId, setProjectId] = useState<string>('')
  const [state, setState] = useState<any>(null)
  const [tab, setTab] = useState<string>('dashboard')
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

  return (
    <main className="wrap">
      <div className="row spread">
        <div>
          <div className="row"><button className="btn small secondary" onClick={back}>← كل الغرف</button>
          {toggleTheme && <button className="icon-btn" onClick={toggleTheme} aria-label="الوضع الليلي">{theme === 'dark' ? '☀️' : '🌙'}</button>}</div>
          <h1 style={{ marginTop: 10 }}>{room.name}</h1>
          <p className="sub">دورك: {data.role === 'owner' ? 'المالك' : data.role === 'admin' ? 'أدمن الغرفة' : 'مشاهد'}
            {room.shareState !== 'open' && <> · <b style={{ color: 'var(--warn)' }}>اللينك مقفول</b></>}</p>
          <div className="share-box">
            <code dir="ltr">{shareUrl}</code>
            <button className="btn small" onClick={() => shareLink(shareUrl, room.name)}>شارك في واتساب</button>
            <button className="btn small secondary" onClick={() => copyText(shareUrl)}>انسخ</button>
            {write && <button className="btn small secondary" onClick={() => {
              if (confirm('لينك جديد هيوقف القديم فورًا. متأكد؟'))
                act(() => api(`/api/rooms/${roomId}/share/regenerate`, { body: {} }), 'اتعمل لينك جديد، القديم وقف.')
            }}>لينك جديد</button>}
            {write && <button className="btn small secondary" onClick={() => act(() => api(`/api/rooms/${roomId}`, {
              method: 'PATCH', body: { shareState: room.shareState === 'open' ? 'closed' : 'open' } }),
              room.shareState === 'open' ? 'اللينك اتقفل.' : 'اللينك اتفتح.')}>
              {room.shareState === 'open' ? 'اقفل اللينك' : 'افتح اللينك'}</button>}
          </div>
        </div>
        <div>
          <label>الشهر (المشروع)</label>
          <div className="row">
            <select value={projectId} onChange={(e) => setProjectId(e.target.value)} style={{ width: 220 }}>
              {!data.projects.length && <option value="">لسه مفيش شهر</option>}
              {data.projects.map((p: any) => <option key={p.id} value={p.id}>{p.name} — {statusAr(p.status)} v{p.version}</option>)}
            </select>
            {write && <>
              <input type="month" value={month} onChange={(e) => { setMonth(e.target.value); localStorage.setItem('roster_month_' + roomId, e.target.value) }} style={{ width: 170 }} />
              <button className="btn small" onClick={() => act(async () => {
                const r = await api(`/api/rooms/${roomId}/projects`, { body: { month } })
                setProjectId(r.id); return r
              }, 'اتفتح شهر جديد والتسجيل شغال على اللينك.')}>شهر جديد</button>
            </>}
          </div>
        </div>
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

      <div className="tabs">
        {TABS.map(([k, label, ic]) => (
          <button key={k} className={'tab' + (tab === k ? ' on' : '')} onClick={() => setTab(k)}>
            {ic} {label}{k === 'violations' && state ? ` (${state.violations.length})` : ''}
          </button>
        ))}
      </div>
      <nav className="bottomnav" aria-label="أقسام الغرفة">
        {TABS.map(([k, label, ic]) => (
          <button key={k} className={tab === k ? 'on' : ''} onClick={() => { setTab(k); scrollTo({ top: 0, behavior: 'smooth' }) }}>
            <span className="ic">{ic}</span>{label}{k === 'violations' && state && state.violations.length ? ` (${state.violations.length})` : ''}
          </button>
        ))}
      </nav>

      {!state && tab !== 'people' && tab !== 'rules' &&
        <div className="card">اعمل شهر جديد من فوق عشان التسجيل والبناء يشتغلوا.</div>}
      {state && tab === 'dashboard' && <Dashboard state={state} data={data} write={write} act={act} setTab={setTab} />}
      {state && tab === 'analytics' && <Analytics state={state} data={data} />}
      {tab === 'people' && <People data={data} state={state} roomId={roomId} write={write} owner={data.role === 'owner'} act={act} />}
      {tab === 'rules' && <Rules data={data} roomId={roomId} write={write} act={act} />}
      {state && tab === 'prefs' && <Prefs state={state} write={write} act={act} />}
      {state && tab === 'builder' && <Builder state={state} write={write} act={act} refresh={refresh} />}
      {state && tab === 'violations' && <Violations state={state} owner={data.role === 'owner'} act={act} />}
      {state && tab === 'exports' && <Exports state={state} write={write} owner={data.role === 'owner'} act={act} />}
      {state && tab === 'messages' && <Messages state={state} />}
      {tab === 'audit' && <Audit data={data} state={state} />}
    </main>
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
          ? <>{notSubmitted.map((p: Person) => <span key={p.id} className="name-chip">{p.fullName}</span>)}
              <div style={{ marginTop: 10 }}><button className="btn small secondary"
                onClick={() => copyText(notSubmitted.map((p: Person) => p.fullName).join('\n'))}>
                انسخ الأسماء عشان تذكّرهم</button></div></>
          : <p>الكل سجّل 🎉</p>}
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
            return <tr key={f.personId}><td>{p?.fullName}</td><td>{f.requested}</td><td>{f.matched}</td>
              <td className={'band-' + f.band}>{f.pct != null ? f.pct + '%' : 'ما سجّلش'}</td>
              <td style={{ minWidth: 120 }}><div className="bar"><i className={f.band} style={{ width: (f.pct ?? 0) + '%' }} /></div></td></tr>
          })}</tbody></table>
      </div>
    </>
  )
}

function People({ data, state, roomId, write, owner, act }: any) {
  const [names, setNames] = useState<Array<{ name: string; phone?: string }>>([])
  const [adminEmail, setAdminEmail] = useState('')
  const [adminRole, setAdminRole] = useState('admin')
  const [q, setQ] = useState('')
  const [showAll, setShowAll] = useState(false)
  const [editing, setEditing] = useState<string | null>(null)
  const [editForm, setEditForm] = useState({ fullName: '', phone: '' })
  const people: Person[] = data.people
  const filtered = people.filter((p) => !q.trim() || p.fullName.includes(q.trim()) || (p.phone ?? '').includes(q.trim()))
  const visible = showAll ? filtered : filtered.slice(0, 60)
  return (
    <>
      <div className="card">
        <div className="row spread"><h2>الناس ({people.length})</h2>
          <input placeholder="دوّر باسم أو رقم…" value={q} style={{ maxWidth: 280 }}
            onChange={(e) => setQ(e.target.value)} /></div>
        <div className="scrollx"><table>
          <thead><tr><th>الكود</th><th>الاسم بالثلاثي</th><th>الموبايل</th><th>محمي</th><th>زي (mirror)</th><th>مستبعد</th><th>كود التعديل</th><th></th></tr></thead>
          <tbody>{visible.map((p) => (
            <tr key={p.id} style={p.excluded ? { opacity: .5 } : {}}>
              <td>{p.code}</td>
              <td>{editing === p.id
                ? <input value={editForm.fullName} style={{ minWidth: 170 }}
                    onChange={(e) => setEditForm({ ...editForm, fullName: e.target.value })} />
                : <b>{p.fullName}</b>}</td>
              <td dir="ltr">{editing === p.id
                ? <input value={editForm.phone} inputMode="tel" style={{ minWidth: 130 }}
                    onChange={(e) => setEditForm({ ...editForm, phone: e.target.value })} />
                : (p.phone ?? '—')}</td>
              <td>{write ? <input type="checkbox" style={{ width: 22, height: 22, minHeight: 22 }} checked={!!p.protected}
                onChange={(e) => act(() => api(`/api/rooms/${roomId}/people/${p.id}`, { method: 'PATCH', body: { protected: e.target.checked } }))} />
                : (p.protected ? 'أيوه' : 'لأ')}</td>
              <td>{write ? <select value={p.mirrorOf ?? ''} style={{ width: 170, minHeight: 44 }}
                onChange={(e) => act(() => api(`/api/rooms/${roomId}/people/${p.id}`, { method: 'PATCH', body: { mirrorOf: e.target.value || null } }))}>
                <option value="">—</option>
                {people.filter((x) => x.id !== p.id).map((x) => <option key={x.id} value={x.id}>{x.fullName}</option>)}
              </select> : (people.find((x) => x.id === p.mirrorOf)?.fullName ?? '—')}</td>
              <td>{write ? <input type="checkbox" style={{ width: 22, height: 22, minHeight: 22 }} checked={!!p.excluded}
                onChange={(e) => act(() => api(`/api/rooms/${roomId}/people/${p.id}`, { method: 'PATCH', body: { excluded: e.target.checked } }))} />
                : (p.excluded ? 'أيوه' : 'لأ')}</td>
              <td>{(() => {
                const sub = state?.submissions?.find((s: any) => s.personId === p.id)
                if (!state) return <span className="small">افتح شهر</span>
                if (!sub) return <span className="small">لسه ما سجّلش</span>
                return <span className="row" style={{ gap: 6 }}>
                  <code dir="ltr">{sub.editCode ?? 'قديم — اعمل جديد'}</code>
                  {write && <button className="btn small secondary" onClick={() => {
                    if (confirm(`كود جديد لـ ${p.fullName}؟ الكود القديم هيوقف.`))
                      act(() => api(`/api/projects/${state.project.id}/edit-code`, { body: { personId: p.id } }))
                  }}>كود جديد</button>}
                </span>
              })()}</td>
              <td><div className="row">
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
              </div></td>
            </tr>))}</tbody></table></div>
        {!filtered.length && <div className="empty"><span className="big">🔍</span>مفيش حد مطابق للبحث ده.</div>}
        {filtered.length > visible.length &&
          <button className="btn secondary big" onClick={() => setShowAll(true)}>
            ورّيني الكل ({filtered.length})</button>}
        <p className="small">المحمي: البناء ما يغيّرش رغبته أبدًا. المستبعد: ما يرجعش للروستر تلقائيًا.
          أرقام الموبايل ما بتطلعش في أي ملف بيتنشر.</p>
      </div>
      {write && <div className="card">
        <h2>ضيف ناس</h2>
        <NamesInput value={names} onChange={setNames} />
        <button className="btn big" style={{ marginTop: 12 }} disabled={!names.length}
          onClick={() => act(async () => {
            const r = await api(`/api/rooms/${roomId}/people`, { body: { names } })
            setNames([]); return r
          }, 'اتضافت الأسماء الجديدة (المكرر اتساب زي ما هو).')}>
          ضيف {names.length || ''} للغرفة</button>
      </div>}
      {owner && <div className="card">
        <h2>أدمن الغرفة والمشاهدين</h2>
        <p className="small">{data.admins.map((a: any) => `${a.name} (${a.email}) — ${a.role === 'admin' ? 'أدمن' : 'مشاهد'}`).join(' · ') || 'لسه مفيش حد غيرك.'}
          <br />الشخص يعمل حساب الأول بنفس الإيميل، وبعدين تضيفه هنا. أدمن الغرفة ما يشوفش أي غرفة تانية،
          وتغيير الإعدادات أو النشر منه محتاج موافقتك.</p>
        <div className="row">
          <input style={{ maxWidth: 280 }} placeholder="إيميل الحساب" inputMode="email" value={adminEmail}
            onChange={(e) => setAdminEmail(e.target.value)} />
          <select style={{ maxWidth: 160 }} value={adminRole} onChange={(e) => setAdminRole(e.target.value)}>
            <option value="admin">أدمن غرفة</option><option value="viewer">مشاهد</option>
          </select>
          <button className="btn" disabled={!adminEmail.trim()}
            onClick={() => act(() => api(`/api/rooms/${roomId}/admins`, { body: { email: adminEmail, role: adminRole } }), 'اتضاف.')}>ضيف</button>
        </div>
      </div>}
    </>
  )
}


function Rules({ data, roomId, write, act }: any) {
  const [cfg, setCfg] = useState<RoomConfig>(() => normalizeConfig(data.room.config))
  const [name, setName] = useState(data.room.name)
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
      {data.role === 'owner' && <div className="row" style={{ marginTop: 18 }}>
        <button className="btn secondary" onClick={() => act(() => api(`/api/rooms/${roomId}`, { method: 'PATCH', body: { status: data.room.status === 'archived' ? 'open' : 'archived' } }))}>
          {data.room.status === 'archived' ? 'رجّع الغرفة من الأرشيف' : 'أرشف الغرفة (التسجيل يقفل وكل حاجة تفضل قابلة للتصدير)'}</button>
        <button className="btn danger" onClick={() => { if (confirm('حذف الغرفة بكل بياناتها نهائيًا؟')) act(async () => {
          await api(`/api/rooms/${roomId}`, { method: 'DELETE' }); location.reload()
        }) }}>احذف الغرفة</button>
      </div>}
    </div>
  )
}


function Grid({ state, cells, onCell, showUnavail }: any) {
  const dim = daysInMonthOf(state.project.month)
  const map = new Map<string, any>(cells.map((c: any) => [`${c.personId}|${c.day}`, c]))
  const prefMap = new Map<string, PrefCell>(state.prefs.map((p: PrefCell) => [`${p.personId}|${p.day}`, p]))
  return (
    <div className="scrollx"><table className="rostergrid">
      <thead><tr><th className="name">الاسم</th>
        {Array.from({ length: dim }, (_, i) => i + 1).map((d) =>
          <th key={d}>{d}<br /><span className="small">{WEEKDAYS_AR[weekdayOf(state.project.month, d)].slice(0, 4)}</span></th>)}
        {state.cfg.shiftTypes.map((s: string) => <th key={s} title={shiftName(state.cfg, s)}>{s}</th>)}<th>%</th></tr></thead>
      <tbody>
        {state.people.filter((p: Person) => !p.excluded).map((p: Person) => {
          const mine = cells.filter((c: any) => c.personId === p.id && c.shift)
          const f = state.fulfilment.find((x: any) => x.personId === p.id)
          return <tr key={p.id}><td className="name">{p.fullName}{p.protected ? ' 🔒' : ''}</td>
            {Array.from({ length: dim }, (_, i) => i + 1).map((d) => {
              const c = map.get(`${p.id}|${d}`)
              const pref = prefMap.get(`${p.id}|${d}`)
              const changed = c?.shift && pref?.shift !== c.shift && state.submissions.some((s: any) => s.personId === p.id)
              return <td key={d}>
                <button className={'cellbtn' + (changed ? ' changed' : '') + (showUnavail && pref?.unavailable ? ' unavail' : '')}
                  style={c?.shift ? { background: shiftColor(state.cfg, c.shift) + '26', color: shiftColor(state.cfg, c.shift) } : {}}
                  title={c?.department ?? (pref?.unavailable ? 'مش متاح' : '')}
                  onClick={() => onCell?.(p, d, c)}>
                  {c?.shift ?? (showUnavail && pref?.unavailable ? '✕' : '')}
                </button></td>
            })}
{state.cfg.shiftTypes.map((s: string) =>
              <td key={s}>{mine.filter((c: any) => c.shift === s).length}</td>)}
            <td className={'band-' + (f?.band ?? 'white')}>{f?.pct != null ? Math.round(f.pct) : 'ما سجّلش'}</td>
          </tr>
        })}
      </tbody></table></div>
  )
}

function Prefs({ state, write, act }: any) {
  const [filter, setFilter] = useState('all')
  const submitted = new Set(state.submissions.map((s: any) => s.personId))
  const cells = state.prefs.filter((p: PrefCell) => p.shift)
  const demand = (s: Shift) => cells.filter((p: PrefCell) => p.shift === s).length
  return (
    <div className="card">
      <h2>الرغبات زي ما اتسجلت</h2>
      <p className="sub">سجّل {submitted.size} من {state.people.filter((p: Person) => !p.excluded).length} ·
        {state.cfg.shiftTypes.map((s: string) => `طلبات ${shiftName(state.cfg, s)} ${demand(s)}`).join(' · ')} ·
        ✕ = مش متاح. دوس على خلية عشان تعدّل رغبة الشخص (أدمن).</p>
      <div className="row" style={{ marginBottom: 10 }}>
        <select style={{ maxWidth: 220 }} value={filter} onChange={(e) => setFilter(e.target.value)}>
          <option value="all">الكل</option><option value="submitted">سجّل بس</option>
          <option value="not">ما سجّلش</option><option value="off">عنده مش متاح</option>
        </select>
      </div>
      <Grid state={{ ...state, people: state.people.filter((p: Person) =>
        filter === 'all' ? true : filter === 'submitted' ? submitted.has(p.id)
          : filter === 'not' ? !submitted.has(p.id)
            : state.prefs.some((x: PrefCell) => x.personId === p.id && x.unavailable)) }}
        cells={cells} showUnavail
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
    </div>
  )
}

function Builder({ state, write, act }: any) {
  const cov = coverage(state.assignments, state.cfg, state.project.month)
  const ful = state.fulfilment.filter((f: any) => f.pct != null)
  const expected = ful.length ? Math.round(ful.reduce((s: number, f: any) => s + f.matched, 0) /
    Math.max(1, ful.reduce((s: number, f: any) => s + f.requested, 0)) * 100) : null
  async function build(force = false, confirmOpen = false) {
    try {
      await act(() => api(`/api/projects/${state.project.id}/build`, { body: { force, confirmOpen } }),
        'اتّبنى الروستر. راجع المخالفات والتغطية تحت.')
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
          {state.project.status !== 'published' &&
            <button className="btn secondary" onClick={() => act(() => api(`/api/projects/${state.project.id}/status`, { body: { status: 'published' } }), 'اتنشر.')}>انشر</button>}
        </div>}
      </div>
      <p className="sub"><b>{state.violations.length} مخالفة</b> · {cov.filter((c) => c.state !== 'in').length} يوم/شيفت بره النطاق
        {expected != null && <> · نسبة تحقيق متوقعة {expected}%</>} · الخلية بإطار أحمر = اتغيّرت عن الرغبة.
        دوس على خلية لتغييرها يدويًا (القواعد الصلبة بتتراجع مع كل تعديل وبيتسجل في السجل).</p>
      <div className={'msg ' + (state.feasibility.ok ? 'ok' : 'err')}>{state.feasibility.lines.join('\n')}</div>
      {(state.cfg.shiftTypes as Shift[]).map((s) => (
        <div key={s}><h3>تغطية {shiftName(state.cfg, s)}</h3><div className="covbar">
          {cov.filter((c) => c.shift === s).map((c) => (
            <div key={c.day} className={'covday ' + (c.state === 'in' ? '' : c.state)}>{c.day}<br /><b>{c.count}</b><br />{c.min}–{c.max}</div>
          ))}</div></div>
      ))}
      <Grid state={state} cells={state.assignments} showUnavail
        onCell={write ? async (p: Person, d: number, c: AssignCell | undefined) => {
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

function Exports({ state, write, owner, act }: any) {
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
        <button className="btn secondary" onClick={() => openPdf('day-by-day')}>PDF يوم بيوم</button>
        <button className="btn secondary" onClick={() => openPdf('fulfilment')}>PDF نسبة التحقيق</button>
        <button className="btn secondary" onClick={() => openPdf('before-after')}>PDF قبل وبعد</button>
      </div>
      <p className="small">الـ PDF بيفتح صفحة جاهزة للطباعة (عشان العربي يطلع مظبوط) — اختار «حفظ كـ PDF».</p>
      {write && <>
        <h3>استيراد ملف راجع من Excel</h3>
        <label className="file-btn">
          <input type="file" accept=".xlsx" hidden onChange={(e) => e.target.files?.[0] && importFile(e.target.files[0])} />
          📁 اختار ملف xlsx الراجع من Excel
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
      {!msgs.length && <div className="empty"><span className="big">💬</span>لسه مفيش روستر مبني — ابنيه الأول وهتلاقي رسالة جاهزة لكل شخص.</div>}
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
