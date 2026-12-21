// Roster Manager rule engine — pure functions shared by intake, build and import (PRD §8.4).
// No I/O here: same implementation runs in the browser (instant refusal)
// and in the Worker (server re-check on submit).

export type Shift = string // custom shift code, e.g. 'L', 'N', or any room-defined code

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
  shiftNames?: Record<string, string> // custom names; falls back to SHIFT_AR/code
  restAfterShifts?: string[] // shifts that close the next day (default: ['N'] if present)
  exemptions?: string[] // per-person exempted rule codes, skipped for that person
}

export interface Violation {
  code: string
  severity: 'block' | 'warn'
  day?: number
  personId?: string
  message: string
}

const SHIFT_AR: Record<string, string> = { L: 'لونج', N: 'نايت', M: 'مورنينج' }

export function validatePreferences(entries: DayEntry[], cfg: RoomRulesConfig): Violation[] {
  const nameOf = (s: string) => cfg.shiftNames?.[s] ?? SHIFT_AR[s] ?? s
  const restAfter = new Set(cfg.restAfterShifts ?? (cfg.shiftTypes.includes('N') ? ['N'] : []))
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
      const has = cfg.shiftTypes.map((s) => nameOf(s)).join(' و')
      out.push({ code: 'R-09', severity: 'block', day: e.day,
        message: `الغرفة دي فيها ${has} بس، مفيش ${nameOf(e.shift)}.` })
    }
  }

  const shifts = entries.filter((e) => e.shift && !e.unavailable)
  if (shifts.length === 0) {
    out.push({ code: 'R-14', severity: 'block',
      message: 'لسه ما حطّتش أي شيفت. اختار أيامك الأول وبعدين ابعت.' })
  }

  // R-01 / R-02: a night closes the following day (split messages per PRD §8.1)
  for (const e of shifts) {
    if (!restAfter.has(e.shift!)) continue
    const next = byDay.get(e.day + 1)
    const nm = nameOf(e.shift!)
    if (next?.shift === e.shift) {
      out.push({ code: 'R-01', severity: 'block', day: e.day + 1,
        message: e.shift === 'N'
          ? `مينفعش نايتين ورا بعض. عندك نايت يوم ${e.day} ${m}، فمينفعش تحط نايت يوم ${e.day + 1} كمان.`
          : `مينفعش ${nm} ورا بعض. عندك ${nm} يوم ${e.day} ${m}، فمينفعش تحط ${nm} يوم ${e.day + 1} كمان.` })
    } else if (next?.shift) {
      out.push({ code: 'R-02', severity: 'block', day: e.day + 1,
        message: e.shift === 'N'
          ? `بعد النايت مفيش شيفت تاني يوم. نايت يوم ${e.day} معناها يوم ${e.day + 1} راحة، فشيل شيفت يوم ${e.day + 1} الأول.`
          : `بعد ال${nm} مفيش شيفت تاني يوم. ${nm} يوم ${e.day} معناها يوم ${e.day + 1} راحة، فشيل شيفت يوم ${e.day + 1} الأول.` })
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
        message: s === 'N' && !cfg.shiftNames?.[s]
          ? `الحد بتاعك ${cap} نايت وإنت خلصتهم. اختار لونج أو مورنينج.`
          : `الحد بتاعك ${cap} ${nameOf(s)} وإنت خلصتهم. لو محتاج تزوّد، قول للأدمن يفتحلك استثناء.`,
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

  const exempt = new Set(cfg.exemptions ?? [])
  return exempt.size ? out.filter((v) => !exempt.has(v.code)) : out
}

export const blocking = (v: Violation[]) => v.filter((x) => x.severity === 'block')

// ---- Build rules (PRD §8.2) -------------------------------------------------
export interface PersonCustomLike {
  quotas: Record<string, number>; exemptions: string[]; reason?: string
}
export interface BuildPerson {
  id: string; fullName: string; protected?: boolean; excluded?: boolean
  mirrorOf?: string | null; mirrorTolerance?: number
  pinned?: boolean; custom?: PersonCustomLike | null; filler?: boolean
}
export interface BuildCell { personId: string; day: number; shift: Shift; department?: string | null }
export interface BuildConfig extends RoomRulesConfig {
  daily: Partial<Record<Shift, { min: number; max: number }>>
  disabledRules?: string[]
}

/** Difference in shifts between two people's assignment sets (R-16/R-24). */
export function mirrorDiff(a: BuildCell[], b: BuildCell[]): number {
  const ma = new Map(a.map((c) => [c.day, c.shift]))
  const mb = new Map(b.map((c) => [c.day, c.shift]))
  let diff = 0
  for (const d of new Set([...ma.keys(), ...mb.keys()])) if (ma.get(d) !== mb.get(d)) diff++
  return diff
}

export function validateAssignments(
  people: BuildPerson[],
  assignments: BuildCell[],
  prefs: Array<{ personId: string; day: number; shift?: Shift | null; unavailable?: boolean }>,
  cfg: BuildConfig,
  opts: { firstDayLock?: Record<string, Shift | null> | null; checkCoverage?: boolean
    // Baseline cells a pinned person's assignments must match exactly
    // (previous assignments, or their submitted preferences). R-32.
    pinnedAssignments?: Record<string, BuildCell[]> | null } = {},
): Violation[] {
  const out: Violation[] = []
  const disabled = new Set(cfg.disabledRules ?? [])
  const push = (v: Violation) => { if (!disabled.has(v.code)) out.push(v) }
  const byPerson = new Map<string, BuildCell[]>()
  for (const a of assignments) {
    if (!byPerson.has(a.personId)) byPerson.set(a.personId, [])
    byPerson.get(a.personId)!.push(a)
  }
  const prefMap = new Map(prefs.map((p) => [`${p.personId}|${p.day}`, p]))
  const nameOf = (id: string) => people.find((p) => p.id === id)?.fullName ?? id

  for (const person of people) {
    const exempt = new Set(person.custom?.exemptions ?? [])
    const pushP = (v: Violation) => { if (!exempt.has(v.code)) push(v) }
    const mine = byPerson.get(person.id) ?? []
    if (person.excluded && mine.length)
      push({ code: 'R-27', severity: 'block', personId: person.id,
        message: `${person.fullName} موجود في الروستر وهو مشال من الروستر.` })
    // R-22 exact quota
    for (const s of cfg.shiftTypes) {
      const quota = person.custom?.quotas?.[s] ?? cfg.quotas[s]
      if (quota == null || person.excluded) continue
      const n = mine.filter((c) => c.shift === s).length
      if (n !== quota)
        pushP({ code: 'R-22', severity: 'block', personId: person.id,
          message: `${person.fullName} ${n < quota ? 'ناقص' : 'زايد'}: ${n} من ${quota} ${cfg.shiftNames?.[s] ?? SHIFT_AR[s] ?? s}.` })
    }
    // R-31: R-01/R-02/R-05 re-checked on assignments
    for (const v of validatePreferences(mine.map((c) => ({ day: c.day, shift: c.shift })),
      { ...cfg, quotas: {}, exemptions: person.custom?.exemptions ?? [] })) {
      if (['R-01', 'R-02', 'R-05'].includes(v.code))
        pushP({ code: 'R-31', severity: 'block', personId: person.id, day: v.day,
          message: `${person.fullName}: ${v.message}` })
    }
    // R-28 can't-attend never assigned; R-23 protected untouched
    let changedProtected = 0
    for (const c of mine) {
      const pref = prefMap.get(`${person.id}|${c.day}`)
      if (pref?.unavailable)
        pushP({ code: 'R-28', severity: 'block', personId: person.id, day: c.day,
          message: `${person.fullName} عامل يوم ${c.day} «مش متاح» وهو متعيّن له. شيل الشيفت.` })
      if (person.protected && pref?.shift !== c.shift) changedProtected++
    }
    if (person.protected) {
      const prefDays = prefs.filter((p) => p.personId === person.id && p.shift && !p.unavailable)
      const missing = prefDays.filter((p) => !mine.some((c) => c.day === p.day && c.shift === p.shift)).length
      const changed = Math.max(changedProtected, missing)
      if (changed > 0)
        pushP({ code: 'R-23', severity: 'block', personId: person.id,
          message: `رغبة ${person.fullName} اتغيّرت في ${changed} أيام. ده ممنوع إلا لو إنت قلته.` })
    }
    // R-25 one room/department per day (duplicate day cells)
    const seen = new Set<number>()
    for (const c of mine) {
      if (seen.has(c.day))
        pushP({ code: 'R-25', severity: 'block', personId: person.id, day: c.day,
          message: `${person.fullName} متعيّن يوم ${c.day} في مكانين.` })
      seen.add(c.day)
    }
    // R-26 first day lock
    if (opts.firstDayLock && person.id in opts.firstDayLock) {
      const locked = opts.firstDayLock[person.id]
      const actual = mine.find((c) => c.day === 1)?.shift ?? null
      if (locked !== actual)
        pushP({ code: 'R-26', severity: 'block', personId: person.id, day: 1,
          message: `يوم 1 عند ${person.fullName} مقفول زي ما اتسلّم، والتعديل محتاج تأكيد صريح.` })
    }
    // R-32 pinned: assignments must match the pinned baseline exactly.
    if (person.pinned && opts.pinnedAssignments && person.id in opts.pinnedAssignments) {
      const base = new Map((opts.pinnedAssignments[person.id] ?? []).map((c) => [c.day, c.shift]))
      const actual = new Map(mine.map((c) => [c.day, c.shift]))
      let diff = 0
      for (const d of new Set([...base.keys(), ...actual.keys()]))
        if (base.get(d) !== actual.get(d)) diff++
      if (diff > 0)
        pushP({ code: 'R-32', severity: 'block', personId: person.id,
          message: `${person.fullName} مثبّت (pinned) واتغيّر في ${diff} أيام. فك التثبيت الأول لو التغيير مقصود.` })
    }
  }
  // R-24 mirror tolerance
  for (const person of people) {
    if (!person.mirrorOf) continue
    const diff = mirrorDiff(byPerson.get(person.id) ?? [], byPerson.get(person.mirrorOf) ?? [])
    const tol = person.mirrorTolerance ?? 2
    if (diff > tol && !(person.custom?.exemptions ?? []).includes('R-24'))
      push({ code: 'R-24', severity: 'block', personId: person.id,
        message: `${person.fullName} و${nameOf(person.mirrorOf)} فرقهم ${diff} شيفتات والمسموح ${tol}.` })
  }
  // R-20/R-21 coverage
  if (opts.checkCoverage !== false) {
    for (let day = 1; day <= cfg.daysInMonth; day++) for (const s of cfg.shiftTypes) {
      const range = cfg.daily[s]
      if (!range) continue
      const n = assignments.filter((a) => a.day === day && a.shift === s).length
      if (n < range.min)
        push({ code: 'R-20', severity: 'block', day,
          message: `ال${cfg.shiftNames?.[s] ?? SHIFT_AR[s] ?? s} يوم ${day} فيه ${n} والحد الأدنى ${range.min}.` })
      if (n > range.max)
        push({ code: 'R-21', severity: 'block', day,
          message: `ال${cfg.shiftNames?.[s] ?? SHIFT_AR[s] ?? s} يوم ${day} فيه ${n} والحد الأقصى ${range.max}. شيل واحد.` })
    }
  }
  return out
}
