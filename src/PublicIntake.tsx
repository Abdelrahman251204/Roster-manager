// Public share-link intake: zero-friction phone journey.
// Open link -> find your name -> pick days -> submit. No activation/edit
// code to start/submit first time; an edit code is issued AFTER submission
// and required (with name) to edit later. R-18 rank preserved, edits audited.
import { useEffect, useMemo, useRef, useState } from 'react'
import { api, copyText, toast } from './api.ts'
import { validatePreferences, blocking } from './rules.ts'
import type { DayEntry, Shift } from './rules.ts'
import { WEEKDAYS_AR, weekdayOf, shiftName, shiftColor } from './domain.ts'

export default function PublicIntake({ shareToken, theme, toggleTheme }:
  { shareToken: string; theme?: string; toggleTheme?: () => void }) {
  const [info, setInfo] = useState<any>(null)
  const [error, setError] = useState('')
  const [name, setName] = useState(() => localStorage.getItem(`roster_name_${shareToken}`) ?? '')
  const [phone, setPhone] = useState('')
  const [editCode, setEditCode] = useState('')
  const [needsCode, setNeedsCode] = useState(false)
  const [matches, setMatches] = useState<Array<{ id: string; name: string }>>([])
  const [person, setPerson] = useState<{ id: string; name: string } | null>(null)
  const [entries, setEntries] = useState<DayEntry[]>([])
  const [counts, setCounts] = useState<Record<string, number>>({})
  const [dayOpen, setDayOpen] = useState<number | null>(null)
  const [sheetMsg, setSheetMsg] = useState('')
  const [result, setResult] = useState<any>(null)
  const [published, setPublished] = useState<any>(null)
  const [busy, setBusy] = useState(false)
  const [alreadySubmitted, setAlreadySubmitted] = useState(false)
  const searchTimer = useRef<any>(null)

  useEffect(() => {
    api(`/api/public/${shareToken}`).then(setInfo).catch((e) => setError(e.message))
  }, [shareToken])

  // Resume after interruption: keep a local draft of picked days per person.
  useEffect(() => {
    if (person && entries.length)
      localStorage.setItem(`roster_draft_${shareToken}_${person.id}`, JSON.stringify(entries))
  }, [entries, person, shareToken])

  const cfg = useMemo(() => info ? {
    shiftTypes: info.cfg.shiftTypes as Shift[], quotas: info.cfg.quotas,
    maxShiftsPer7Days: info.cfg.maxShiftsPer7Days,
    maxConsecutiveDaysOff: info.cfg.maxConsecutiveDaysOff ?? 5,
    maxUnavailableDays: info.cfg.maxUnavailableDays, daysInMonth: info.daysInMonth,
    monthLabel: (info.monthLabel ?? '').split(' ')[0],
    shiftNames: Object.fromEntries((info.cfg.shifts ?? []).map((s: any) => [s.code, s.name])),
    restAfterShifts: (info.cfg.shifts ?? []).filter((s: any) => s.restAfter).map((s: any) => s.code),
  } : null, [info])
  const violations = useMemo(() => (cfg ? validatePreferences(entries, cfg) : []), [entries, cfg])
  const entryOf = (d: number) => entries.find((e) => e.day === d)
  const sName = (code: string) => shiftName(info?.cfg, code)
  const sColor = (code: string) => shiftColor(info?.cfg, code)

  function onName(v: string) {
    setName(v)
    clearTimeout(searchTimer.current)
    if (v.trim().length >= 3) {
      searchTimer.current = setTimeout(async () => {
        const r = await api(`/api/public/${shareToken}/autocomplete`, { body: { q: v } })
          .catch(() => ({ matches: [] }))
        setMatches(r.matches)
      }, 220)
    } else setMatches([])
  }
  async function identify(personId?: string) {
    setBusy(true); setError('')
    try {
      const r = await api(`/api/public/${shareToken}/identify`, { body: { personId, name, phone, editCode } })
      if (r.candidates) { setMatches(r.candidates); return }
      if (r.needsCode) { setNeedsCode(true); setName(r.person.name); setError(r.message); return }
      setNeedsCode(false)
      setPerson(r.person)
      setAlreadySubmitted(!!r.submitted)
      localStorage.setItem(`roster_name_${shareToken}`, r.person.name)
      const draft = localStorage.getItem(`roster_draft_${shareToken}_${r.person.id}`)
      const serverEntries: DayEntry[] = r.entries ?? []
      // Prefer the newer local draft only if the server has nothing yet.
      setEntries(serverEntries.length ? serverEntries : (draft ? JSON.parse(draft) : []))
      setCounts(r.counts ?? {})
      if (r.published) setPublished(r)
      toast(r.submitted ? `أهلًا ${r.person.name} — رغبتك المسجلة قدامك، عدّل وابعت تاني` : `أهلًا ${r.person.name} 👋 اختار أيامك`)
    } catch (e: any) { setError(e.message) } finally { setBusy(false) }
  }
  function choose(day: number, choice: Shift | 'off' | 'clear') {
    const next = entries.filter((e) => e.day !== day)
    if (choice === 'off') next.push({ day, unavailable: true })
    else if (choice !== 'clear') next.push({ day, shift: choice })
    next.sort((a, b) => a.day - b.day)
    if (cfg) {
      const bad = blocking(validatePreferences(next, cfg)).filter((v) => v.code !== 'R-14')
      const mine = bad.find((v) => v.day === day) ?? bad[0]
      if (mine && choice !== 'clear') { setSheetMsg(mine.message); return }
    }
    setSheetMsg(''); setEntries(next); setDayOpen(null)
  }
  async function submit() {
    if (busy) return // double-tap safe; server is idempotent per person anyway
    setBusy(true); setError('')
    try {
      const r = await api(`/api/public/${shareToken}/submit`,
        { body: { personId: person!.id, name: person!.name, phone, editCode, entries } })
      setResult(r)
      localStorage.removeItem(`roster_draft_${shareToken}_${person!.id}`)
      toast('رغبتك وصلت ✓')
      scrollTo({ top: 0, behavior: 'smooth' })
    } catch (e: any) {
      setError(e.message + ' — اختياراتك محفوظة على الشاشة، جرّب تبعت تاني.')
    } finally { setBusy(false) }
  }
  async function addMe() {
    setBusy(true)
    try {
      const r = await api(`/api/public/${shareToken}/add-me`, { body: { name, phone } })
      setResult({ message: r.message, warnings: [] })
    } catch (e: any) { setError(e.message) } finally { setBusy(false) }
  }

  if (error && !info) return <main className="wrap narrow"><div className="card">
    <div className="empty"><span className="big">🔗</span><div className="msg err">{error}</div>
    <p>اتأكد إن اللينك كامل زي ما وصلك، أو كلّم الأدمن يبعتلك اللينك الجديد.</p></div></div></main>
  if (!info) return <main className="wrap narrow"><div className="card">
    <div className="skeleton" style={{ height: 36, width: '60%' }} />
    <div className="skeleton" /><div className="skeleton" style={{ width: '80%' }} />
    <p className="small">بنجهّزلك صفحة التسجيل…</p></div></main>

  const quotas = info.cfg.quotas as Partial<Record<Shift, number>>
  const countShift = (s: Shift) => entries.filter((e) => e.shift === s && !e.unavailable).length
  const offCount = entries.filter((e) => e.unavailable).length
  let max7 = 0
  for (let s = 1; s + 6 <= info.daysInMonth; s++)
    max7 = Math.max(max7, entries.filter((e) => e.shift && e.day >= s && e.day < s + 7).length)
  const step = result ? 3 : person ? 2 : 1
  const restNames = (info.cfg.shifts ?? []).filter((s: any) => s.restAfter).map((s: any) => s.name)

  return (
    <main className="wrap narrow">
      <div className="hero">
        <div className="logo"><div className="logo-mark">🗓️</div>
          <div><h1 style={{ margin: 0 }}>{info.roomName}</h1>
            <p className="sub" style={{ margin: 0 }}>
              {info.monthLabel ? `روستر ${info.monthLabel} · ` : ''}تسجيل الرغبات</p></div></div>
        {toggleTheme && <button className="icon-btn" onClick={toggleTheme} aria-label="الوضع الليلي">
          {theme === 'dark' ? '☀️' : '🌙'}</button>}
      </div>

      <div className="steps" aria-hidden>
        <i className={step >= 1 ? 'on' : ''} /><i className={step >= 2 ? 'on' : ''} /><i className={step >= 3 ? 'on' : ''} />
      </div>
      <p className="small" style={{ marginTop: -6 }}>
        {step === 1 ? '١ من ٣ — اكتب اسمك' : step === 2 ? '٢ من ٣ — اختار أيامك' : '٣ من ٣ — خلصنا ✓'}
      </p>

      <div className="card">
        <p className="sub">
          {(info.cfg.shifts ?? []).map((s: any) =>
            `${s.name} ${s.start}–${s.end}${quotas[s.code] != null ? ` (حصتك ${quotas[s.code]})` : ''}`).join(' · ')}
          {restNames.length > 0 && <><br />ال{restNames.join(' وال')} بيقفل اليوم اللي بعده (راحة).</>}
          <br />أقصى {info.cfg.maxShiftsPer7Days} شيفتات في أي 7 أيام،
          و{info.cfg.maxUnavailableDays} أيام «مش متاح» كحد أقصى.
          {info.intakeClosesAt && <><br />التسجيل بيقفل: {String(info.intakeClosesAt).replace('T', ' ').slice(0, 16)}</>}
          <br /><b>مفيش كود عشان تبدأ</b> — بعد ما تبعت هيطلعلك كود تعديل تحتفظ بيه لو عايز تعدّل بعدين.
        </p>
        {info.closed && <div className="msg warn">التسجيل قفل. أي تعديل بقى من الأدمن — كلّمه على طول.</div>}
        {error && <div className="msg err">{error}</div>}

        {!person && !result && (
          <>
            <h2>إنت مين؟</h2>
            <label>الاسم بالثلاثي زي الكشف</label>
            <input value={name} onChange={(e) => onName(e.target.value)}
              placeholder="ابدأ اكتب اسمك وهيظهرلك" autoComplete="name" autoFocus={!name} />
            {matches.length > 0 && (
              <div>{matches.map((m) => (
                <button key={m.id} className="choice" disabled={busy}
                  onClick={() => { setName(m.name); identify(m.id) }}>👤 {m.name}</button>
              ))}</div>
            )}
            {needsCode && <>
              <label>كود التعديل (طلعلك بعد ما سجّلت)</label>
              <input value={editCode} onChange={(e) => setEditCode(e.target.value.toUpperCase())}
                placeholder="K-001-AB12" dir="ltr" style={{ textAlign: 'left' }} autoFocus />
              <p className="small">نسيت الكود؟ كلّم أدمن الغرفة — يقدر يجيبهولك أو يعملك واحد جديد.</p>
            </>}
            <label>الموبايل (اختياري — عشان الأدمن يوصلك لو احتاج)</label>
            <input value={phone} onChange={(e) => setPhone(e.target.value)}
              inputMode="tel" autoComplete="tel" placeholder="01xxxxxxxxx" />
            <button className="btn big" style={{ marginTop: 16 }} disabled={busy || name.trim().length < 3}
              onClick={() => identify()}>
              {busy ? 'ثواني…' : needsCode ? 'افتح رغبتي للتعديل ←' : 'كمّل واختار أيامي ←'}</button>
            <button className="btn secondary big" style={{ marginTop: 10 }}
              disabled={busy || name.trim().length < 3} onClick={addMe}>
              اسمي مش في الكشف — ابعت طلب إضافة</button>
            <p className="small">اسمك مش ظاهر؟ اتأكد من كتابته زي الكلية بالظبط،
              ولو لسه مش موجود ابعت طلب إضافة والأدمن هيضيفك.</p>
          </>
        )}

        {person && published?.published && (
          <>
            <h2>أيامك في الروستر يا {person.name} 🎉</h2>
            {published.fulfilment?.pct != null &&
              <p>رغبتك اتحققت {published.fulfilment.matched} من {published.fulfilment.requested} ({published.fulfilment.pct}%)</p>}
            <div className="monthgrid">
              {Array.from({ length: info.daysInMonth }, (_, i) => i + 1).map((d) => {
                const a = published.myDays.find((x: any) => x.day === d)
                const pref = entries.find((e) => e.day === d)
                return (
                  <div key={d} className={'daycell' + ([5, 6].includes(weekdayOf(info.month, d)) ? ' weekend' : '')}>
                    <div className="d">{d}</div><div className="wd">{WEEKDAYS_AR[weekdayOf(info.month, d)]}</div>
                    {a && <span className="chip" style={{ background: sColor(a.shift) }}>{sName(a.shift)}</span>}
                    {a && pref?.shift && pref.shift !== a.shift &&
                      <div className="small">اتغيّر: طلبت {sName(pref.shift)}</div>}
                  </div>
                )
              })}
            </div>
            <button className="btn secondary big" style={{ marginTop: 14 }} onClick={() => copyText(
              [...published.myDays].sort((a: any, b: any) => a.day - b.day)
                .map((a: any) => `${WEEKDAYS_AR[weekdayOf(info.month, a.day)]} ${a.day} ${info.monthLabel}: ${sName(a.shift)}`).join('\n'))}>
              انسخ أيامي</button>
          </>
        )}

        {person && !published?.published && !result && (
          <>
            <h2>أهلًا {person.name} — اختار أيامك</h2>
            {alreadySubmitted && <div className="msg ok">إنت مسجّل قبل كده، ودي رغبتك الحالية.
              عدّل اللي تحبه وابعت تاني — ترتيبك في الأولوية هيفضل زي أول مرة.</div>}
            <p className="small">دوس على أي يوم تختار شيفته، أو قول «مش متاح». اختياراتك بتتحفظ على موبايلك
              وانت شغال، فلو الصفحة قفلت ارجع هتلاقيها.</p>
            <div className="counters">
              {info.cfg.shiftTypes.map((s: Shift) => (
                <span key={s} className={'counter' + (quotas[s] != null && countShift(s) >= quotas[s]! ? ' full' : '')}>
                  <span className="shift-dot" style={{ background: sColor(s), display: 'inline-block', width: 11, height: 11, marginInlineEnd: 6 }} />
                  {sName(s)}: {countShift(s)}{quotas[s] != null ? ` من ${quotas[s]}` : ''}</span>
              ))}
              <span className={'counter' + (offCount >= info.cfg.maxUnavailableDays ? ' full' : '')}>
                مش متاح: {offCount} من {info.cfg.maxUnavailableDays}</span>
              <span className={'counter' + (max7 >= info.cfg.maxShiftsPer7Days ? ' full' : '')}>
                في أي 7 أيام: {max7} من {info.cfg.maxShiftsPer7Days}</span>
            </div>
            <div className="monthgrid">
              {Array.from({ length: info.daysInMonth }, (_, i) => i + 1).map((d) => {
                const e = entryOf(d)
                const full = e?.shift && (counts[`${d}|${e.shift}`] ?? 0) > (info.cfg.daily?.[e.shift]?.max ?? 999)
                return (
                  <button key={d} disabled={info.closed}
                    className={'daycell' + ([5, 6].includes(weekdayOf(info.month, d)) ? ' weekend' : '')
                      + (e?.unavailable ? ' off' : '') + (e?.shift ? ' picked' : '')}
                    onClick={() => { setDayOpen(d); setSheetMsg('') }}>
                    <div className="d">{d}</div>
                    <div className="wd">{WEEKDAYS_AR[weekdayOf(info.month, d)]}</div>
                    {e?.shift && <span className="chip" style={{ background: sColor(e.shift) }}>{sName(e.shift)}</span>}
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
                .map((e) => `${e.day} ${sName(e.shift!)}`).join('، ') || 'لسه ما اخترتش أيام — دوس على الأيام اللي عايزها فوق.'}
              {offCount > 0 && <><br />مش متاح: {entries.filter((e) => e.unavailable).map((e) => e.day).join('، ')}</>}
            </p>
            {blocking(violations).filter((v) => v.code !== 'R-14').map((v, i) =>
              <div key={i} className="msg err">{v.message}</div>)}
            <div className="sticky-actions">
              <button className="btn big" disabled={busy || info.closed || blocking(violations).length > 0}
                onClick={submit}>
                {busy ? 'بنبعت…' : alreadySubmitted ? 'ابعت التعديل' : 'ابعت رغبتي ✓'}</button>
              <p className="small" style={{ textAlign: 'center', margin: '8px 0 0' }}>
                الأولوية باللي سجّل الأول — ولو عدّلت بعدين ترتيبك مش هيتغيّر.</p>
            </div>
          </>
        )}

        {result && (
          <div className="empty" style={{ paddingTop: 10 }}>
            <span className="big">✅</span>
            <div className="msg ok" style={{ textAlign: 'right' }}><b>رغبتك وصلت.</b><br />{result.message}</div>
            {(result.warnings ?? []).map((w: any, i: number) =>
              <div key={i} className="msg warn" style={{ textAlign: 'right' }}>{w.message}</div>)}
            {result.editCode && <div className="card" style={{ textAlign: 'center', margin: '14px 0' }}>
              <p className="small" style={{ margin: 0 }}>كود التعديل بتاعك — احتفظ بيه 📸</p>
              <div dir="ltr" style={{ fontSize: 34, fontWeight: 900, letterSpacing: 2, margin: '8px 0' }}>
                {result.editCode}</div>
              <button className="btn" onClick={() => copyText(result.editCode)}>انسخ الكود</button>
              <p className="small">صوّره سكرين شوت أو احفظه في نوتة. هتحتاجه مع اسمك لو عايز تعدّل رغبتك.
                نسيته؟ أدمن الغرفة يقدر يجيبهولك.</p>
            </div>}
            <p className="small">عايز تعدّل؟ ارجع من نفس اللينك، اكتب اسمك وكود التعديل.
              ولما الروستر يتنشر هتشوف أيامك من نفس اللينك.</p>
          </div>
        )}
      </div>

      <details className="help"><summary>محتاج مساعدة؟</summary>
        <ul>
          <li>اسمك مش ظاهر؟ اكتبه بالثلاثي زي كشف الكلية، أو ابعت «طلب إضافة».</li>
          <li>غلطت في يوم؟ دوس عليه تاني وغيّره أو امسحه قبل ما تبعت.</li>
          <li>سجّلت وعايز تعدّل؟ افتح نفس اللينك، اكتب اسمك وكود التعديل اللي طلعلك، عدّل، وابعت — ترتيبك في الأولوية ثابت. نسيت الكود؟ كلّم أدمن الغرفة.</li>
          <li>يوم «مليان» معناه ناس كتير طلبته؛ رغبتك بتتسجل برضه والأولوية بالأسبق.</li>
          <li>أي مشكلة تانية: كلّم أدمن الغرفة.</li>
        </ul></details>

      {dayOpen != null && (
        <>
          <div className="scrim" onClick={() => setDayOpen(null)} />
          <div className="sheet" role="dialog" aria-label={`يوم ${dayOpen}`}>
            <h2>{WEEKDAYS_AR[weekdayOf(info.month, dayOpen)]} {dayOpen} {info.monthLabel}</h2>
            {sheetMsg && <div className="msg err">{sheetMsg}</div>}
            {(info.cfg.shiftTypes as Shift[]).map((s) => {
              const c = counts[`${dayOpen}|${s}`] ?? 0
              const max = info.cfg.daily?.[s]?.max
              const picked = entryOf(dayOpen)?.shift === s
              return (
                <button key={s} className="choice" onClick={() => choose(dayOpen, s)}
                  style={picked ? { borderColor: sColor(s), background: sColor(s) + '18' } : {}}>
                  <span className="shift-dot" style={{ background: sColor(s), display: 'inline-block', marginInlineEnd: 8 }} />
                  {sName(s)} ({info.cfg.shiftHours[s].start}–{info.cfg.shiftHours[s].end})
                  {picked && ' ✓ مختار'}
                  {max != null && <span className="small"> — اليوم: {c} من {max}{c >= max ? ' (مليان، الأولوية باللي سجّل الأول)' : ''}</span>}
                </button>
              )
            })}
            <button className="choice" onClick={() => choose(dayOpen, 'off')}>🚫 مش متاح اليوم ده</button>
            <button className="choice" onClick={() => choose(dayOpen, 'clear')}>امسح اختيار اليوم</button>
            <button className="btn secondary big" onClick={() => setDayOpen(null)}>إلغاء</button>
          </div>
        </>
      )}
    </main>
  )
}
