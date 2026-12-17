import { Suspense, lazy, useEffect, useMemo, useState } from 'react'
import { api, copyText, toast } from './api.ts'
// Lazy: students on /r/… or /invite/… never download the admin workspace
// (and vice versa) — keeps the phone first-load small.
const PublicIntake = lazy(() => import('./PublicIntake.tsx'))
const RoomView = lazy(() => import('./RoomView.tsx'))
import { ConfigEditor, NamesInput } from './ConfigEditor.tsx'
import ExcludePicker from './ExcludePicker.tsx'
import { Icon, ThemeIcon, LogoMark } from './icons.tsx'
import {
  defaultConfig, maternityKioskConfig, normalizeConfig, validateConfig, wizardConfig,
} from './domain.ts'
import type { RoomConfig } from './domain.ts'

export const statusAr = (s: string) =>
  ({ draft: 'مسودة', intake_open: 'التسجيل مفتوح', intake_closed: 'التسجيل مقفول', published: 'منشور' } as any)[s] ?? s

export function Toasts() {
  const [items, setItems] = useState<Array<{ id: number; message: string; kind: string }>>([])
  useEffect(() => {
    const h = (e: any) => {
      const t = e.detail
      setItems((x) => [...x.slice(-3), t])
      setTimeout(() => setItems((x) => x.filter((i) => i.id !== t.id)), 4200)
    }
    window.addEventListener('roster-toast', h)
    return () => window.removeEventListener('roster-toast', h)
  }, [])
  return <div className="toasts" aria-live="polite">
    {items.map((t) => <div key={t.id} className={'toast ' + (t.kind === 'ok' ? '' : t.kind)}>{t.message}</div>)}
  </div>
}

