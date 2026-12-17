// Fully-custom room settings editor: presets are only a starting point.
// Every parameter (shifts, hours, quotas, coverage incl. per-weekday,
// rule thresholds/toggles, bands, rotation departments, intake window)
// is editable here; the server re-validates with validateConfig().
import { useMemo, useState } from 'react'
import { normalizeConfig, validateConfig, WEEKDAYS_AR, SHIFT_COLORS } from './domain.ts'
import type { RoomConfig, ShiftDef } from './domain.ts'
import { Icon } from './icons.tsx'

const STANDARD_SHIFTS: ShiftDef[] = [
  { code: 'M', name: 'مورنينج', start: '08:00', end: '14:00', quota: 4, min: 5, max: 7, color: '#d97706', restAfter: false },
  { code: 'L', name: 'لونج', start: '08:00', end: '17:00', quota: 10, min: 14, max: 17, color: '#2563eb', restAfter: false },
  { code: 'N', name: 'نايت', start: '20:00', end: '08:00', quota: 4, min: 5, max: 7, color: '#7c3aed', restAfter: true },
]

export const RULE_CATALOG: Array<[string, string]> = [
  ['R-01', 'مينفعش نفس الشيفت اللي بيقفل اليوم اللي بعده مرتين ورا بعض'],
  ['R-02', 'الشيفت اللي بيقفل اليوم اللي بعده (زي النايت)'],
  ['R-03', 'حد حصة الشيفت لكل شخص'], ['R-04', 'حد حصة النايت لكل شخص'],
  ['R-05', 'أقصى شيفتات في أي 7 أيام'], ['R-06', 'تحذير: أيام فاضية كتير ورا بعض'],
  ['R-08', 'مش متاح + شيفت في نفس اليوم'], ['R-09', 'شيفت مش مفعّل في الغرفة'],
  ['R-10', 'يوم بره الشهر'], ['R-11', 'بعد قفل التسجيل'], ['R-12', 'نفس اليوم مرتين'],
  ['R-13', 'يوم مليان (تحذير، ما بيمنعش)'], ['R-14', 'تسجيل فاضي'],
  ['R-15', 'الاسم مش في الكشف'], ['R-16', 'اختلاف عن الـ mirror'],
  ['R-17', 'حد أيام مش متاح'], ['R-18', 'الأولوية باللي سجّل الأول'],
]

const num = (v: string) => (v === '' ? 0 : Number(v))

