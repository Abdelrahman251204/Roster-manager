import { useEffect, useMemo, useState } from 'react'
import { api, copyText } from './api.ts'
import { validatePreferences, blocking } from './rules.ts'
import type { DayEntry, Shift } from './rules.ts'
import { SHIFT_AR, WEEKDAYS_AR, weekdayOf } from './domain.ts'

export default function PublicIntake({ shareToken }: { shareToken: string }) {
  const [info, setInfo] = useState<any>(null)
  const [error, setError] = useState('')
  const [name, setName] = useState('')
  const [phone, setPhone] = useState('')
  const [editCode, setEditCode] = useState('')
  const [matches, setMatches] = useState<Array<{ id: string; name: string }>>([])
  const [person, setPerson] = useState<{ id: string; name: string } | null>(null)
  const [entries, setEntries] = useState<DayEntry[]>([])
  const [counts, setCounts] = useState<Record<string, number>>({})
  const [dayOpen, setDayOpen] = useState<number | null>(null)
  const [sheetMsg, setSheetMsg] = useState('')
  const [result, setResult] = useState<any>(null)
  const [published, setPublished] = useState<any>(null)
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    api(`/api/public/${shareToken}`).then(setInfo).catch((e) => setError(e.message))
  }, [shareToken])

  const cfg = useMemo(() => info ? {
    shiftTypes: info.cfg.shiftTypes as Shift[], quotas: info.cfg.quotas,
    maxShiftsPer7Days: info.cfg.maxShiftsPer7Days, maxConsecutiveDaysOff: 5,
    maxUnavailableDays: info.cfg.maxUnavailableDays, daysInMonth: info.daysInMonth,
    monthLabel: (info.monthLabel ?? '').split(' ')[0],
  } : null, [info])
  const violations = useMemo(() => (cfg ? validatePreferences(entries, cfg) : []), [entries, cfg])
  const entryOf = (d: number) => entries.find((e) => e.day === d)

  async function onName(v: string) {
    setName(v)
    if (v.trim().length >= 3) {
      const r = await api(`/api/public/${shareToken}/autocomplete`, { body: { q: v } }).catch(() => ({ matches: [] }))
      setMatches(r.matches)
    } else setMatches([])
  }
  async function identify(personId?: string) {
    setBusy(true); setError('')
    try {
      const r = await api(`/api/public/${shareToken}/identify`,
        { body: { personId, name, phone, editCode } })
      if (r.candidates) { setMatches(r.candidates); return }
      setPerson(r.person); setEntries(r.entries ?? []); setCounts(r.counts ?? {})
      if (r.published) setPublished(r)
    } catch (e: any) { setError(e.message) } finally { setBusy(false) }
  }
  function choose(day: number, choice: Shift | 'off' | 'clear') {
    const next = entries.filter((e) => e.day !== day)
    if (choice === 'off') next.push({ day, unavailable: true })
    else if (choice !== 'clear') next.push({ day, shift: choice })
    next.sort((a, b) => a.day - b.day)
    if (cfg) {
      const bad = blocking(validatePreferences(next, cfg))
        .filter((v) => v.code !== 'R-14')
      const mine = bad.find((v) => v.day === day) ?? bad[0]
      if (mine && choice !== 'clear') { setSheetMsg(mine.message); return }
    }
    setSheetMsg(''); setEntries(next); setDayOpen(null)
  }
  async function submit() {
    setBusy(true); setError('')
    try {
      const r = await api(`/api/public/${shareToken}/submit`,
        { body: { personId: person!.id, name: person!.name, phone, editCode, entries } })
      setResult(r)
    } catch (e: any) { setError(e.message) } finally { setBusy(false) }
  }
  async function addMe() {
    setBusy(true)
    try {
      const r = await api(`/api/public/${shareToken}/add-me`, { body: { name, phone } })
      setResult({ message: r.message, warnings: [] })
    } catch (e: any) { setError(e.message) } finally { setBusy(false) }
  }

  if (error && !info) return <main className="wrap"><div className="card"><div className="msg err">{error}</div></div></main>
  if (!info) return <main className="wrap"><div className="card">بنحمّل…</div></main>

  const quotas = info.cfg.quotas as Partial<Record<Shift, number>>
  const countShift = (s: Shift) => entries.filter((e) => e.shift === s && !e.unavailable).length
  const offCount = entries.filter((e) => e.unavailable).length
  let max7 = 0
  for (let s = 1; s + 6 <= info.daysInMonth; s++)
    max7 = Math.max(max7, entries.filter((e) => e.shift && e.day >= s && e.day < s + 7).length)

  return (
    <main className="wrap" style={{ maxWidth: 720 }}>
      <div className="card">
        <h1>{info.roomName}</h1>
        <p className="sub">
          {info.monthLabel ? `روستر ${info.monthLabel}. ` : ''}
          اللينك ده مفتوح لأي حد في الغرفة. اكتب اسمك زي الكشف بالظبط، وبعدها اختار أيامك.
          <br />النايت بيقفل اليوم اللي بعده، وأقصى {info.cfg.maxShiftsPer7Days} شيفتات في أي 7 أيام،
          و{info.cfg.maxUnavailableDays} أيام مش متاح كحد أقصى.
          {info.intakeClosesAt && <><br />التسجيل بيقفل: {String(info.intakeClosesAt).replace('T', ' ').slice(0, 16)}</>}
        </p>
        {info.closed && <div className="msg warn">التسجيل قفل. أي تعديل بقى من الأدمن.</div>}
        {error && <div className="msg err">{error}</div>}

        {!person && !result && (
          <>
            <h2>بياناتك</h2>
            <label>الاسم بالثلاثي</label>
            <input value={name} onChange={(e) => onName(e.target.value)} placeholder="زي ما هو في كشف الكلية" autoComplete="name" />
            {matches.length > 0 && (
              <div>{matches.map((m) => (
                <button key={m.id} className="choice" onClick={() => { setName(m.name); identify(m.id) }}>{m.name}</button>
              ))}</div>
            )}
            <label>الموبايل</label>
            <input value={phone} onChange={(e) => setPhone(e.target.value)} inputMode="tel" placeholder="01xxxxxxxxx" />
            <label>كود التعديل (لو سجّلت قبل كده)</label>
            <input value={editCode} onChange={(e) => setEditCode(e.target.value)} placeholder="K-001-AB" />
            <div className="row" style={{ marginTop: 14 }}>
              <button className="btn" disabled={busy || name.trim().length < 3} onClick={() => identify()}>كمّل</button>
              <button className="btn secondary" disabled={busy || name.trim().length < 3} onClick={addMe}>اسمي مش في الكشف — ابعت طلب إضافة</button>
            </div>
            <p className="small">اسمك مش في كشف الغرفة؟ ابعت طلب إضافة، والأدمن هو اللي يضيفك.</p>
          </>
        )}

        {person && published?.published && (
          <>
            <h2>أيامك في الروستر يا {person.name}</h2>
            {published.fulfilment?.pct != null &&
              <p>رغبتك اتحققت {published.fulfilment.matched} من {published.fulfilment.requested} ({published.fulfilment.pct}%)</p>}
            <div className="monthgrid">
              {Array.from({ length: info.daysInMonth }, (_, i) => i + 1).map((d) => {
                const a = published.myDays.find((x: any) => x.day === d)
                const pref = entries.find((e) => e.day === d)
                return (
                  <div key={d} className={'daycell' + ([5, 6].includes(weekdayOf(info.month, d)) ? ' weekend' : '')}>
                    <div className="d">{d}</div><div className="wd">{WEEKDAYS_AR[weekdayOf(info.month, d)]}</div>
                    {a && <span className={'chip ' + a.shift}>{SHIFT_AR[a.shift as Shift]}</span>}
                    {a && pref?.shift && pref.shift !== a.shift &&
                      <div className="small">اتغيّر: طلبت {SHIFT_AR[pref.shift]}</div>}
                  </div>
                )
              })}
            </div>
            <button className="btn secondary" style={{ marginTop: 12 }} onClick={() => copyText(
              published.myDays.sort((a: any, b: any) => a.day - b.day)
                .map((a: any) => `${WEEKDAYS_AR[weekdayOf(info.month, a.day)]} ${a.day} ${info.monthLabel}: ${SHIFT_AR[a.shift as Shift]}`).join('\n'))}>
              انسخ أيامي
            </button>
          </>
        )}

        {person && !published?.published && !result && (
          <>
            <h2>أهلًا {person.name} — اختار أيامك</h2>
            <p className="small">دوس على أي يوم تختار شيفته، أو تقول «مش متاح» ({info.cfg.maxUnavailableDays} أيام بحد أقصى).</p>
            <div className="counters">
              {info.cfg.shiftTypes.map((s: Shift) => (
                <span key={s} className="counter">{SHIFT_AR[s]}: {countShift(s)}{quotas[s] != null ? ` من ${quotas[s]}` : ''}</span>
              ))}
              <span className="counter">أيام مش متاح: {offCount} من {info.cfg.maxUnavailableDays}</span>
              <span className="counter">أقصى شيفتات في 7 أيام: {max7} من {info.cfg.maxShiftsPer7Days}</span>
            </div>
            <div className="monthgrid">
              {Array.from({ length: info.daysInMonth }, (_, i) => i + 1).map((d) => {
                const e = entryOf(d)
                const full = e?.shift && (counts[`${d}|${e.shift}`] ?? 0) > (info.cfg.daily?.[e.shift]?.max ?? 999)
                return (
                  <button key={d} disabled={info.closed}
                    className={'daycell' + ([5, 6].includes(weekdayOf(info.month, d)) ? ' weekend' : '') + (e?.unavailable ? ' off' : '')}
                    onClick={() => { setDayOpen(d); setSheetMsg('') }}>
                    <div className="d">{d}</div>
                    <div className="wd">{WEEKDAYS_AR[weekdayOf(info.month, d)]}</div>
                    {e?.shift && <span className={'chip ' + e.shift}>{SHIFT_AR[e.shift]}</span>}
                    {e?.unavailable && <span className="chip" style={{ background: '#6b7280' }}>مش متاح</span>}
                    {full && <span className="fullbadge">مليان</span>}
                  </button>
                )
              })}
            </div>
            {violations.filter((v) => v.severity === 'warn').map((v, i) =>
              <div key={i} className="msg warn">{v.message}</div>)}
            <h3>مراجعة قبل الإرسال</h3>
            <p className="small">
              {entries.filter((e) => e.shift).sort((a, b) => a.day - b.day)
                .map((e) => `${e.day} ${SHIFT_AR[e.shift!]}`).join('، ') || 'لسه ما اخترتش أيام.'}
              {offCount > 0 && <><br />مش متاح: {entries.filter((e) => e.unavailable).map((e) => e.day).join('، ')}</>}
            </p>
            <button className="btn" disabled={busy || info.closed || blocking(violations).length > 0} onClick={submit}>
              ابعت رغبتي
            </button>
            {blocking(violations).map((v, i) => <div key={i} className="msg err">{v.message}</div>)}
          </>
        )}

        {result && (
          <>
            <div className="msg ok"><b>رغبتك وصلت.</b><br />{result.message}</div>
            {(result.warnings ?? []).map((w: any, i: number) =>
              <div key={i} className="msg warn">{w.message}</div>)}
            {result.editCode && <button className="btn secondary" onClick={() => copyText(result.editCode)}>انسخ كود التعديل</button>}
          </>
        )}
      </div>

      {dayOpen != null && (
        <>
          <div className="scrim" onClick={() => setDayOpen(null)} />
          <div className="sheet">
            <h2>{WEEKDAYS_AR[weekdayOf(info.month, dayOpen)]} {dayOpen} {info.monthLabel}</h2>
            {sheetMsg && <div className="msg err">{sheetMsg}</div>}
            {(info.cfg.shiftTypes as Shift[]).map((s) => {
              const c = counts[`${dayOpen}|${s}`] ?? 0
              const max = info.cfg.daily?.[s]?.max
              return (
                <button key={s} className="choice" onClick={() => choose(dayOpen, s)}>
                  {SHIFT_AR[s]} ({info.cfg.shiftHours[s].start}–{info.cfg.shiftHours[s].end})
                  {max != null && <span className="small"> — اليوم: {c} من {max}{c >= max ? ' (مليان، الأولوية باللي سجّل الأول)' : ''}</span>}
                </button>
              )
            })}
            <button className="choice" onClick={() => choose(dayOpen, 'off')}>مش متاح</button>
            <button className="choice" onClick={() => choose(dayOpen, 'clear')}>امسح اليوم</button>
            <button className="btn secondary" onClick={() => setDayOpen(null)}>إلغاء</button>
          </div>
        </>
      )}
    </main>
  )
}
