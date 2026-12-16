import { useEffect, useState } from 'react'
import { api, copyText } from './api.ts'
import PublicIntake from './PublicIntake.tsx'
import RoomView from './RoomView.tsx'
import { defaultConfig, maternityKioskConfig } from './domain.ts'

export const statusAr = (s: string) =>
  ({ draft: 'مسودة', intake_open: 'التسجيل مفتوح', intake_closed: 'التسجيل مقفول', published: 'منشور' } as any)[s] ?? s

export default function App() {
  const path = location.pathname
  if (path.startsWith('/r/')) return <PublicIntake shareToken={decodeURIComponent(path.slice(3))} />
  return <Admin />
}

function Admin() {
  const [account, setAccount] = useState<any>(null)
  const [rooms, setRooms] = useState<any[]>([])
  const [openRoom, setOpenRoom] = useState<string | null>(null)
  const [error, setError] = useState('')
  const [form, setForm] = useState({ name: '', email: '', password: '' })
  const [mode, setMode] = useState<'login' | 'signup'>('login')
  const [newRoom, setNewRoom] = useState({ name: '', namesJson: '', preset: 'kiosk', copyFrom: '' })

  async function load() {
    const me = await api('/api/auth/me')
    setAccount(me.account)
    const r = await api('/api/rooms')
    setRooms(r.rooms)
  }
  useEffect(() => { if (localStorage.getItem('roster_token')) load().catch(() => localStorage.removeItem('roster_token')) }, [])

  async function auth() {
    setError('')
    try {
      const r = await api(`/api/auth/${mode}`, { body: form })
      localStorage.setItem('roster_token', r.token)
      await load()
    } catch (e: any) { setError(e.message) }
  }
  async function createRoom() {
    setError('')
    let names: unknown = undefined
    if (newRoom.namesJson.trim()) {
      try { names = JSON.parse(newRoom.namesJson) }
      catch { setError('ملف الأسماء مش JSON صالح. الشكل: [{"name":"الاسم بالثلاثي","phone":"01..."}] أو ["اسم","اسم"]'); return }
    }
    try {
      const r = await api('/api/rooms', { body: {
        name: newRoom.name, names,
        config: newRoom.copyFrom ? undefined : (newRoom.preset === 'kiosk' ? maternityKioskConfig() : defaultConfig()),
        copyFromRoomId: newRoom.copyFrom || undefined,
      } })
      setNewRoom({ name: '', namesJson: '', preset: 'kiosk', copyFrom: '' })
      await load(); setOpenRoom(r.id)
    } catch (e: any) { setError(e.message) }
  }

  if (!account) return (
    <main className="wrap" style={{ maxWidth: 520 }}>
      <div className="card">
        <h1>Roster Manager</h1>
        <p className="sub">روستر الشيفتات: لينك لكل غرفة، قواعد بتتفرض جوه الفورم، وبناء ونشر من مكان واحد.
          أول حساب بيتعمل هو حساب المالك.</p>
        {error && <div className="msg err">{error}</div>}
        {mode === 'signup' && <><label>الاسم</label>
          <input value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} /></>}
        <label>الإيميل</label>
        <input value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} inputMode="email" />
        <label>كلمة السر</label>
        <input type="password" value={form.password} onChange={(e) => setForm({ ...form, password: e.target.value })} />
        <div className="row" style={{ marginTop: 16 }}>
          <button className="btn" onClick={auth}>{mode === 'login' ? 'سجّل دخول' : 'اعمل حساب'}</button>
          <button className="btn secondary" onClick={() => setMode(mode === 'login' ? 'signup' : 'login')}>
            {mode === 'login' ? 'لسه مالكش حساب؟' : 'عندك حساب؟ سجّل دخول'}
          </button>
        </div>
      </div>
    </main>
  )

  if (openRoom) return <RoomView roomId={openRoom} account={account} back={() => { setOpenRoom(null); load() }} />

  const totalPeople = rooms.reduce((s, r) => s + r.people, 0)
  const needDecision = rooms.filter((r) => r.outOfRange > 0).length
  return (
    <main className="wrap">
      <div className="row spread">
        <div><h1>الغرف</h1>
          <p className="sub">{rooms.length} غرفة، {totalPeople} شخص
            {needDecision > 0 && `، ${needDecision} غرفة محتاجة قرار النهاردة (أيام بره النطاق)`}.
            أهلًا {account.name} ({account.role === 'owner' ? 'المالك' : 'أدمن'}).</p></div>
        <button className="btn secondary" onClick={async () => {
          await api('/api/auth/logout', { body: {} }).catch(() => {})
          localStorage.removeItem('roster_token'); setAccount(null)
        }}>خروج</button>
      </div>
      {error && <div className="msg err">{error}</div>}
      <div className="card scrollx">
        <table>
          <thead><tr><th>الغرفة</th><th>الناس</th><th>سجّل %</th><th>حالة الروستر</th><th>أيام بره النطاق</th><th>لينك الغرفة للناس</th><th></th></tr></thead>
          <tbody>
            {rooms.map((r) => (
              <tr key={r.id}>
                <td><b>{r.name}</b>{r.status === 'archived' && <span className="badge warn"> مؤرشفة</span>}</td>
                <td>{r.people}</td>
                <td>{r.people ? Math.round((r.submitted / r.people) * 100) : 0}% ({r.submitted})</td>
                <td>{r.project ? `${r.project.month} — ${statusAr(r.project.status)} v${r.project.version}` : 'لسه مفيش شهر'}</td>
                <td>{r.outOfRange || '—'}</td>
                <td><button className="btn small secondary" onClick={() => copyText(`${location.origin}/r/${r.shareToken}`)}>انسخ اللينك</button></td>
                <td><button className="btn small" onClick={() => setOpenRoom(r.id)}>افتح الغرفة</button></td>
              </tr>
            ))}
            {!rooms.length && <tr><td colSpan={7}>لسه مفيش غرف. اعمل أول غرفة تحت.</td></tr>}
          </tbody>
        </table>
      </div>
      <div className="card">
        <h2>غرفة جديدة</h2>
        <div className="grid2">
          <div><label>اسم الغرفة</label>
            <input value={newRoom.name} onChange={(e) => setNewRoom({ ...newRoom, name: e.target.value })} placeholder="كشك ولادة" /></div>
          <div><label>الإعدادات</label>
            <select value={newRoom.copyFrom ? 'room:' + newRoom.copyFrom : newRoom.preset}
              onChange={(e) => setNewRoom({ ...newRoom, copyFrom: e.target.value.startsWith('room:') ? e.target.value.slice(5) : '', preset: e.target.value })}>
              <option value="kiosk">كشك ولادة (لونج 10 + نايت 4، تغطية 14–17 / 5–7، روتيشن 4/5/5)</option>
              <option value="plain">لونج + نايت بس</option>
              {rooms.map((r) => <option key={r.id} value={'room:' + r.id}>انسخ إعدادات: {r.name}</option>)}
            </select></div>
        </div>
        <label>أسماء الغرفة (JSON): مصفوفة أسماء أو كائنات name/phone</label>
        <textarea rows={5} dir="ltr" style={{ textAlign: 'left' }} value={newRoom.namesJson}
          onChange={(e) => setNewRoom({ ...newRoom, namesJson: e.target.value })}
          placeholder='[{"name":"عبدالله محمد عبدالله","phone":"01000000000"},{"name":"شيماء السعيد محي"}]' />
        <input type="file" accept=".json,application/json" style={{ marginTop: 8 }}
          onChange={async (e) => { const f = e.target.files?.[0]; if (f) setNewRoom({ ...newRoom, namesJson: await f.text() }) }} />
        <button className="btn" style={{ marginTop: 12 }} disabled={!newRoom.name.trim()} onClick={createRoom}>اعمل الغرفة</button>
      </div>
    </main>
  )
}