export function ConfigEditor({ cfg, onChange, compact }: {
  cfg: RoomConfig; onChange: (c: RoomConfig) => void; compact?: boolean
}) {
  const [openShift, setOpenShift] = useState<string | null>(cfg.shifts[0]?.code ?? null)
  const errors = useMemo(() => validateConfig(cfg), [cfg])
  const set = (patch: Partial<RoomConfig>) => onChange(normalizeConfig({ ...cfg, ...patch }))
  const setShift = (i: number, patch: Partial<ShiftDef>) =>
    set({ shifts: cfg.shifts.map((s, j) => (j === i ? { ...s, ...patch } : s)) })
  const addShift = () => {
    const used = new Set(cfg.shifts.map((s) => s.code))
    let code = 'S' + (cfg.shifts.length + 1)
    while (used.has(code)) code += 'X'
    set({ shifts: [...cfg.shifts, {
      code, name: 'شيفت جديد', start: '08:00', end: '14:00', quota: 4, min: 2, max: 5,
      color: SHIFT_COLORS[cfg.shifts.length % SHIFT_COLORS.length], restAfter: false,
    }] })
    setOpenShift(code)
  }
  const removeShift = (i: number) => set({ shifts: cfg.shifts.filter((_, j) => j !== i) })

  return (
    <div className="cfg-editor">
      <div className="cfg-head">
        <h3>الشيفتات ({cfg.shifts.length})</h3>
        <button type="button" className="btn small secondary" onClick={addShift} disabled={cfg.shifts.length >= 8}>
          <Icon name="plus" size={16} /> ضيف شيفت</button>
      </div>
      <p className="small">المعتاد: مورنينج 08:00–14:00، لونج 08:00–17:00، نايت 20:00–08:00 تاني يوم —
        وكل حاجة قابلة للتعديل. «بيقفل اليوم اللي بعده» زي النايت: اللي ياخده لازم يريّح تاني يوم.</p>
      {STANDARD_SHIFTS.filter((s) => !cfg.shifts.some((x) => x.code === s.code)).length > 0 && (
        <div className="row" style={{ marginBottom: 12 }}>
          {STANDARD_SHIFTS.filter((s) => !cfg.shifts.some((x) => x.code === s.code)).map((s) => (
            <button key={s.code} type="button" className="btn small secondary"
              onClick={() => { set({ shifts: [...cfg.shifts, { ...s }] }); setOpenShift(s.code) }}>
              <Icon name="plus" size={16} /> ضيف {s.name} ({s.start}–{s.end}{s.end <= s.start ? ' تاني يوم' : ''})
            </button>
          ))}
        </div>
      )}
      {cfg.shifts.map((s, i) => (
        <div key={i} className="shift-card" style={{ borderInlineStartColor: s.color }}>
          <button type="button" className="shift-head" onClick={() => setOpenShift(openShift === s.code ? null : s.code)}>
            <span className="shift-dot" style={{ background: s.color }} />
            <b>{s.name}</b> <span className="badge">{s.code}</span>
            <span className="small">{s.start}–{s.end}{s.end <= s.start ? ' تاني يوم' : ''} · حصة {s.quota} · تغطية {s.min}–{s.max}
              {s.restAfter ? ' · بيقفل اللي بعده' : ''}</span>
            <span className="chev"><Icon name="chevDown" size={18} /></span>
          </button>
          {openShift === s.code && (
            <div className="shift-body">
              <div className="grid2">
                <div><label>اسم الشيفت</label>
                  <input value={s.name} onChange={(e) => setShift(i, { name: e.target.value })} /></div>
                <div><label>الكود (بيظهر في الجدول والإكسل)</label>
                  <input value={s.code} dir="ltr" maxLength={4}
                    onChange={(e) => setShift(i, { code: e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, '') })} /></div>
                <div><label>من</label>
                  <input type="time" value={s.start} onChange={(e) => setShift(i, { start: e.target.value })} /></div>
                <div><label>لـ</label>
                  <input type="time" value={s.end} onChange={(e) => setShift(i, { end: e.target.value })} /></div>
                <div><label>حصة كل شخص في الشهر</label>
                  <input type="number" min={0} max={31} value={s.quota}
                    onChange={(e) => setShift(i, { quota: num(e.target.value) })} /></div>
                <div><label>لون الشيفت</label>
                  <div className="row">
                    <input type="color" value={s.color} style={{ width: 56, padding: 4 }}
                      onChange={(e) => setShift(i, { color: e.target.value })} />
                    {SHIFT_COLORS.map((c) => (
                      <button key={c} type="button" aria-label={c} className={'swatch' + (s.color === c ? ' on' : '')}
                        style={{ background: c }} onClick={() => setShift(i, { color: c })} />
                    ))}
                  </div></div>
                <div><label>تغطية يومية: حد أدنى</label>
                  <input type="number" min={0} value={s.min}
                    onChange={(e) => setShift(i, { min: num(e.target.value) })} /></div>
                <div><label>تغطية يومية: حد أقصى</label>
                  <input type="number" min={0} value={s.max}
                    onChange={(e) => setShift(i, { max: num(e.target.value) })} /></div>
              </div>
              <label className="check">
                <input type="checkbox" checked={s.restAfter}
                  onChange={(e) => setShift(i, { restAfter: e.target.checked })} />
                بيقفل اليوم اللي بعده (راحة إجبارية، ومينفعش اتنين ورا بعض)</label>
              <details className="weekday-box">
                <summary>تغطية مختلفة حسب يوم الأسبوع (اختياري)</summary>
                <div className="weekday-grid">
                  {WEEKDAYS_AR.map((wd, d) => {
                    const r = s.byWeekday?.[String(d)]
                    return (
                      <div key={d} className="weekday-cell">
                        <label className="check">
                          <input type="checkbox" checked={!!r} onChange={(e) => {
                            const bw = { ...(s.byWeekday ?? {}) }
                            if (e.target.checked) bw[String(d)] = { min: s.min, max: s.max }
                            else delete bw[String(d)]
                            setShift(i, { byWeekday: Object.keys(bw).length ? bw : undefined })
                          }} /> {wd}</label>
                        {r && <div className="row">
                          <input type="number" min={0} value={r.min} aria-label={`${wd} أدنى`}
                            onChange={(e) => setShift(i, { byWeekday: { ...s.byWeekday, [String(d)]: { ...r, min: num(e.target.value) } } })} />
                          <span>–</span>
                          <input type="number" min={0} value={r.max} aria-label={`${wd} أقصى`}
                            onChange={(e) => setShift(i, { byWeekday: { ...s.byWeekday, [String(d)]: { ...r, max: num(e.target.value) } } })} />
                        </div>}
                      </div>
                    )
                  })}
                </div>
              </details>
              {cfg.shifts.length > 1 &&
                <button type="button" className="btn small danger" onClick={() => removeShift(i)}>امسح الشيفت ده</button>}
            </div>
          )}
        </div>
      ))}

      <h3>حدود وقواعد عامة</h3>
      <div className="grid2">
        <div><label>أقصى شيفتات في أي 7 أيام (R-05)</label>
          <input type="number" min={1} max={7} value={cfg.maxShiftsPer7Days}
            onChange={(e) => set({ maxShiftsPer7Days: num(e.target.value) })} /></div>
        <div><label>أقصى أيام «مش متاح» (R-17)</label>
          <input type="number" min={0} max={31} value={cfg.maxUnavailableDays}
            onChange={(e) => set({ maxUnavailableDays: num(e.target.value) })} /></div>
        <div><label>تحذير لو الأيام الفاضية ورا بعض عدّت (R-06)</label>
          <input type="number" min={0} max={31} value={cfg.maxConsecutiveDaysOff}
            onChange={(e) => set({ maxConsecutiveDaysOff: num(e.target.value) })} /></div>
        <div><label>التسجيل يقفل قبل بداية الشهر بكام يوم؟</label>
          <input type="number" min={0} max={60} value={cfg.intake.closeDaysBefore}
            onChange={(e) => set({ intake: { ...cfg.intake, closeDaysBefore: num(e.target.value) } })} /></div>
      </div>
      <label className="check">
        <input type="checkbox" checked={cfg.intake.allowEdits}
          onChange={(e) => set({ intake: { ...cfg.intake, allowEdits: e.target.checked } })} />
        الناس تقدر تعدّل رغبتها بعد التسجيل من نفس اللينك بالاسم + كود التعديل اللي طلعلهم لحد قفل التسجيل</label>

      <h3>نطاقات نسبة التحقيق</h3>
      <div className="grid3">
        <div><label>أخضر لو النسبة فوق %</label>
          <input type="number" min={0} max={100} value={cfg.bands.greenAbove}
            onChange={(e) => set({ bands: { ...cfg.bands, greenAbove: num(e.target.value) } })} /></div>
        <div><label>أصفر من %</label>
          <input type="number" min={0} max={100} value={cfg.bands.yellowMin}
            onChange={(e) => set({ bands: { ...cfg.bands, yellowMin: num(e.target.value) } })} /></div>
        <div><label>أصفر لحد %</label>
          <input type="number" min={0} max={100} value={cfg.bands.yellowMax}
            onChange={(e) => set({ bands: { ...cfg.bands, yellowMax: num(e.target.value) } })} /></div>
      </div>
      <p className="small">غير الأخضر والأصفر بيبقى أبيض. الافتراضي بتاع الـ PRD: أخضر فوق 90، أصفر 70–80.</p>

      <h3>الروتيشن على الأقسام</h3>
      <label className="check">
        <input type="checkbox" checked={!!cfg.rotation} onChange={(e) => set({
          rotation: e.target.checked
            ? { departments: ['قسم 1', 'قسم 2'], quotaPerPerson: { 'قسم 1': 7, 'قسم 2': 7 } } : null,
        })} /> الروتيشن شغال (الأقسام بتتوزع بعد الشيفتات)</label>
      {cfg.rotation && (
        <div className="dept-list">
          {cfg.rotation.departments.map((d, i) => (
            <div key={i} className="row dept-row">
              <input value={d} placeholder="اسم القسم" onChange={(e) => {
                const departments = cfg.rotation!.departments.map((x, j) => (j === i ? e.target.value : x))
                const quotaPerPerson = { ...cfg.rotation!.quotaPerPerson }
                quotaPerPerson[e.target.value] = quotaPerPerson[d] ?? 0
                if (e.target.value !== d) delete quotaPerPerson[d]
                set({ rotation: { departments, quotaPerPerson } })
              }} />
              <input type="number" min={0} max={31} style={{ maxWidth: 110 }} value={cfg.rotation!.quotaPerPerson[d] ?? 0}
                aria-label={`حصة ${d}`}
                onChange={(e) => set({ rotation: { ...cfg.rotation!,
                  quotaPerPerson: { ...cfg.rotation!.quotaPerPerson, [d]: num(e.target.value) } } })} />
              <span className="small">لكل شخص</span>
              <button type="button" className="btn small danger" onClick={() => {
                const departments = cfg.rotation!.departments.filter((_, j) => j !== i)
                const quotaPerPerson = { ...cfg.rotation!.quotaPerPerson }; delete quotaPerPerson[d]
                set({ rotation: { departments, quotaPerPerson } })
              }}>امسح</button>
            </div>
          ))}
          <button type="button" className="btn small secondary" onClick={() => {
            const name = `قسم ${cfg.rotation!.departments.length + 1}`
            set({ rotation: { departments: [...cfg.rotation!.departments, name],
              quotaPerPerson: { ...cfg.rotation!.quotaPerPerson, [name]: 0 } } })
          }}>+ ضيف قسم</button>
          <p className="small">مجموع حصص الأقسام: {cfg.rotation.departments
            .reduce((a, d) => a + (cfg.rotation!.quotaPerPerson[d] ?? 0), 0)} — الأحسن يساوي مجموع حصص الشيفتات
            ({cfg.shifts.reduce((a, s) => a + s.quota, 0)}) عشان التوزيع يطلع مظبوط.</p>
        </div>
      )}

      {!compact && <>
        <h3>كتالوج القواعد (تفعيل/إيقاف لكل غرفة)</h3>
        <div className="grid2">
          {RULE_CATALOG.map(([code, label]) => (
            <label key={code} className="check rule-check">
              <input type="checkbox" checked={!cfg.disabledRules.includes(code)}
                onChange={(e) => set({ disabledRules: e.target.checked
                  ? cfg.disabledRules.filter((c) => c !== code) : [...cfg.disabledRules, code] })} />
              <b>{code}</b> {label}
            </label>
          ))}
        </div>
      </>}

      {errors.length > 0 && (
        <div className="msg err">{errors.map((e) => `• ${e}`).join('\n')}</div>
      )}
    </div>
  )
}

