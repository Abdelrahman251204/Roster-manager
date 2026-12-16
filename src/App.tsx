import { useEffect, useState } from 'react'
import { api, copyText, toast } from './api.ts'
import PublicIntake from './PublicIntake.tsx'
import RoomView from './RoomView.tsx'
import { ConfigEditor, NamesInput } from './ConfigEditor.tsx'
import { defaultConfig, maternityKioskConfig, normalizeConfig, validateConfig } from './domain.ts'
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
      ?.setAttribute('content', theme === 'dark' ? '#0d1512' : '#0b6e4f')
  }, [theme])
  return { theme, toggle: () => setTheme(theme === 'dark' ? 'light' : 'dark') }
}

export async function shareLink(url: string, title: string) {
  if ((navigator as any).share) {
    try { await (navigator as any).share({ title, url, text: `سجّل رغبتك في روستر ${title} من اللينك ده:` }); return }
    catch { /* user cancelled */ return }
  }
  await copyText(url)
}

export default function App() {
  const path = location.pathname
  const { theme, toggle } = useTheme()
  return <>
    <Toasts />
    {path.startsWith('/r/')
      ? <PublicIntake shareToken={decodeURIComponent(path.slice(3))} theme={theme} toggleTheme={toggle} />
      : <Admin theme={theme} toggleTheme={toggle} />}
  </>
}

const PRESETS: Array<{ id: string; title: string; desc: string; cfg: () => RoomConfig }> = [
  { id: 'kiosk', title: 'كشك ولادة', desc: 'لونج 10 + نايت 4 · تغطية 14–17 / 5–7 · روتيشن 4/5/5 — وكلها قابلة للتعديل تحت', cfg: maternityKioskConfig },
  { id: 'plain', title: 'لونج + نايت بس', desc: 'من غير روتيشن، نفس الحصص والتغطية — عدّل أي رقم تحت', cfg: defaultConfig },
  { id: 'blank', title: 'ابدأ من الصفر', desc: 'شيفت واحد وتظبط كل حاجة بنفسك: شيفتات، حصص، تغطية، قواعد', cfg: () => normalizeConfig({
      shifts: [{ code: 'A', name: 'شيفت أ', start: '08:00', end: '16:00', quota: 8, min: 3, max: 6, color: '#0b6e4f', restAfter: false }],
    }) },
]

