// Roster Manager rule engine — pure functions shared by intake, build and import (PRD §8.4).
// No I/O here: same implementation runs in the browser (instant refusal)
// and in the Worker (server re-check on submit).

export type Shift = 'L' | 'N' | 'M'

export interface DayEntry {
  day: number // day of month, 1-based
  shift?: Shift
  unavailable?: boolean // «مش متاح»
}

export interface RoomRulesConfig {
  shiftTypes: Shift[]
  quotas: Partial<Record<Shift, number>> // e.g. { L: 10, N: 4 }
  maxShiftsPer7Days: number // R-05, default 4
  maxConsecutiveDaysOff: number // R-06 warn threshold, default 5
  maxUnavailableDays: number // R-17, default 3
  daysInMonth: number
  monthLabel: string // Arabic month name for messages, e.g. "يناير"
}

export interface Violation {
  code: string
  severity: 'block' | 'warn'
  day?: number
  message: string
}

const SHIFT_AR: Record<Shift, string> = { L: 'لونج', N: 'نايت', M: 'مورنينج' }

export function validatePreferences(entries: DayEntry[], cfg: RoomRulesConfig): Violation[] {
  const out: Violation[] = []
  const byDay = new Map<number, DayEntry>()
  const m = cfg.monthLabel

  for (const e of entries) {
    if (byDay.has(e.day)) {
      out.push({ code: 'R-12', severity: 'block', day: e.day,
        message: `إنت حاطط يوم ${e.day} قبل كده. عدّل الموجود بدل ما تضيف جديد.` })
    }
    byDay.set(e.day, e)
    if (e.day < 1 || e.day > cfg.daysInMonth) {
      out.push({ code: 'R-10', severity: 'block', day: e.day,
        message: 'اليوم ده بره الشهر اللي بتسجّل فيه.' })
    }
    if (e.shift && e.unavailable) {
      out.push({ code: 'R-08', severity: 'block', day: e.day,
        message: 'اليوم ده عامل «مش متاح». شيل علامة «مش متاح» الأول لو عايز تحط عليه شيفت.' })
    }
    if (e.shift && !cfg.shiftTypes.includes(e.shift)) {
      const has = cfg.shiftTypes.map((s) => SHIFT_AR[s]).join(' و')
      out.push({ code: 'R-09', severity: 'block', day: e.day,
        message: `الغرفة دي فيها ${has} بس، مفيش ${SHIFT_AR[e.shift]}.` })
    }
  }

  const shifts = entries.filter((e) => e.shift && !e.unavailable)
  if (shifts.length === 0) {
    out.push({ code: 'R-14', severity: 'block',
      message: 'لسه ما حطّتش أي شيفت. اختار أيامك الأول وبعدين ابعت.' })
  }

  // R-01 / R-02: a night closes the following day (split messages per PRD §8.1)
  for (const e of shifts) {
    if (e.shift !== 'N') continue
    const next = byDay.get(e.day + 1)
    if (next?.shift === 'N') {
      out.push({ code: 'R-01', severity: 'block', day: e.day + 1,
        message: `مينفعش نايتين ورا بعض. عندك نايت يوم ${e.day} ${m}، فمينفعش تحط نايت يوم ${e.day + 1} كمان.` })
    } else if (next?.shift) {
      out.push({ code: 'R-02', severity: 'block', day: e.day + 1,
        message: `بعد النايت مفيش شيفت تاني يوم. نايت يوم ${e.day} معناها يوم ${e.day + 1} راحة، فشيل شيفت يوم ${e.day + 1} الأول.` })
    }
  }

  // R-03 / R-04: per-shift caps
  for (const s of cfg.shiftTypes) {
    const cap = cfg.quotas[s]
    if (cap == null) continue
    const n = shifts.filter((e) => e.shift === s).length
    if (n > cap) {
      out.push({
        code: s === 'L' ? 'R-03' : s === 'N' ? 'R-04' : 'R-03',
        severity: 'block',
        message: s === 'N'
          ? `الحد بتاعك ${cap} نايت وإنت خلصتهم. اختار لونج أو مورنينج.`
          : `الحد بتاعك ${cap} ${SHIFT_AR[s]} وإنت خلصتهم. لو محتاج تزوّد، قول للأدمن يفتحلك استثناء.`,
      })
    }
  }

  // R-05: rolling 7-day window, every window evaluated (PRD §8.4)
  const shiftDays = new Set(shifts.map((e) => e.day))
  for (let start = 1; start + 6 <= cfg.daysInMonth; start++) {
    let n = 0
    for (let d = start; d < start + 7; d++) if (shiftDays.has(d)) n++
    if (n > cfg.maxShiftsPer7Days) {
      out.push({ code: 'R-05', severity: 'block', day: start,
        message: `الحد الأقصى ${cfg.maxShiftsPer7Days} شيفتات في أي 7 أيام. الأيام من ${start} لـ ${start + 6} ${m} فيهم ${n} خلاص، فاليوم ده لازم يبقى راحة.` })
      break
    }
  }

  // R-06: long stretch of days off (warn only)
  let run = 0
  for (let d = 1; d <= cfg.daysInMonth + 1; d++) {
    if (d <= cfg.daysInMonth && !shiftDays.has(d)) { run++; continue }
    if (run > cfg.maxConsecutiveDaysOff) {
      out.push({ code: 'R-06', severity: 'warn', day: d - run,
        message: `فيه ${run} أيام ورا بعض فاضيين (من ${d - run} لـ ${d - 1}). الحد ${cfg.maxConsecutiveDaysOff}، فلو ده مش مقصود حط شيفت في اليومين دول.` })
    }
    run = 0
  }

  // R-17: can't-attend cap
  const off = entries.filter((e) => e.unavailable).length
  if (off > cfg.maxUnavailableDays) {
    out.push({ code: 'R-17', severity: 'block',
      message: `الحد ${cfg.maxUnavailableDays} أيام مش متاح. إنت مسجّل ${off} خلاص، فلو محتاج تغيّر شيل يوم من التلاتة الأول.` })
  }

  return out
}

export const blocking = (v: Violation[]) => v.filter((x) => x.severity === 'block')
