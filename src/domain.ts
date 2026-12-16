// Roster Manager domain types + computed metrics (PRD §6-§7). Pure, shared
// by browser, Worker and tests.
import type { Shift, DayEntry, Violation } from './rules.ts'
export type { Shift, DayEntry, Violation }

export interface RoomConfig {
  shiftTypes: Shift[]
  shiftHours: Record<Shift, { start: string; end: string }>
  daily: Partial<Record<Shift, { min: number; max: number; byWeekday?: Record<string, { min: number; max: number }> }>>
  quotas: Partial<Record<Shift, number>>
  maxShiftsPer7Days: number
  maxConsecutiveDaysOff: number
  maxUnavailableDays: number
  disabledRules: string[]
  rotation: { departments: string[]; quotaPerPerson: Record<string, number> } | null
}

export const SHIFT_AR: Record<Shift, string> = { L: 'لونج', N: 'نايت', M: 'مورنينج' }
export const MONTHS_AR = ['يناير','فبراير','مارس','أبريل','مايو','يونيو','يوليو','أغسطس','سبتمبر','أكتوبر','نوفمبر','ديسمبر']
export const WEEKDAYS_AR = ['الأحد','الاتنين','التلات','الأربع','الخميس','الجمعة','السبت']

export function defaultConfig(): RoomConfig {
  return {
    shiftTypes: ['L', 'N'],
    shiftHours: { L: { start: '08:00', end: '17:00' }, N: { start: '20:00', end: '08:00' }, M: { start: '08:00', end: '14:00' } },
    daily: { L: { min: 14, max: 17 }, N: { min: 5, max: 7 } },
    quotas: { L: 10, N: 4 },
    maxShiftsPer7Days: 4,
    maxConsecutiveDaysOff: 5,
    maxUnavailableDays: 3,
    disabledRules: [],
    rotation: null,
  }
}

/** Maternity-kiosk starting point (PRD §13): seed/config, not hard-coded logic. */
export function maternityKioskConfig(): RoomConfig {
  const c = defaultConfig()
  c.rotation = { departments: ['باطنة خاصة', 'باطنة عامة', 'CCU'], quotaPerPerson: { 'باطنة خاصة': 4, 'باطنة عامة': 5, 'CCU': 5 } }
  return c
}

export interface Person {
  id: string; code: string; fullName: string; phone?: string | null
  protected?: boolean; mirrorOf?: string | null; mirrorTolerance?: number; excluded?: boolean
}
export interface PrefCell { personId: string; day: number; shift?: Shift | null; unavailable?: boolean }
export interface AssignCell { personId: string; day: number; shift: Shift; department?: string | null; source?: string }

export const daysInMonthOf = (month: string) => {
  const [y, m] = month.split('-').map(Number)
  return new Date(Date.UTC(y, m, 0)).getUTCDate()
}
export const weekdayOf = (month: string, day: number) => {
  const [y, m] = month.split('-').map(Number)
  return new Date(Date.UTC(y, m - 1, day)).getUTCDay()
}
export const monthLabelOf = (month: string) => MONTHS_AR[Number(month.split('-')[1]) - 1]

export function dailyRange(cfg: RoomConfig, month: string, day: number, shift: Shift) {
  const d = cfg.daily[shift]
  if (!d) return { min: 0, max: 999 }
  return d.byWeekday?.[String(weekdayOf(month, day))] ?? d
}

export function coverage(assignments: AssignCell[], cfg: RoomConfig, month: string) {
  const dim = daysInMonthOf(month)
  const out: Array<{ day: number; shift: Shift; count: number; min: number; max: number; state: 'in' | 'low' | 'high' }> = []
  for (let day = 1; day <= dim; day++) for (const shift of cfg.shiftTypes) {
    const count = assignments.filter((a) => a.day === day && a.shift === shift).length
    const { min, max } = dailyRange(cfg, month, day, shift)
    out.push({ day, shift, count, min, max, state: count < min ? 'low' : count > max ? 'high' : 'in' })
  }
  return out
}

