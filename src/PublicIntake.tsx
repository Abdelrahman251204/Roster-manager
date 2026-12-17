// Public share-link intake: zero-friction phone journey.
// Open link -> find your name -> pick days -> submit. No activation/edit
// code to start/submit first time; an edit code is issued AFTER submission
// and required (with name) to edit later. R-18 rank preserved, edits audited.
import { Suspense, lazy, useEffect, useMemo, useRef, useState } from 'react'
import { api, copyText, toast, normalizeCustom, RULE_LABELS } from './api.ts'
import type { CustomRules } from './api.ts'
import { validatePreferences, blocking } from './rules.ts'
import type { DayEntry, Shift } from './rules.ts'
import { WEEKDAYS_AR, weekdayOf, shiftName, shiftColor, normalizeConfig, daysInMonthOf, monthLabelOf } from './domain.ts'
import { Icon, LogoMark, ThemeIcon } from './icons.tsx'
const StudentDemo = lazy(() => import('./StudentDemo.tsx'))
const hoursLabel = (s: any) => s ? `${s.start}–${s.end}${s.end <= s.start ? ' تاني يوم' : ''}` : ''

/** Two entry points, one form:
 *  - shareToken: public room link /r/:token (identify yourself first)
 *  - inviteToken: personal link /invite/:token (pre-identified, custom
 *    quotas/exemptions applied, submit goes to the invite endpoint) */