export function useTheme() {
  const [theme, setTheme] = useState(() => localStorage.getItem('roster_theme') ??
    (matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light'))
  useEffect(() => {
    document.documentElement.dataset.theme = theme
    localStorage.setItem('roster_theme', theme)
    document.querySelector('meta[name="theme-color"]')
      ?.setAttribute('content', theme === 'dark' ? '#0b1110' : '#0b7a55')
  }, [theme])
  return { theme, toggle: () => setTheme(theme === 'dark' ? 'light' : 'dark') }
}

export async function shareLink(url: string, title: string) {
  if ((navigator as any).share) {
    try { await (navigator as any).share({ title, url, text: `سجّل رغبتك في روستر ${title} من اللينك ده:` }); return }
    catch { return }
  }
  await copyText(url)
}

const PageFallback = () => (
  <main className="wrap narrow"><div className="card">
    <div className="skeleton" style={{ height: 34, width: '55%' }} />
    <div className="skeleton" /><div className="skeleton" style={{ width: '75%' }} />
    <p className="small">بنحمّل…</p></div></main>
)

export default function App() {
  const path = location.pathname
  const { theme, toggle } = useTheme()
  return <>
    <Toasts />
    <Suspense fallback={<PageFallback />}>
      {path.startsWith('/invite/')
        ? <PublicIntake inviteToken={decodeURIComponent(path.slice('/invite/'.length))}
            theme={theme} toggleTheme={toggle} />
        : path.startsWith('/r/')
          ? <PublicIntake shareToken={decodeURIComponent(path.slice(3))} theme={theme} toggleTheme={toggle} />
          : <Admin theme={theme} toggleTheme={toggle} />}
    </Suspense>
  </>
}

function Admin({ theme, toggleTheme }: { theme: string; toggleTheme: () => void }) {
  const [account, setAccount] = useState<any>(null)
  const [rooms, setRooms] = useState<any[]>([])
  const [loading, setLoading] = useState(!!localStorage.getItem('roster_token'))
  const [openRoom, setOpenRoom] = useState<string | null>(() => localStorage.getItem('roster_last_room'))
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [form, setForm] = useState({ name: '', email: '', password: '' })
  const [mode, setMode] = useState<'login' | 'signup'>('login')
  const [showCreate, setShowCreate] = useState(false)
  const [query, setQuery] = useState('')
  const [sort, setSort] = useState<'recent' | 'name' | 'people'>('recent')
  const [deleteTarget, setDeleteTarget] = useState<any>(null)
  const [deleteConfirm, setDeleteConfirm] = useState('')

  async function load() {
    const me = await api('/api/auth/me')
    setAccount(me.account)
    const r = await api('/api/rooms')
    setRooms(r.rooms)
    if (openRoom && !r.rooms.some((x: any) => x.id === openRoom)) setOpenRoom(null)
  }
  useEffect(() => {
    if (localStorage.getItem('roster_token'))
      load().catch(() => { localStorage.removeItem('roster_token'); setOpenRoom(null) })
        .finally(() => setLoading(false))
  }, [])
  useEffect(() => {
    if (openRoom) localStorage.setItem('roster_last_room', openRoom)
    else localStorage.removeItem('roster_last_room')
  }, [openRoom])

  async function auth() {
    setError(''); setBusy(true)
    try {
      const r = await api(`/api/auth/${mode}`, { body: form })
      localStorage.setItem('roster_token', r.token)
      await load()
      toast(mode === 'signup' ? 'أهلًا بيك، حسابك اتعمل' : 'أهلًا بيك')
    } catch (e: any) { setError(e.message) } finally { setBusy(false) }
  }

  const visibleRooms = useMemo(() => {
    const q = query.trim()
    const list = rooms.filter((r) => !q || r.name.includes(q))
    return [...list].sort((a, b) =>
      sort === 'name' ? a.name.localeCompare(b.name, 'ar')
        : sort === 'people' ? b.people - a.people
          : String(b.createdAt).localeCompare(String(a.createdAt)))
  }, [rooms, query, sort])

  if (loading) return <main className="wrap narrow">
    <div className="card"><div className="skeleton" style={{ height: 34, width: '55%' }} />
      <div className="skeleton" /><div className="skeleton" style={{ width: '75%' }} /></div></main>

  if (!account) return (
    <main className="wrap narrow">
      <div className="hero">
        <div className="logo"><LogoMark />
          <div><h1 style={{ margin: 0 }}>Roster Manager</h1>
            <p className="sub" style={{ margin: 0 }}>روستر الشيفتات من غير وجع دماغ</p></div></div>
        <button className="icon-btn" onClick={toggleTheme} aria-label="الوضع الليلي">
          <ThemeIcon theme={theme} /></button>
      </div>
      <div className="card">
        <div className="segmented" role="tablist" aria-label="دخول أو حساب جديد">
          <button className={mode === 'login' ? 'on' : ''} onClick={() => { setMode('login'); setError('') }}>سجّل دخول</button>
          <button className={mode === 'signup' ? 'on' : ''} onClick={() => { setMode('signup'); setError('') }}>حساب جديد</button>
        </div>
        <p className="sub" style={{ marginTop: 16 }}>
          لينك لكل غرفة، القواعد بتتفرض جوه الفورم، والبناء والنشر من مكان واحد.
          أول حساب بيتعمل هو حساب المالك.</p>
        {error && <div className="msg err">{error}</div>}
        <form onSubmit={(e) => { e.preventDefault(); auth() }}>
          {mode === 'signup' && <><label>الاسم</label>
            <input value={form.name} autoComplete="name" placeholder="اسمك"
              onChange={(e) => setForm({ ...form, name: e.target.value })} /></>}
          <label>الإيميل</label>
          <input value={form.email} inputMode="email" autoComplete="email" placeholder="you@example.com"
            onChange={(e) => setForm({ ...form, email: e.target.value })} />
          <label>كلمة السر</label>
          <input type="password" value={form.password}
            autoComplete={mode === 'login' ? 'current-password' : 'new-password'}
            placeholder={mode === 'signup' ? '8 حروف على الأقل' : '••••••••'}
            onChange={(e) => setForm({ ...form, password: e.target.value })} />
          <button className="btn big" style={{ marginTop: 20 }} disabled={busy}>
            {busy ? 'ثواني…' : mode === 'login' ? 'سجّل دخول' : 'اعمل حسابي وابدأ'}</button>
        </form>
      </div>
      <details className="help"><summary>إزاي بيشتغل؟</summary>
        <ol>
          <li>اعمل غرفة بالويزارد: اسم، أسماء الناس، وكام مورنينج/لونج/نايت لكل شخص — وبس.</li>
          <li>افتح شهر وابعت لينك الغرفة في جروب الواتساب.</li>
          <li>كل واحد يختار أيامه من موبايله، والقواعد بتتمنع الغلط جوه الفورم. اللي اسمه مش في القائمة يقدر يسجّل برضه ويبان عندك مميّز.</li>
          <li>ابني الروستر بضغطة، راجع، انشر، وابعت لكل واحد رسالته جاهزة للنسخ.</li>
        </ol></details>
    </main>
  )

  if (openRoom) return <RoomView roomId={openRoom} account={account} theme={theme} toggleTheme={toggleTheme}
    back={() => { setOpenRoom(null); load() }} />

  const totalPeople = rooms.reduce((s, r) => s + r.people, 0)
  const pendingTotal = rooms.reduce((s, r) => s + (r.unlistedPending ?? 0), 0)
  return (
    <main className="wrap">
      <div className="hero">
        <div className="logo"><LogoMark />
          <div><h1 style={{ margin: 0 }}>غرف الروستر</h1>
            <p className="sub" style={{ margin: 0 }}>أهلًا {account.name} ({account.role === 'owner' ? 'المالك' : 'أدمن'}) ·
              {' '}{rooms.length} غرفة · {totalPeople} شخص
              {pendingTotal > 0 && <> · <b style={{ color: 'var(--warn)' }}>{pendingTotal} سجّل من بره القائمة ومحتاج مراجعة</b></>}
            </p></div></div>
        <div className="row">
          <button className="icon-btn" onClick={toggleTheme} aria-label="الوضع الليلي"><ThemeIcon theme={theme} /></button>
          <button className="btn secondary" onClick={async () => {
            await api('/api/auth/logout', { body: {} }).catch(() => {})
            localStorage.removeItem('roster_token'); setAccount(null); setOpenRoom(null)
          }}><Icon name="logout" size={19} /> خروج</button>
        </div>
      </div>
      {error && <div className="msg err">{error}</div>}

      {showCreate && <CreateWizard rooms={rooms}
        onCancel={() => setShowCreate(false)}
        onCreated={async (id: string) => { setShowCreate(false); await load(); setOpenRoom(id) }} />}

      {!showCreate && !rooms.length && (
        <div className="card empty">
          <div className="empty-ic"><Icon name="calendar" size={36} /></div>
          <h2>لسه مفيش غرف — يلا نعمل أول واحدة</h2>
          <p>غرفة = مجموعة شيفتات واحدة (زي كشك الولادة). الويزارد هياخد منك دقيقة:
            اسم، أسماء الناس، وكام مورنينج ولونج ونايت لكل شخص — وبس، وكل حاجة تتظبط لوحدها.</p>
          <button className="btn big" style={{ maxWidth: 380, margin: '16px auto 0' }}
            onClick={() => setShowCreate(true)}><Icon name="plus" size={20} /> اعمل أول غرفة</button>
        </div>
      )}

      {!showCreate && !!rooms.length && <>
        <div className="toolbar">
          <div className="search">
            <Icon name="search" size={20} />
            <input placeholder="دوّر على غرفة…" value={query} aria-label="بحث عن غرفة"
              onChange={(e) => setQuery(e.target.value)} />
          </div>
          <select value={sort} aria-label="ترتيب الغرف" onChange={(e) => setSort(e.target.value as any)}>
            <option value="recent">الأحدث الأول</option>
            <option value="name">بالاسم</option>
            <option value="people">بعدد الناس</option>
          </select>
          <button className="btn" onClick={() => setShowCreate(true)}>
            <Icon name="plus" size={20} /> غرفة جديدة</button>
        </div>
        {!visibleRooms.length && <div className="card empty">
          <div className="empty-ic"><Icon name="search" size={34} /></div>
          <h2>مفيش غرفة بالاسم ده</h2><p>جرّب كلمة تانية أو امسح البحث.</p>
        </div>}
        <div className="room-grid">
          {visibleRooms.map((r) => {
            const pct = r.people ? Math.min(100, Math.round((r.submitted / r.people) * 100)) : 0
            return (
              <div key={r.id} className="room-card">
                <div className="row spread">
                  <h2>{r.name}</h2>
                  {r.status === 'archived' ? <span className="badge warn">مؤرشفة</span>
                    : r.project ? <span className="badge">{statusAr(r.project.status)}</span>
                      : <span className="badge grey">لسه مفيش شهر</span>}
                </div>
                <div className="row" style={{ gap: 6 }}>
                  {(r.config?.shifts ?? []).map((s: any) => (
                    <span key={s.code} className="badge grey">
                      <span className="shift-dot" style={{ background: s.color, width: 10, height: 10 }} />
                      {s.name} {s.quota} · {s.start}–{s.end}
                    </span>
                  ))}
                  {r.unlistedPending > 0 &&
                    <span className="badge unlisted">{r.unlistedPending} مش في القائمة — راجعهم</span>}
                </div>
                <div className="small">
                  {r.people} شخص في القائمة
                  {r.project && <> · شهر {r.project.month} · نسخة v{r.project.version}
                    {r.outOfRange > 0 && <> · <b style={{ color: 'var(--warn)' }}>{r.outOfRange} يوم/شيفت بره النطاق</b></>}</>}
                </div>
                {r.project && <>
                  <div className="row spread small"><span>سجّل رغبته</span><b>{r.submitted} ({pct}%)</b></div>
                  <div className="progress"><i style={{ width: pct + '%' }} /></div>
                </>}
                <div className="row" style={{ marginTop: 'auto' }}>
                  <button className="btn grow" onClick={() => setOpenRoom(r.id)}>افتح الغرفة</button>
                  <button className="btn secondary" aria-label="شارك اللينك"
                    onClick={() => shareLink(`${location.origin}/r/${r.shareToken}`, r.name)}>
                    <Icon name="share" size={19} /> شارك</button>
                </div>
                {account.role === 'owner' && <div className="row">
                  <button className="btn small ghost" onClick={async () => {
                    try {
                      const d = await api(`/api/rooms/${r.id}/duplicate`, { body: {} })
                      toast(`اتعملت نسخة من «${r.name}» بنفس الإعدادات والناس (${d.people})`)
                      await load()
                    } catch (e: any) { toast(e.message, 'err') }
                  }}><Icon name="duplicate" size={17} /> انسخ الغرفة</button>
                  <button className="btn small ghost" style={{ color: 'var(--bad)' }}
                    onClick={() => { setDeleteTarget(r); setDeleteConfirm('') }}>
                    <Icon name="trash" size={17} /> احذف الغرفة</button>
                </div>}
              </div>
            )
          })}
        </div>
      </>}

      {deleteTarget && <>
        <div className="scrim" onClick={() => setDeleteTarget(null)} />
        <div className="modal-card" role="alertdialog" aria-label="تأكيد حذف الغرفة">
          <h2>حذف غرفة «{deleteTarget.name}» نهائيًا؟</h2>
          <p className="sub">هيتمسح كل حاجة: {deleteTarget.people} شخص، كل الشهور،
            الرغبات المسجلة، والروسترات المبنية. مفيش رجوع بعد الحذف.
            لو عايز توقّفها بس، الأرشفة من إعدادات الغرفة بتحتفظ بكل حاجة.</p>
          <label>اكتب اسم الغرفة للتأكيد: «{deleteTarget.name}»</label>
          <input value={deleteConfirm} autoFocus placeholder={deleteTarget.name}
            onChange={(e) => setDeleteConfirm(e.target.value)} />
          <div className="action-grid">
            <button className="btn secondary" onClick={() => setDeleteTarget(null)}>إلغاء</button>
            <button className="btn danger" disabled={deleteConfirm.trim() !== deleteTarget.name || busy}
              onClick={async () => {
                setBusy(true)
                try {
                  await api(`/api/rooms/${deleteTarget.id}`, { method: 'DELETE' })
                  toast(`غرفة «${deleteTarget.name}» اتحذفت`)
                  setDeleteTarget(null); await load()
                } catch (e: any) { toast(e.message, 'err') } finally { setBusy(false) }
              }}><Icon name="trash" size={18} /> احذف نهائيًا</button>
          </div>
        </div>
      </>}
    </main>
  )
}

/** Easy room-creation wizard: name -> people (skippable) -> Morning/Long/Night
 *  counts + total -> review with derived coverage -> done + share link.
 *  Advanced custom settings stay available afterwards in settings. */
function CreateWizard({ rooms, onCancel, onCreated }: {
  rooms: any[]; onCancel: () => void; onCreated: (id: string) => void
}) {
  const [step, setStep] = useState(1)
  const [name, setName] = useState('')
  const [names, setNames] = useState<Array<{ name: string; phone?: string }>>([])
  const [counts, setCounts] = useState({ morning: 4, long: 10, night: 4 })
  const [peopleCount, setPeopleCount] = useState(46)
  const [advanced, setAdvanced] = useState(false)
  const [cfg, setCfg] = useState<RoomConfig>(() => maternityKioskConfig())
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [created, setCreated] = useState<{ id: string; shareToken: string } | null>(null)
  const [openMonthNow, setOpenMonthNow] = useState(true)
  const [seeds, setSeeds] = useState<Array<{ id: string; name: string; people: number }>>([])
  const [seedId, setSeedId] = useState('')
  useEffect(() => { api('/api/seeds').then((r) => setSeeds(r.seeds ?? [])).catch(() => {}) }, [])
  const seed = seeds.find((x) => x.id === seedId)
  const [excludedNames, setExcludedNames] = useState<string[]>([])
  const [excludeReason, setExcludeReason] = useState('نقل / ساب المكان')
  const pickSeed = (x: { id: string; name: string; people: number }) => {
    if (seedId === x.id) { setSeedId(''); setExcludedNames([]); return }
    setSeedId(x.id); setPeopleCount(x.people)
    if (!name.trim() || seeds.some((y) => y.name === name.trim())) setName(x.name)
  }

  const effectivePeople = seed ? seed.people - excludedNames.length + names.length : (names.length || peopleCount)
  const wiz = useMemo(() => wizardConfig({ ...counts, peopleCount: effectivePeople }),
    [counts, effectivePeople])
  const total = counts.morning + counts.long + counts.night
  const finalCfg = advanced ? cfg : wiz.cfg

  async function create() {
    setError('')
    const errs = validateConfig(finalCfg)
    if (errs.length) { setError(errs.join('\n')); return }
    setBusy(true)
    try {
      const r = await api('/api/rooms', { body: { name: name.trim(), names, seedId: seedId || undefined, excludeNames: excludedNames, excludeReason, config: finalCfg } })
      const list = await api('/api/rooms')
      const room = list.rooms.find((x: any) => x.id === r.id)
      if (openMonthNow) {
        const d = new Date(); d.setMonth(d.getMonth() + 1)
        await api(`/api/rooms/${r.id}/projects`, { body: { month: d.toISOString().slice(0, 7) } })
          .catch(() => {})
      }
      setCreated({ id: r.id, shareToken: room?.shareToken ?? '' })
      setStep(5)
      toast('الغرفة اتعملت وكل حاجة اتظبطت')
    } catch (e: any) { setError(e.message) } finally { setBusy(false) }
  }

  const stepper = (key: 'morning' | 'long' | 'night', label: string, hours: string, color: string) => (
    <div className="stepper-row">
      <div className="meta">
        <b><span className="shift-dot" style={{ background: color }} /> {label}</b>
        <span className="small">{hours} · لكل شخص في الشهر</span>
      </div>
      <div className="stepper">
        <button type="button" aria-label={`قلّل ${label}`} disabled={counts[key] <= 0}
          onClick={() => setCounts({ ...counts, [key]: Math.max(0, counts[key] - 1) })}>−</button>
        <span className="val">{counts[key]}</span>
        <button type="button" aria-label={`زوّد ${label}`} disabled={counts[key] >= 31}
          onClick={() => setCounts({ ...counts, [key]: Math.min(31, counts[key] + 1) })}>+</button>
      </div>
    </div>
  )

  return (
    <div className="card">
      <div className="card-head">
        <h2>غرفة جديدة</h2>
        <button className="btn small secondary" onClick={onCancel}>إلغاء</button>
      </div>
      <div className="wizard-steps" aria-hidden>
        {[1, 2, 3, 4].map((s) => <i key={s} className={step >= s ? 'on' : ''} />)}
      </div>
      <p className="small">{step <= 4 ? `خطوة ${step} من ٤` : 'خلصنا'} — {
        ['اسم الغرفة', 'ناس الغرفة', 'عدد الشيفتات', 'مراجعة وإنشاء', 'الغرفة جاهزة'][step - 1]}</p>
      {error && <div className="msg err">{error}</div>}

      {step === 1 && <>
        {seeds.length > 0 && <>
          <h3 style={{ marginTop: 0 }}>ابدأ من جروب جاهز</h3>
          <p className="sub">اختار الجروب وهنعمل الغرفة باسمه وناسه على طول — أو اكتب اسم جديد تحت واعملها من الصفر.</p>
          <div className="preset-row">
            {seeds.map((x) => (
              <button key={x.id} type="button" className={'preset' + (seedId === x.id ? ' on' : '')}
                onClick={() => pickSeed(x)} aria-pressed={seedId === x.id}>
                <b>{x.name}</b><span>{x.people} شخص في القائمة</span></button>
            ))}
          </div>
        </>}
        <label>اسم الغرفة</label>
        <input value={name} autoFocus placeholder="كشك ولادة"
          onChange={(e) => setName(e.target.value)} />
        <p className="small">ده الاسم اللي هيظهر للناس على لينك التسجيل.</p>
        <div className="wizard-nav">
          <span />
          <button className="btn" disabled={!name.trim()} onClick={() => setStep(2)}>
            اللي بعده: الناس</button>
        </div>
      </>}

      {step === 2 && <>
        <h3 style={{ marginTop: 0 }}>ناس الغرفة</h3>
        <p className="sub">الصق الأسماء سطر سطر، أو ارفع ملف JSON، أو تخطّي وضيفهم بعدين.
          وحتى لو حد مش في القائمة، يقدر يسجّل من اللينك وهيبان عندك مميّز «مش في القائمة».</p>
        {seed && <div className="msg ok">عدد الطلبة من جروب «{seed.name}»: <b>{seed.people} طالب</b>
          {excludedNames.length > 0 && <> — بعد استبعاد {excludedNames.length} هيبقوا <b>{seed.people - excludedNames.length} طالب</b> في الغرفة</>}
          {excludedNames.length === 0 && ' هيتحطوا في الغرفة تلقائيًا'}.
          العدد ده هو اللي التغطية هتتحسب عليه. لو عايز تزود حد مش في القائمة، ضيفه تحت.</div>}
        {seed && <ExcludePicker
          suggest={async (q) => (await api(`/api/seeds/${seed.id}/names?q=${encodeURIComponent(q)}`)).names ?? []}
          excluded={excludedNames}
          onExclude={(n) => setExcludedNames([...excludedNames, n])}
          onRestore={(n) => setExcludedNames(excludedNames.filter((x) => x !== n))}
          reason={excludeReason} setReason={setExcludeReason} />}
        <NamesInput value={names} onChange={setNames} />
        {!seed && !names.length && <>
          <label>تقريبًا كام شخص هيبقوا في الغرفة؟ (عشان نظبط التغطية)</label>
          <div className="stepper-row">
            <div className="meta"><b>عدد الناس التقريبي</b>
              <span className="small">تقدر تغيّره بعدين من الإعدادات</span></div>
            <div className="stepper">
              <button type="button" aria-label="قلّل عدد الناس" disabled={peopleCount <= 1}
                onClick={() => setPeopleCount(Math.max(1, peopleCount - 1))}>−</button>
              <span className="val">{peopleCount}</span>
              <button type="button" aria-label="زوّد عدد الناس"
                onClick={() => setPeopleCount(peopleCount + 1)}>+</button>
            </div>
          </div>
        </>}
        <div className="wizard-nav">
          <button className="btn secondary" onClick={() => setStep(1)}>رجوع</button>
          <button className="btn" onClick={() => setStep(3)}>
            {effectivePeople ? `اللي بعده: الشيفتات (${effectivePeople} شخص)` : 'تخطّي دلوقتي — اللي بعده: الشيفتات'}</button>
        </div>
      </>}

      {step === 3 && <>
        <h3 style={{ marginTop: 0 }}>كل شخص ياخد كام شيفت في الشهر؟</h3>
        <p className="sub">المواعيد القياسية: مورنينج 08:00–14:00، لونج 08:00–17:00،
          نايت 20:00–08:00 تاني يوم (وبيقفل اليوم اللي بعده للراحة).</p>
        {stepper('morning', 'مورنينج', '08:00–14:00', '#d97706')}
        {stepper('long', 'لونج', '08:00–17:00', '#2563eb')}
        {stepper('night', 'نايت', '20:00–08:00 تاني يوم', '#7c3aed')}
        <div className="total-bar">
          <span>المجموع لكل شخص في الشهر</span><b>{total} شيفت</b>
        </div>
        {total === 0 && <div className="msg err">لازم شيفت واحد على الأقل لكل شخص.</div>}
        <div className="wizard-nav">
          <button className="btn secondary" onClick={() => setStep(2)}>رجوع</button>
          <button className="btn" disabled={total === 0} onClick={() => setStep(4)}>اللي بعده: مراجعة</button>
        </div>
      </>}

      {step === 4 && <>
        <h3 style={{ marginTop: 0 }}>كده الغرفة هتتظبط لوحدها</h3>
        <div className="msg ok">{wiz.lines.join('\n')}</div>
        <p className="small">عدد الطلبة في الغرفة: <b>{effectivePeople}</b>{seed ? ` (من جروب ${seed.name}: ${seed.people}${excludedNames.length ? ` ناقص ${excludedNames.length} مستبعد` : ''})` : ''}. التغطية اليومية اتحسبت من العدد ده × الحصص ÷ أيام الشهر.
          كل رقم قابل للتعديل بعدين من إعدادات الغرفة، بما فيها شيفتات إضافية وروتيشن أقسام وقواعد مخصصة.</p>
        <label className="check">
          <input type="checkbox" checked={openMonthNow}
            onChange={(e) => setOpenMonthNow(e.target.checked)} />
          افتح شهر التسجيل الجاي على طول عشان تبعت اللينك فورًا</label>
        <label className="check">
          <input type="checkbox" checked={advanced}
            onChange={(e) => { setAdvanced(e.target.checked); if (e.target.checked) setCfg(wiz.cfg) }} />
          عايز أظبط كل حاجة بنفسي دلوقتي (إعدادات متقدمة)</label>
        {advanced && <>
          <div className="preset-row">
            <button type="button" className="preset" onClick={() => setCfg(maternityKioskConfig())}>
              <b>كشك ولادة + روتيشن</b><span>مورنينج 4 + لونج 10 + نايت 4 · روتيشن 4/5/5</span></button>
            <button type="button" className="preset" onClick={() => setCfg(defaultConfig())}>
              <b>القياسي</b><span>مورنينج 4 + لونج 10 + نايت 4 من غير روتيشن</span></button>
            {rooms.map((r) => (
              <button key={r.id} type="button" className="preset"
                onClick={() => setCfg(normalizeConfig(r.config))}>
                <b>انسخ إعدادات: {r.name}</b><span>وبعدين عدّل اللي تحبه تحت</span></button>
            ))}
          </div>
          <ConfigEditor cfg={cfg} onChange={setCfg} compact />
        </>}
        <div className="wizard-nav">
          <button className="btn secondary" onClick={() => setStep(3)}>رجوع</button>
          <button className="btn" disabled={busy || validateConfig(finalCfg).length > 0} onClick={create}>
            {busy ? 'بنعمل الغرفة…' : `اعمل غرفة «${name.trim()}»`}</button>
        </div>
      </>}

      {step === 5 && created && <>
        <div className="empty" style={{ paddingBottom: 8 }}>
          <div className="empty-ic"><Icon name="check" size={36} /></div>
          <h2>غرفة «{name.trim()}» جاهزة</h2>
          <p>{openMonthNow ? 'شهر التسجيل اتفتح. ابعت اللينك ده في جروب الواتساب والناس تسجّل على طول.'
            : 'افتح شهر من جوه الغرفة وابعت اللينك للناس.'}</p>
        </div>
        <div className="share-url">
          <Icon name="link" size={19} />
          <code>{`${location.origin}/r/${created.shareToken}`}</code>
        </div>
        <div className="action-grid">
          <button className="btn" onClick={() => shareLink(`${location.origin}/r/${created.shareToken}`, name.trim())}>
            <Icon name="share" size={19} /> شارك في واتساب</button>
          <button className="btn secondary" onClick={() => copyText(`${location.origin}/r/${created.shareToken}`)}>
            <Icon name="copy" size={19} /> انسخ اللينك</button>
        </div>
        <button className="btn big" style={{ marginTop: 16 }} onClick={() => onCreated(created.id)}>
          افتح الغرفة</button>
      </>}
    </div>
  )
}