function Admin({ theme, toggleTheme }: { theme: string; toggleTheme: () => void }) {
  const [account, setAccount] = useState<any>(null)
  const [rooms, setRooms] = useState<any[]>([])
  const [loading, setLoading] = useState(!!localStorage.getItem('roster_token'))
  const [openRoom, setOpenRoom] = useState<string | null>(() => localStorage.getItem('roster_last_room'))
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [form, setForm] = useState({ name: '', email: '', password: '' })
  const [mode, setMode] = useState<'login' | 'signup'>('login')
  const [roomName, setRoomName] = useState('')
  const [preset, setPreset] = useState('kiosk')
  const [cfg, setCfg] = useState<RoomConfig>(() => maternityKioskConfig())
  const [names, setNames] = useState<Array<{ name: string; phone?: string }>>([])
  const [showCreate, setShowCreate] = useState(false)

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
      toast(mode === 'signup' ? 'أهلًا بيك 👋 حسابك اتعمل' : 'أهلًا بيك 👋')
    } catch (e: any) { setError(e.message) } finally { setBusy(false) }
  }
  async function createRoom() {
    setError('')
    const errs = validateConfig(cfg)
    if (errs.length) { setError(errs.join('\n')); return }
    setBusy(true)
    try {
      const r = await api('/api/rooms', { body: { name: roomName.trim(), names, config: cfg } })
      toast(`الغرفة اتعملت بـ ${r.people} شخص 🎉 الخطوة الجاية: افتح شهر وابعت اللينك`)
      setRoomName(''); setNames([]); setShowCreate(false)
      await load(); setOpenRoom(r.id)
    } catch (e: any) { setError(e.message) } finally { setBusy(false) }
  }

  if (loading) return <main className="wrap narrow">
    <div className="card"><div className="skeleton" style={{ height: 34, width: '55%' }} />
      <div className="skeleton" /><div className="skeleton" style={{ width: '75%' }} /></div></main>

  if (!account) return (
    <main className="wrap narrow">
      <div className="hero">
        <div className="logo"><div className="logo-mark">🗓️</div>
          <div><h1 style={{ margin: 0 }}>Roster Manager</h1>
            <p className="sub" style={{ margin: 0 }}>روستر الشيفتات من غير وجع دماغ</p></div></div>
        <button className="icon-btn" onClick={toggleTheme} aria-label="الوضع الليلي">
          {theme === 'dark' ? '☀️' : '🌙'}</button>
      </div>
      <div className="card">
        <h2>{mode === 'login' ? 'سجّل دخول' : 'اعمل حسابك'}</h2>
        <p className="sub">لينك لكل غرفة، القواعد بتتفرض جوه الفورم، والبناء والنشر من مكان واحد.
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
          <button className="btn big" style={{ marginTop: 18 }} disabled={busy}>
            {busy ? 'ثواني…' : mode === 'login' ? 'سجّل دخول' : 'اعمل حسابي وابدأ'}</button>
        </form>
        <button className="btn secondary big" style={{ marginTop: 10 }}
          onClick={() => { setMode(mode === 'login' ? 'signup' : 'login'); setError('') }}>
          {mode === 'login' ? 'لسه مالكش حساب؟ اعمل واحد' : 'عندك حساب؟ سجّل دخول'}
        </button>
      </div>
      <details className="help"><summary>إزاي بيشتغل؟</summary>
        <ol>
          <li>اعمل غرفة وحط أسماء الناس (الصقهم سطر سطر).</li>
          <li>ظبط الشيفتات والحصص والتغطية زي ما تحب — كل حاجة custom.</li>
          <li>افتح شهر وابعت لينك الغرفة في جروب الواتساب.</li>
          <li>كل واحد يختار أيامه من موبايله، والقواعد بتتمنع الغلط جوه الفورم.</li>
          <li>ابني الروستر بضغطة، راجع، انشر، وابعت لكل واحد رسالته جاهزة للنسخ.</li>
        </ol></details>
    </main>
  )

  if (openRoom) return <RoomView roomId={openRoom} account={account} theme={theme} toggleTheme={toggleTheme}
    back={() => { setOpenRoom(null); load() }} />

  const totalPeople = rooms.reduce((s, r) => s + r.people, 0)
  const needDecision = rooms.filter((r) => r.outOfRange > 0).length
  return (
    <main className="wrap">
      <div className="hero">
        <div className="logo"><div className="logo-mark">🗓️</div>
          <div><h1 style={{ margin: 0 }}>غرف الروستر</h1>
            <p className="sub" style={{ margin: 0 }}>أهلًا {account.name} ({account.role === 'owner' ? 'المالك' : 'أدمن'}) ·
              {rooms.length} غرفة · {totalPeople} شخص
              {needDecision > 0 && <> · <b style={{ color: 'var(--warn)' }}>{needDecision} غرفة محتاجة قرار (أيام بره النطاق)</b></>}
            </p></div></div>
        <div className="row">
          <button className="icon-btn" onClick={toggleTheme} aria-label="الوضع الليلي">{theme === 'dark' ? '☀️' : '🌙'}</button>
          <button className="btn secondary" onClick={async () => {
            await api('/api/auth/logout', { body: {} }).catch(() => {})
            localStorage.removeItem('roster_token'); setAccount(null); setOpenRoom(null)
          }}>خروج</button>
        </div>
      </div>
      {error && <div className="msg err">{error}</div>}

      {!rooms.length && !showCreate && (
        <div className="card empty">
          <span className="big">🏥</span>
          <h2>لسه مفيش غرف — يلا نعمل أول واحدة</h2>
          <p>غرفة = مجموعة شيفتات واحدة (زي كشك الولادة). هتاخد منك دقيقتين:
            اسم، أسماء الناس، وإعدادات على مزاجك.</p>
          <button className="btn big" style={{ maxWidth: 380, margin: '14px auto 0' }}
            onClick={() => setShowCreate(true)}>اعمل أول غرفة</button>
        </div>
      )}

      {!!rooms.length && <>
        <div className="room-grid">
          {rooms.map((r) => {
            const pct = r.people ? Math.round((r.submitted / r.people) * 100) : 0
            return (
              <div key={r.id} className="room-card">
                <div className="row spread">
                  <h2>{r.name}</h2>
                  {r.status === 'archived' ? <span className="badge warn">مؤرشفة</span>
                    : r.project ? <span className="badge">{statusAr(r.project.status)}</span>
                    : <span className="badge grey">لسه مفيش شهر</span>}
                </div>
                <div className="small">
                  {r.people} شخص · {r.cfg?.shifts?.map((s: any) => `${s.name} ${s.quota}`).join(' + ') || ''}
                  {r.project && <><br />شهر {r.project.month} · نسخة v{r.project.version}
                    {r.outOfRange > 0 && <> · <b style={{ color: 'var(--warn)' }}>{r.outOfRange} يوم/شيفت بره النطاق</b></>}</>}
                </div>
                {r.project && <>
                  <div className="row spread small"><span>سجّل رغبته</span><b>{r.submitted} من {r.people} ({pct}%)</b></div>
                  <div className="progress"><i style={{ width: pct + '%' }} /></div>
                </>}
                <div className="row" style={{ marginTop: 'auto' }}>
                  <button className="btn grow" onClick={() => setOpenRoom(r.id)}>افتح الغرفة</button>
                  <button className="btn secondary" onClick={() => shareLink(`${location.origin}/r/${r.shareToken}`, r.name)}>
                    شارك اللينك</button>
                </div>
              </div>
            )
          })}
        </div>
        {!showCreate && <button className="btn big" onClick={() => setShowCreate(true)}>+ غرفة جديدة</button>}
      </>}

      {showCreate && (
        <div className="card">
          <div className="row spread"><h2>غرفة جديدة</h2>
            <button className="btn small secondary" onClick={() => setShowCreate(false)}>إلغاء</button></div>
          <label>اسم الغرفة</label>
          <input value={roomName} onChange={(e) => setRoomName(e.target.value)}
            placeholder="كشك ولادة" autoFocus />
          <h3>نقطة البداية (وبعدها كل حاجة custom)</h3>
          <div className="preset-row">
            {PRESETS.map((p) => (
              <button key={p.id} type="button" className={'preset' + (preset === p.id ? ' on' : '')}
                onClick={() => { setPreset(p.id); setCfg(p.cfg()) }}>
                <b>{p.title}</b><span>{p.desc}</span>
              </button>
            ))}
            {rooms.map((r) => (
              <button key={r.id} type="button" className={'preset' + (preset === 'room:' + r.id ? ' on' : '')}
                onClick={() => { setPreset('room:' + r.id); setCfg(normalizeConfig(r.config)) }}>
                <b>انسخ إعدادات: {r.name}</b><span>وبعدين عدّل اللي تحبه تحت قبل ما تعمل الغرفة</span>
              </button>
            ))}
          </div>
          <ConfigEditor cfg={cfg} onChange={setCfg} compact />
          <h3>ناس الغرفة</h3>
          <NamesInput value={names} onChange={setNames} />
          <div className="sticky-actions">
            <button className="btn big" disabled={busy || !roomName.trim() || validateConfig(cfg).length > 0}
              onClick={createRoom}>
              {busy ? 'بنعمل الغرفة…' : `اعمل الغرفة${names.length ? ` بـ ${names.length} شخص` : ''}`}</button>
            {!names.length && <p className="small" style={{ textAlign: 'center', margin: '8px 0 0' }}>
              تقدر تعملها من غير أسماء وتضيفهم بعدين من تبويب «الناس».</p>}
          </div>
        </div>
      )}
    </main>
  )
}