export default function PublicIntake({ shareToken = '', inviteToken, theme, toggleTheme }:
  { shareToken?: string; inviteToken?: string; theme?: string; toggleTheme?: () => void }) {
  const invite = !!inviteToken
  const [info, setInfo] = useState<any>(null)
  const [error, setError] = useState('')
  const [name, setName] = useState(() => localStorage.getItem(`roster_name_${shareToken}`) ?? '')
  const [phone, setPhone] = useState('')
  const [editCode, setEditCode] = useState('')
  const [needsCode, setNeedsCode] = useState(false)
  const [matches, setMatches] = useState<Array<{ id: string; name: string }>>([])
  const [person, setPerson] = useState<{ id: string; name: string; unlisted?: boolean } | null>(null)
  const [mode, setMode] = useState<'listed' | 'unlisted'>('listed')
  const [similar, setSimilar] = useState<Array<{ id: string; name: string }> | null>(null)
  const [entries, setEntries] = useState<DayEntry[]>([])
  const [counts, setCounts] = useState<Record<string, number>>({})
  const [dayOpen, setDayOpen] = useState<number | null>(null)
  const [sheetMsg, setSheetMsg] = useState('')
  const [result, setResult] = useState<any>(null)
  const [published, setPublished] = useState<any>(null)
  const [busy, setBusy] = useState(false)
  const [alreadySubmitted, setAlreadySubmitted] = useState(false)
  const [custom, setCustom] = useState<CustomRules | null>(null)
  const [showDemo, setShowDemo] = useState(false)
  const maybeDemo = () => {
    if (!localStorage.getItem('roster_demo_seen')) setShowDemo(true)
  }
  const closeDemo = () => { localStorage.setItem('roster_demo_seen', '1'); setShowDemo(false) }
  const searchTimer = useRef<any>(null)

  useEffect(() => {
    if (!invite) {
      api(`/api/public/${shareToken}`).then(setInfo).catch((e) => setError(e.message))
      return
    }
    // Personal invite: {roomName, project, person, config, custom, existing}
    api(`/api/invite/${inviteToken}`).then((r) => {
      const project = r.project ?? {}
      const month = project.month ?? r.month ?? new Date().toISOString().slice(0, 7)
      const cfg = normalizeConfig(r.config ?? r.cfg ?? project.config ?? {})
      const status = project.status ?? r.status
      setInfo({
        roomName: r.roomName ?? project.name ?? 'الروستر',
        month, monthLabel: r.monthLabel ?? project.monthLabel ?? monthLabelOf(month),
        daysInMonth: r.daysInMonth ?? project.daysInMonth ?? daysInMonthOf(month),
        // Invite links are owner-issued catch-up links: they keep working
        // after public intake closes (backend submit does not gate on it).
        cfg, closed: !project,
        inviteCatchUp: !!project && status !== 'intake_open',
        intakeClosesAt: project.intakeClosesAt ?? r.intakeClosesAt,
      })
      const p = r.person ?? {}
      setPerson({ id: p.id, name: p.name ?? p.fullName ?? '', unlisted: p.unlisted ?? p.reviewStatus === 'pending', pinned: !!p.pinned } as any)
      setName(p.name ?? p.fullName ?? '')
      setCustom(normalizeCustom(r.custom ?? p.custom))
      const existing = r.existing ?? r.submission ??
        (r.entries ? { entries: r.entries, submitted: true } : null)
      const existingEntries: DayEntry[] = Array.isArray(existing) ? existing : (existing?.entries ?? [])
      setEntries(existingEntries)
      setAlreadySubmitted(!!(existing && !Array.isArray(existing) &&
        (existing.submitted ?? existing.submittedAt ?? existingEntries.length)))
      setCounts(r.counts ?? {})
      if (project) maybeDemo()
    }).catch((e) => setError(
      e.status === 404 || e.status === 410
        ? 'اللينك الخاص ده مش شغال — يمكن اتلغى أو اتعمل لينك جديد بداله. كلّم أدمن الغرفة يبعتلك لينكك الجديد، أو سجّل من لينك الغرفة العام لو معاك.'
        : e.message))
  }, [shareToken, inviteToken])

  // Resume after interruption: keep a local draft of picked days per person.
  useEffect(() => {
    if (person && entries.length)
      localStorage.setItem(`roster_draft_${shareToken}_${person.id}`, JSON.stringify(entries))
  }, [entries, person, shareToken])

  const cfg = useMemo(() => info ? {
    shiftTypes: info.cfg.shiftTypes as Shift[],
    // Personal custom quotas override the room quotas for this student.
    quotas: { ...info.cfg.quotas, ...(custom?.quotas ?? {}) },
    maxShiftsPer7Days: info.cfg.maxShiftsPer7Days,
    maxConsecutiveDaysOff: info.cfg.maxConsecutiveDaysOff ?? 5,
    maxUnavailableDays: info.cfg.maxUnavailableDays, daysInMonth: info.daysInMonth,
    monthLabel: (info.monthLabel ?? '').split(' ')[0],
    shiftNames: Object.fromEntries((info.cfg.shifts ?? []).map((s: any) => [s.code, s.name])),
    restAfterShifts: (info.cfg.shifts ?? []).filter((s: any) => s.restAfter).map((s: any) => s.code),
  } : null, [info, custom])
  const violations = useMemo(() => {
    if (!cfg) return []
    const exempt = new Set(custom?.exemptions ?? [])
    return validatePreferences(entries, cfg).filter((v) => !exempt.has(v.code))
  }, [entries, cfg, custom])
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
      if (r.similar) { setSimilar(r.similar); return }
      if (r.candidates) { setMatches(r.candidates); return }
      if (r.needsCode) { setNeedsCode(true); setName(r.person.name); setError(r.message); return }
      setNeedsCode(false)
      setPerson(r.person)
      setCustom(normalizeCustom(r.custom ?? r.person?.custom ??
        (r.customQuotas ? { quotas: r.customQuotas, exemptions: r.exemptions ?? [] } : null)))
      setAlreadySubmitted(!!r.submitted)
      if (!r.published) maybeDemo()
      localStorage.setItem(`roster_name_${shareToken}`, r.person.name)
      const draft = localStorage.getItem(`roster_draft_${shareToken}_${r.person.id}`)
      const serverEntries: DayEntry[] = r.entries ?? []
      // Prefer the newer local draft only if the server has nothing yet.
      setEntries(serverEntries.length ? serverEntries : (draft ? JSON.parse(draft) : []))
      setCounts(r.counts ?? {})
      if (r.published) setPublished(r)
      toast(r.submitted ? `أهلًا ${r.person.name} — رغبتك المسجلة قدامك، عدّل وابعت تاني` : `أهلًا ${r.person.name} — اختار أيامك`)
    } catch (e: any) { setError(e.message) } finally { setBusy(false) }
  }
  async function identifyUnlisted(confirmUnlisted = false) {
    setBusy(true); setError('')
    try {
      const r = await api(`/api/public/${shareToken}/identify`,
        { body: { unlisted: true, name, phone, editCode, confirmUnlisted } })
      if (r.similar) { setSimilar(r.similar); return }
      setSimilar(null)
      if (r.needsCode) { setNeedsCode(true); setName(r.person.name); setError(r.message); return }
      setNeedsCode(false)
      setPerson(r.person)
      setCustom(normalizeCustom(r.custom ?? r.person?.custom ??
        (r.customQuotas ? { quotas: r.customQuotas, exemptions: r.exemptions ?? [] } : null)))
      setAlreadySubmitted(!!r.submitted)
      if (!r.published) maybeDemo()
      localStorage.setItem(`roster_name_${shareToken}`, r.person.name)
      const draft = localStorage.getItem(`roster_draft_${shareToken}_${r.person.id}`)
      const serverEntries: DayEntry[] = r.entries ?? []
      setEntries(serverEntries.length ? serverEntries : (draft ? JSON.parse(draft) : []))
      setCounts(r.counts ?? {})
      if (r.published) setPublished(r)
      toast(`أهلًا ${r.person.name} — اختار أيامك`)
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
      const r = invite
        ? await api(`/api/invite/${inviteToken}/submit`, { body: { entries } })
        : await api(`/api/public/${shareToken}/submit`,
            { body: { personId: person!.id, name: person!.name, phone, editCode, entries } })
      setResult(r)
      localStorage.removeItem(`roster_draft_${shareToken}_${person!.id}`)
      toast('رغبتك وصلت')
      scrollTo({ top: 0, behavior: 'smooth' })
    } catch (e: any) {
      setError(e.message + ' — اختياراتك محفوظة على الشاشة، جرّب تبعت تاني.')
    } finally { setBusy(false) }
  }
  if (error && !info) return <main className="wrap narrow"><div className="card">
    <div className="empty"><div className="empty-ic"><Icon name="link" size={32} /></div><div className="msg err">{error}</div>
    <p>اتأكد إن اللينك كامل زي ما وصلك، أو كلّم الأدمن يبعتلك اللينك الجديد.</p></div></div></main>
  if (!info) return <main className="wrap narrow"><div className="card">
    <div className="skeleton" style={{ height: 36, width: '60%' }} />
    <div className="skeleton" /><div className="skeleton" style={{ width: '80%' }} />
    <p className="small">بنجهّزلك صفحة التسجيل…</p></div></main>

  const quotas = { ...info.cfg.quotas, ...(custom?.quotas ?? {}) } as Partial<Record<Shift, number>>
  // Any explicitly-set custom quota is "special" even when the server has
  // already applied it into cfg.quotas (invite / identify payloads do).
  const customQuotaCodes = Object.keys(custom?.quotas ?? {})
  const countShift = (s: Shift) => entries.filter((e) => e.shift === s && !e.unavailable).length
  const offCount = entries.filter((e) => e.unavailable).length
  let max7 = 0
  for (let s = 1; s + 6 <= info.daysInMonth; s++)
    max7 = Math.max(max7, entries.filter((e) => e.shift && e.day >= s && e.day < s + 7).length)
  const step = result ? 3 : person ? 2 : 1

  return (
    <main className="wrap narrow">
      <div className="hero">
        <div className="logo"><LogoMark size={46} />
          <div><h1 style={{ margin: 0 }}>{info.roomName}</h1>
            <p className="sub" style={{ margin: 0 }}>
              {info.monthLabel ? `روستر ${info.monthLabel} · ` : ''}تسجيل الرغبات</p></div></div>
        {toggleTheme && <button className="icon-btn" onClick={toggleTheme} aria-label="الوضع الليلي">
          <ThemeIcon theme={theme} /></button>}
      </div>

      <div className="steps" aria-hidden>
        <i className={step >= 1 ? 'on' : ''} /><i className={step >= 2 ? 'on' : ''} /><i className={step >= 3 ? 'on' : ''} />
      </div>
      <p className="small" style={{ marginTop: -6 }}>
        {step === 1 ? 'خطوة 1 من 3 — اكتب اسمك' : step === 2
          ? (invite ? 'لينكك الخاص — اختار أيامك' : 'خطوة 2 من 3 — اختار أيامك')
          : 'خطوة 3 من 3 — خلصنا'}
      </p>

      <div className="card">
        <div className="shift-legend">
          {(info.cfg.shifts ?? []).map((s: any) => (
            <div key={s.code} className="legend-card">
              <span className="chip" style={{ background: s.color }}>{s.code}</span>
              <b>{s.name}</b>
              <span className="hours">{hoursLabel(s)}</span>
              {quotas[s.code] != null && <span className="small">حصتك {quotas[s.code]} في الشهر
                {customQuotaCodes.includes(s.code) && <> <span className="badge">حصة خاصة ليك</span></>}</span>}
              {s.restAfter && <span className="small">بيقفل تاني يوم راحة</span>}
            </div>
          ))}
        </div>
        <p className="sub">
          أقصى {info.cfg.maxShiftsPer7Days} شيفتات في أي 7 أيام،
          و{info.cfg.maxUnavailableDays} أيام «مش متاح» كحد أقصى.
          {info.intakeClosesAt && <><br />التسجيل بيقفل: {String(info.intakeClosesAt).replace('T', ' ').slice(0, 16)}</>}
          <br /><b>مفيش كود عشان تبدأ</b> — بعد ما تبعت هيطلعلك كود تعديل تحتفظ بيه لو عايز تعدّل بعدين.
        </p>
        {info.closed && <div className="msg warn">{invite
          ? 'لسه مفيش شهر مفتوح في الغرفة دي — كلّم الأدمن.'
          : 'التسجيل قفل. أي تعديل بقى من الأدمن — كلّمه على طول.'}</div>}
        {invite && info.inviteCatchUp && !result &&
          <div className="msg warn">التسجيل العام قفل، بس لينكك الخاص لسه شغال — كمّل وابعت عادي.</div>}
        {error && <div className="msg err">{error}</div>}
        {invite && person && !result && (
          <div className="msg ok">ده لينكك الخاص يا {person.name} — متعرّف عليك خلاص، اختار أيامك على طول.
            اللينك ده ليك إنت بس، ما تبعتهوش لحد تاني.
            {(person as any).pinned && <> إنت <b>مثبّت</b> في الروستر — أيامك النهائية ما بتتغيّرش في البناء.</>}</div>
        )}
        {custom && !result && (
          <div className="msg warn">
            <b>عندك قواعد خاصة متظبطة ليك:</b>
            {customQuotaCodes.length > 0 && <><br />حصصك: {customQuotaCodes
              .map((c) => info.cfg.quotas?.[c] != null && info.cfg.quotas[c] !== custom.quotas[c]
                ? `${sName(c)} ${custom.quotas[c]} بدل ${info.cfg.quotas[c]}`
                : `${sName(c)} ${custom.quotas[c]}`).join(' · ')}</>}
            {(custom.exemptions?.length ?? 0) > 0 && <><br />مستثنى من: {custom.exemptions
              .map((r) => RULE_LABELS[r] ?? r).join(' · ')}</>}
            {custom.reason && <><br />السبب: {custom.reason}</>}
          </div>
        )}

        {!invite && !person && !result && (
          <>
            <h2>إنت مين؟</h2>
            <div className="segmented" role="tablist" aria-label="نوع التسجيل">
              <button className={mode === 'listed' ? 'on' : ''}
                onClick={() => { setMode('listed'); setSimilar(null) }}>اسمي في القائمة</button>
              <button className={mode === 'unlisted' ? 'on' : ''}
                onClick={() => { setMode('unlisted'); setSimilar(null) }}>اسمي مش موجود</button>
            </div>
            {mode === 'unlisted' && (
              <div className="msg warn">انت مش موجود في القائمة اللي الأدمن رفعها — عادي، سجّل رغبتك
                هنا وهتتحفظ فورًا، وهتبان عند الأدمن بعلامة «مش في القائمة» عشان يراجعك ويضيفك.</div>
            )}
            <label>{mode === 'listed' ? 'الاسم بالثلاثي زي الكشف' : 'اسمك بالكامل'}</label>
            <input value={name}
              onChange={(e) => { setSimilar(null); mode === 'listed' ? onName(e.target.value) : setName(e.target.value) }}
              placeholder={mode === 'listed' ? 'ابدأ اكتب اسمك وهيظهرلك' : 'الاسم ثلاثي'}
              autoComplete="name" autoFocus={!name} />
            {mode === 'listed' && matches.length > 0 && (
              <div>{matches.map((m) => (
                <button key={m.id} className="choice" disabled={busy}
                  onClick={() => { setName(m.name); identify(m.id) }}>{m.name}</button>
              ))}</div>
            )}
            {similar && similar.length > 0 && (
              <div className="review-panel" style={{ marginTop: 14 }}>
                <b>في أسماء شبه اسمك في القائمة — يمكن انت واحد منهم؟</b>
                {similar.map((s) => (
                  <button key={s.id} className="choice" disabled={busy}
                    onClick={() => { setMode('listed'); setSimilar(null); setName(s.name); identify(s.id) }}>
                    {s.name} — ده أنا</button>
                ))}
                <button className="btn secondary big" style={{ marginTop: 10 }} disabled={busy}
                  onClick={() => identifyUnlisted(true)}>
                  لا، أنا مش حد منهم — كمّل كمش في القائمة</button>
              </div>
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
            {!similar && (
              <button className="btn big" style={{ marginTop: 16 }} disabled={busy || name.trim().length < 3}
                onClick={() => mode === 'listed' ? identify() : identifyUnlisted(false)}>
                {busy ? 'ثواني…'
                  : needsCode ? 'افتح رغبتي للتعديل'
                    : mode === 'listed' ? 'كمّل واختار أيامي' : 'سجّل رغبتي واختار أيامي'}</button>
            )}
            <p className="small">{mode === 'listed'
              ? 'اسمك مش ظاهر؟ دوس «اسمي مش موجود» فوق وسجّل عادي — رغبتك هتتسجل وهتبان عند الأدمن مميّزة.'
              : 'بعد ما تبعت هيطلعلك كود تعديل تحتفظ بيه، زي أي حد في القائمة بالظبط.'}</p>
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
            <div className="card-head"><h2 style={{ margin: 0 }}>أهلًا {person.name} — اختار أيامك</h2>
              <button className="btn small secondary" onClick={() => setShowDemo(true)}>إزاي أسجّل؟</button></div>
            {person.unlisted && <div className="msg warn">انت مش موجود في القائمة — رغبتك هتتسجل عادي
              وهتبان عند الأدمن مميّزة «مش في القائمة» لحد ما يعتمدك.</div>}
            {alreadySubmitted && <div className="msg ok">إنت مسجّل قبل كده، ودي رغبتك الحالية.
              عدّل اللي تحبه وابعت تاني — ترتيبك في الأولوية هيفضل زي أول مرة.</div>}
            <p className="small">دوس على أي يوم تختار شيفته، أو قول «مش متاح». اختياراتك بتتحفظ على موبايلك
              وانت شغال، فلو الصفحة قفلت ارجع هتلاقيها.</p>
            <div className="counters">
              {info.cfg.shiftTypes.map((s: Shift) => (
                <span key={s} className={'counter' + (quotas[s] != null && countShift(s) >= quotas[s]! ? ' full' : '')}>
                  <span className="shift-dot" style={{ background: sColor(s), display: 'inline-block', width: 11, height: 11, marginInlineEnd: 6 }} />
                  {sName(s)}: {countShift(s)}{quotas[s] != null ? ` من ${quotas[s]}` : ''}
                  {customQuotaCodes.includes(s) && <span className="badge">خاص</span>}</span>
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
                {busy ? 'بنبعت…' : alreadySubmitted ? 'ابعت التعديل' : 'ابعت رغبتي'}</button>
              <p className="small" style={{ textAlign: 'center', margin: '8px 0 0' }}>
                الأولوية باللي سجّل الأول — ولو عدّلت بعدين ترتيبك مش هيتغيّر.</p>
            </div>
          </>
        )}

        {result && (
          <div className="empty" style={{ paddingTop: 10 }}>
            <div className="empty-ic"><Icon name="check" size={34} /></div>
            <div className="msg ok" style={{ textAlign: 'right' }}><b>رغبتك وصلت.</b><br />{result.message}</div>
            {(result.warnings ?? []).map((w: any, i: number) =>
              <div key={i} className="msg warn" style={{ textAlign: 'right' }}>{w.message}</div>)}
            {result.editCode && <div className="edit-code-card">
              <p className="small" style={{ margin: 0 }}>كود التعديل بتاعك — احتفظ بيه، صوّره دلوقتي</p>
              <div className="code">{result.editCode}</div>
              <button className="btn" onClick={() => copyText(result.editCode)}>
                <Icon name="copy" size={17} /> انسخ الكود</button>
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
          <li>اسمك مش ظاهر؟ دوس «اسمي مش موجود» وسجّل عادي — رغبتك هتتحفظ وهتبان عند الأدمن مميّزة عشان يضيفك.</li>
          <li>أنواع الشيفتات المعتادة: مورنينج 08:00–14:00، لونج 08:00–17:00، نايت 20:00–08:00 تاني يوم — والمواعيد الفعلية لغرفتك مكتوبة فوق الجدول.</li>
          <li>غلطت في يوم؟ دوس عليه تاني وغيّره أو امسحه قبل ما تبعت.</li>
          <li>سجّلت وعايز تعدّل؟ افتح نفس اللينك، اكتب اسمك وكود التعديل اللي طلعلك، عدّل، وابعت — ترتيبك في الأولوية ثابت. نسيت الكود؟ كلّم أدمن الغرفة.</li>
          <li>يوم «مليان» معناه ناس كتير طلبته؛ رغبتك بتتسجل برضه والأولوية بالأسبق.</li>
          <li>أي مشكلة تانية: كلّم أدمن الغرفة.</li>
        </ul></details>

      {showDemo && person && <Suspense fallback={null}><StudentDemo onClose={closeDemo} /></Suspense>}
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
                  {sName(s)} ({hoursLabel(info.cfg.shiftHours[s])})
                  {picked && ' — مختار'}
                  {max != null && <span className="small"> — اليوم: {c} من {max}{c >= max ? ' (مليان، الأولوية باللي سجّل الأول)' : ''}</span>}
                </button>
              )
            })}
            <button className="choice" onClick={() => choose(dayOpen, 'off')}>مش متاح اليوم ده</button>
            <button className="choice" onClick={() => choose(dayOpen, 'clear')}>امسح اختيار اليوم</button>
            <button className="btn secondary big" onClick={() => setDayOpen(null)}>إلغاء</button>
          </div>
        </>
      )}
    </main>
  )
}