export interface Fulfilment { personId: string; requested: number; matched: number; pct: number | null; band: 'green' | 'yellow' | 'white' | 'none' }
export function bandOf(pct: number | null): Fulfilment['band'] {
  if (pct == null) return 'none'
  if (pct > 90) return 'green'
  if (pct >= 70 && pct <= 80) return 'yellow'
  return 'white' // exactly as PRD §7.2: 80-90 and below 70 are white
}
export function fulfilment(people: Person[], prefs: PrefCell[], assignments: AssignCell[], submittedIds: Set<string>): Fulfilment[] {
  const aMap = new Map(assignments.map((a) => [`${a.personId}|${a.day}`, a.shift]))
  return people.map((p) => {
    const mine = prefs.filter((x) => x.personId === p.id && x.shift && !x.unavailable)
    if (!submittedIds.has(p.id) || mine.length === 0)
      return { personId: p.id, requested: mine.length, matched: 0, pct: null, band: 'none' as const }
    const matched = mine.filter((x) => aMap.get(`${p.id}|${x.day}`) === x.shift).length
    const pct = Math.round((matched / mine.length) * 1000) / 10
    return { personId: p.id, requested: mine.length, matched, pct, band: bandOf(pct) }
  })
}

/** R-29 feasibility pre-flight (PRD §7.4): arithmetic before any build. */
export function feasibility(peopleCount: number, cfg: RoomConfig, month: string): { ok: boolean; lines: string[] } {
  const dim = daysInMonthOf(month)
  const lines: string[] = []
  let ok = true
  const totalQuota = cfg.shiftTypes.reduce((s, sh) => s + (cfg.quotas[sh] ?? 0), 0)
  lines.push(`${peopleCount} شخص × ${totalQuota} شيفت = ${peopleCount * totalQuota} شيفت في الشهر.`)
  for (const sh of cfg.shiftTypes) {
    const supply = peopleCount * (cfg.quotas[sh] ?? 0)
    const perDay = supply / dim
    let minSum = 0, maxSum = 0
    for (let d = 1; d <= dim; d++) { const r = dailyRange(cfg, month, d, sh); minSum += r.min; maxSum += r.max }
    const r0 = dailyRange(cfg, month, 1, sh)
    if (supply < minSum) {
      ok = false
      lines.push(`ال${SHIFT_AR[sh]}: ${supply} شيفت ÷ ${dim} يوم = ${perDay.toFixed(1)} في اليوم، وإنت طالب ${r0.min} على الأقل، يعني مستحيل. اختار: يا الحد الأدنى لل${SHIFT_AR[sh]} يقل، يا ال${SHIFT_AR[sh]} لكل شخص يزيد، يا الشهر يبقى فيه ناس أكتر.`)
    } else if (supply > maxSum) {
      ok = false
      lines.push(`ال${SHIFT_AR[sh]}: ${supply} شيفت ÷ ${dim} يوم = ${perDay.toFixed(1)} في اليوم، والحد الأقصى ${r0.max}، يعني مستحيل. اختار: يا الحد الأقصى لل${SHIFT_AR[sh]} يزيد، يا ال${SHIFT_AR[sh]} لكل شخص يقل، يا الشهر يبقى فيه ناس أقل.`)
    } else {
      lines.push(`ال${SHIFT_AR[sh]} ${r0.min}–${r0.max} متسق مع ${perDay.toFixed(1)} في اليوم، بس ده معناه أيام عند الحد الأقصى وأيام عند الحد الأدنى، وناس كتير هتنزل تحت 90% تحقيق.`)
    }
  }
  return { ok, lines }
}

/** R-18: rank submitters of a day+shift by first submission time. */
export function priorityRanks(
  prefs: PrefCell[], submittedAt: Map<string, string>, cfg: RoomConfig, month: string,
): Map<string, { rank: number; cap: number; atRisk: boolean }> {
  const out = new Map<string, { rank: number; cap: number; atRisk: boolean }>()
  const groups = new Map<string, PrefCell[]>()
  for (const p of prefs) {
    if (!p.shift || p.unavailable) continue
    const k = `${p.day}|${p.shift}`
    if (!groups.has(k)) groups.set(k, [])
    groups.get(k)!.push(p)
  }
  for (const [k, cells] of groups) {
    const [day, shift] = k.split('|')
    const cap = dailyRange(cfg, month, Number(day), shift as Shift).max
    const sorted = [...cells].sort((a, b) =>
      (submittedAt.get(a.personId) ?? '9999').localeCompare(submittedAt.get(b.personId) ?? '9999') ||
      a.personId.localeCompare(b.personId))
    sorted.forEach((c, i) => out.set(`${c.personId}|${c.day}`, { rank: i + 1, cap, atRisk: i + 1 > cap }))
  }
  return out
}

export const normalizeName = (s: string) =>
  s.replace(/[ً-ٰٟ]/g, '').replace(/[إأآ]/g, 'ا').replace(/ى/g, 'ي').replace(/ة/g, 'ه')
    .replace(/\s+/g, ' ').trim()