/** Friendly people input: paste one name per line (optional phone), manual
 *  add, or JSON/file. Returns names in the API shape. */
export function NamesInput({ value, onChange }: {
  value: Array<{ name: string; phone?: string }>
  onChange: (v: Array<{ name: string; phone?: string }>) => void
}) {
  const [mode, setMode] = useState<'paste' | 'manual' | 'json'>('paste')
  const [text, setText] = useState('')
  const [one, setOne] = useState({ name: '', phone: '' })
  const [jsonText, setJsonText] = useState('')
  const [err, setErr] = useState('')

  const parseLines = (s: string) => s.split(/\r?\n/).map((line) => {
    const t = line.trim(); if (!t) return null
    const m = t.match(/^(.*?)\s*[,|\t-]\s*(01\d{9})\s*$/) ?? t.match(/^(.*?)\s+(01\d{9})\s*$/)
    return m ? { name: m[1].trim(), phone: m[2] } : { name: t }
  }).filter(Boolean) as Array<{ name: string; phone?: string }>

  return (
    <div className="names-input">
      <div className="segmented" role="tablist">
        {([['paste', 'الصق الأسماء'], ['manual', 'ضيف واحد واحد'], ['json', 'JSON / ملف']] as const).map(([k, label]) => (
          <button key={k} type="button" className={mode === k ? 'on' : ''} onClick={() => setMode(k)}>{label}</button>
        ))}
      </div>
      {mode === 'paste' && <>
        <label>اسم في كل سطر — والموبايل اختياري بعد الاسم</label>
        <textarea rows={6} value={text} placeholder={'عبدالله محمد عبدالله 01000000000\nشيماء السعيد محي\nأحمد سامي علي'}
          onChange={(e) => { setText(e.target.value); onChange(parseLines(e.target.value)) }} />
      </>}
      {mode === 'manual' && <>
        <div className="row">
          <input placeholder="الاسم بالثلاثي" value={one.name} style={{ flex: 2 }}
            onChange={(e) => setOne({ ...one, name: e.target.value })} />
          <input placeholder="الموبايل (اختياري)" value={one.phone} inputMode="tel" style={{ flex: 1 }}
            onChange={(e) => setOne({ ...one, phone: e.target.value })} />
          <button type="button" className="btn small" disabled={!one.name.trim()} onClick={() => {
            onChange([...value, { name: one.name.trim(), phone: one.phone.trim() || undefined }])
            setOne({ name: '', phone: '' })
          }}>ضيف</button>
        </div>
      </>}
      {mode === 'json' && <>
        <label>JSON: مصفوفة أسماء أو كائنات name/phone</label>
        <textarea rows={5} dir="ltr" style={{ textAlign: 'left' }} value={jsonText}
          placeholder='[{"name":"عبدالله محمد عبدالله","phone":"01000000000"}]'
          onChange={(e) => {
            setJsonText(e.target.value); setErr('')
            if (!e.target.value.trim()) { onChange([]); return }
            try {
              const parsed = JSON.parse(e.target.value)
              const arr = (Array.isArray(parsed) ? parsed : []).map((x: any) =>
                typeof x === 'string' ? { name: x } : { name: String(x?.name ?? x?.fullName ?? ''), phone: x?.phone })
                .filter((x: any) => x.name.trim())
              onChange(arr)
              if (!arr.length) setErr('الـ JSON ما طلّعش أسماء.')
            } catch { setErr('JSON مش صالح لسه… كمّل كتابته.') }
          }} />
        <label className="file-btn">
          <input type="file" accept=".json,.txt,application/json,text/plain" hidden
            onChange={async (e) => {
              const f = e.target.files?.[0]; if (!f) return
              const t = await f.text()
              if (t.trim().startsWith('[')) { setJsonText(t); e.target.dispatchEvent(new Event('change')) }
              else { setMode('paste'); setText(t); onChange(parseLines(t)) }
            }} />
          <Icon name="download" size={17} /> اختار ملف أسماء (JSON أو نص)
        </label>
      </>}
      {err && <div className="msg warn">{err}</div>}
      <div className="names-preview">
        <span className="badge">{value.length} اسم</span>
        {value.slice(0, 30).map((p, i) => (
          <span key={i} className="name-chip">{p.name}
            <button type="button" aria-label={`امسح ${p.name}`}
              onClick={() => onChange(value.filter((_, j) => j !== i))}>×</button>
          </span>
        ))}
        {value.length > 30 && <span className="small">و{value.length - 30} كمان…</span>}
      </div>
    </div>
  )
}
