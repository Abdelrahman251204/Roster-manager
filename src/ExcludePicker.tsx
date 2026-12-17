// Exclude-students picker with Arabic autocomplete. Used in the room wizard
// (suggestions from the chosen seed, owner-only endpoint) and in People tab
// (suggestions from room people). Multi-select chips; count updates live.
import { useRef, useState } from 'react'
import { Icon } from './icons.tsx'

export default function ExcludePicker({ suggest, excluded, onExclude, onRestore, reason, setReason }: {
  suggest: (q: string) => Promise<string[]>
  excluded: string[]
  onExclude: (name: string) => void
  onRestore: (name: string) => void
  reason?: string
  setReason?: (r: string) => void
}) {
  const [q, setQ] = useState('')
  const [matches, setMatches] = useState<string[]>([])
  const timer = useRef<any>(null)
  const onType = (v: string) => {
    setQ(v)
    clearTimeout(timer.current)
    if (v.trim().length < 2) { setMatches([]); return }
    timer.current = setTimeout(async () => {
      const r = await suggest(v.trim()).catch(() => [])
      setMatches(r.filter((n) => !excluded.includes(n)))
    }, 200)
  }
  return (
    <div className="exclude-picker">
      <label>استبعد طلبة نقلوا أو سابوا المكان (اختياري)</label>
      <div className="search">
        <Icon name="search" size={20} />
        <input value={q} onChange={(e) => onType(e.target.value)}
          placeholder="اكتب جزء من اسم الطالب وهيظهرلك…" aria-label="بحث لاستبعاد طالب" />
      </div>
      {matches.length > 0 && (
        <div>{matches.map((n) => (
          <button key={n} type="button" className="choice" onClick={() => {
            onExclude(n); setQ(''); setMatches([])
          }}>{n} — استبعد</button>
        ))}</div>
      )}
      {q.trim().length >= 2 && matches.length === 0 &&
        <p className="small">مفيش طالب مطابق في القائمة دي.</p>}
      {excluded.length > 0 && <>
        <div className="chip-row" aria-label="المستبعدين">
          {excluded.map((n) => (
            <span key={n} className="exclude-chip">{n}
              <button type="button" aria-label={`رجّع ${n}`} onClick={() => onRestore(n)}>رجّع</button>
            </span>
          ))}
        </div>
        {setReason && <>
          <label>سبب الاستبعاد</label>
          <input value={reason ?? ''} onChange={(e) => setReason(e.target.value)}
            placeholder="نقل / ساب المكان" />
        </>}
      </>}
    </div>
  )
}
