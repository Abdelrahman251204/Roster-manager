// Roster Manager domain types + computed metrics (PRD §6-§7). Pure, shared
// by browser, Worker and tests.
import type { Shift, DayEntry, Violation } from './rules.ts'
export type { Shift, DayEntry, Violation }

export interface ShiftDef {
  code: string; name: string; start: string; end: string
  quota: number; min: number; max: number
  byWeekday?: Record<string, { min: number; max: number }>
  color: string; restAfter: boolean
}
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
  // Fully-custom layer (2026-12-17). `shifts` is the source of truth when
  // present; shiftTypes/quotas/daily/shiftHours are kept in sync from it so
  // builder/rules/xlsx keep working. Legacy configs are normalised on read.
  shifts: ShiftDef[]
  bands: { greenAbove: number; yellowMin: number; yellowMax: number }
  intake: { closeDaysBefore: number; allowEdits: boolean }
}
export const SHIFT_COLORS = ['#2563eb', '#7c3aed', '#d97706', '#0b6e4f', '#db2777', '#0891b2', '#65a30d', '#9333ea']
export const shiftName = (cfg: Partial<RoomConfig> | null | undefined, code: string) =>
  cfg?.shifts?.find((s) => s.code === code)?.name ?? SHIFT_AR[code] ?? code
export const shiftColor = (cfg: Partial<RoomConfig> | null | undefined, code: string) =>
  cfg?.shifts?.find((s) => s.code === code)?.color ??
  ({ L: '#2563eb', N: '#7c3aed', M: '#d97706' } as Record<string, string>)[code] ?? '#0b6e4f'
export const restAfterShifts = (cfg: Partial<RoomConfig> | null | undefined): string[] =>
  cfg?.shifts?.length ? cfg.shifts.filter((s) => s.restAfter).map((s) => s.code)
    : (cfg?.shiftTypes?.includes('N') ? ['N'] : [])

/** Canonicalise any stored/incoming config (legacy or custom) into RoomConfig. */
export function normalizeConfig(input: any): RoomConfig {
  const base = defaultConfig()
  const raw = (input && typeof input === 'object') ? input : {}
  let shifts: ShiftDef[] = []
  if (Array.isArray(raw.shifts) && raw.shifts.length) {
    shifts = raw.shifts.map((s: any, i: number) => ({
      code: String(s.code ?? '').trim().toUpperCase().slice(0, 4) || `S${i + 1}`,
      name: String(s.name ?? SHIFT_AR[String(s.code ?? '').toUpperCase()] ?? `شيفت ${i + 1}`).trim(),
      start: /^\d{2}:\d{2}$/.test(s.start ?? '') ? s.start : '08:00',
      end: /^\d{2}:\d{2}$/.test(s.end ?? '') ? s.end : '17:00',
      quota: Math.max(0, Math.round(Number(s.quota) || 0)),
      min: Math.max(0, Math.round(Number(s.min) || 0)),
      max: Math.max(0, Math.round(Number(s.max) || 0)),
      byWeekday: (s.byWeekday && typeof s.byWeekday === 'object') ? s.byWeekday : undefined,
      color: /^#[0-9a-fA-F]{6}$/.test(s.color ?? '') ? s.color : SHIFT_COLORS[i % SHIFT_COLORS.length],
      restAfter: !!s.restAfter,
    }))
  } else {
    const types: string[] = Array.isArray(raw.shiftTypes) && raw.shiftTypes.length ? raw.shiftTypes : base.shiftTypes
    shifts = types.map((code: string, i: number) => ({
      code, name: raw.shiftNames?.[code] ?? SHIFT_AR[code] ?? code,
      start: raw.shiftHours?.[code]?.start ?? base.shiftHours[code]?.start ?? '08:00',
      end: raw.shiftHours?.[code]?.end ?? base.shiftHours[code]?.end ?? '17:00',
      quota: raw.quotas?.[code] ?? base.quotas[code] ?? 0,
      min: raw.daily?.[code]?.min ?? base.daily[code]?.min ?? 0,
      max: raw.daily?.[code]?.max ?? base.daily[code]?.max ?? 999,
      byWeekday: raw.daily?.[code]?.byWeekday,
      color: raw.shiftColors?.[code] ?? SHIFT_COLORS[i % SHIFT_COLORS.length],
      restAfter: code === 'N',
    }))
  }
  const cfg: RoomConfig = {
    ...base, ...raw, shifts,
    shiftTypes: shifts.map((s) => s.code),
    shiftHours: Object.fromEntries(shifts.map((s) => [s.code, { start: s.start, end: s.end }])),
    quotas: Object.fromEntries(shifts.map((s) => [s.code, s.quota])),
    daily: Object.fromEntries(shifts.map((s) => [s.code,
      { min: s.min, max: s.max, ...(s.byWeekday ? { byWeekday: s.byWeekday } : {}) }])),
    maxShiftsPer7Days: Number(raw.maxShiftsPer7Days ?? base.maxShiftsPer7Days),
    maxConsecutiveDaysOff: Number(raw.maxConsecutiveDaysOff ?? base.maxConsecutiveDaysOff),
    maxUnavailableDays: Number(raw.maxUnavailableDays ?? base.maxUnavailableDays),
    disabledRules: Array.isArray(raw.disabledRules) ? raw.disabledRules : [],
    rotation: raw.rotation ?? null,
    bands: { ...base.bands, ...(raw.bands ?? {}) },
    intake: { ...base.intake, ...(raw.intake ?? {}) },
  }
  return cfg
}

/** Arabic validation errors for a custom config; [] = valid. Server-enforced. */
export function validateConfig(input: any): string[] {
  const cfg = normalizeConfig(input)
  const errs: string[] = []
  if (!cfg.shifts.length) errs.push('لازم شيفت واحد على الأقل.')
  if (cfg.shifts.length > 8) errs.push('أقصى عدد شيفتات 8.')
  const codes = new Set<string>(), names = new Set<string>()
  for (const s of cfg.shifts) {
    if (!/^[A-Z0-9]{1,4}$/.test(s.code)) errs.push(`كود الشيفت «${s.code}» لازم حروف/أرقام إنجليزي لحد 4.`)
    if (codes.has(s.code)) errs.push(`كود الشيفت ${s.code} متكرر.`)
    codes.add(s.code)
    if (!s.name) errs.push(`الشيفت ${s.code} مالوش اسم.`)
    if (names.has(s.name)) errs.push(`اسم الشيفت «${s.name}» متكرر.`)
    names.add(s.name)
    if (s.quota > 31) errs.push(`حصة ${s.name} أكبر من أيام الشهر.`)
    if (s.min > s.max) errs.push(`تغطية ${s.name}: الحد الأدنى أكبر من الحد الأقصى.`)
    if (s.max > 500) errs.push(`تغطية ${s.name} كبيرة زيادة.`)
    for (const [wd, r] of Object.entries(s.byWeekday ?? {}))
      if (r.min > r.max) errs.push(`تغطية ${s.name} يوم ${WEEKDAYS_AR[Number(wd)] ?? wd}: الأدنى أكبر من الأقصى.`)
  }
  const totalQuota = cfg.shifts.reduce((a, s) => a + s.quota, 0)
  if (totalQuota === 0) errs.push('حصص الشيفتات كلها صفر — محدش هيتوزع.')
  if (!(cfg.maxShiftsPer7Days >= 1 && cfg.maxShiftsPer7Days <= 7)) errs.push('أقصى شيفتات في 7 أيام لازم من 1 لـ 7.')
  if (!(cfg.maxUnavailableDays >= 0 && cfg.maxUnavailableDays <= 31)) errs.push('أقصى أيام مش متاح لازم من 0 لـ 31.')
  if (!(cfg.maxConsecutiveDaysOff >= 0 && cfg.maxConsecutiveDaysOff <= 31)) errs.push('حد الأيام الفاضية ورا بعض لازم من 0 لـ 31.')
  const b = cfg.bands
  if (!(b.yellowMin >= 0 && b.yellowMin <= b.yellowMax && b.yellowMax <= 100 && b.greenAbove >= 0 && b.greenAbove <= 100))
    errs.push('نطاقات نسبة التحقيق مش منطقية (راجع الأصفر والأخضر).')
  if (!(cfg.intake.closeDaysBefore >= 0 && cfg.intake.closeDaysBefore <= 60))
    errs.push('قفل التسجيل قبل الشهر لازم من 0 لـ 60 يوم.')
  if (cfg.rotation) {
    const depts = cfg.rotation.departments
    if (!depts.length) errs.push('الروتيشن شغال بس مفيش أقسام.')
    if (new Set(depts).size !== depts.length) errs.push('فيه قسم متكرر في الروتيشن.')
    for (const d of depts) {
      if (!String(d).trim()) errs.push('فيه قسم من غير اسم.')
      const q = cfg.rotation.quotaPerPerson[d] ?? 0
      if (q < 0 || q > 31) errs.push(`حصة قسم ${d} لازم من 0 لـ 31.`)
    }
    if (depts.reduce((a, d) => a + (cfg.rotation!.quotaPerPerson[d] ?? 0), 0) === 0)
      errs.push('حصص الأقسام كلها صفر.')
  }
  return errs
}

export const SHIFT_AR: Record<string, string> = { L: 'لونج', N: 'نايت', M: 'مورنينج' }
export const MONTHS_AR = ['يناير','فبراير','مارس','أبريل','مايو','يونيو','يوليو','أغسطس','سبتمبر','أكتوبر','نوفمبر','ديسمبر']
export const WEEKDAYS_AR = ['الأحد','الاتنين','التلات','الأربع','الخميس','الجمعة','السبت']

export function defaultConfig(): RoomConfig {
  return {
    shiftTypes: ['M', 'L', 'N'],
    shiftHours: { M: { start: '08:00', end: '14:00' }, L: { start: '08:00', end: '17:00' }, N: { start: '20:00', end: '08:00' } },
    daily: { M: { min: 5, max: 7 }, L: { min: 14, max: 17 }, N: { min: 5, max: 7 } },
    quotas: { M: 4, L: 10, N: 4 },
    maxShiftsPer7Days: 5,
    maxConsecutiveDaysOff: 5,
    maxUnavailableDays: 3,
    disabledRules: [],
    rotation: null,
    shifts: [
      { code: 'M', name: 'مورنينج', start: '08:00', end: '14:00', quota: 4, min: 5, max: 7, color: '#d97706', restAfter: false },
      { code: 'L', name: 'لونج', start: '08:00', end: '17:00', quota: 10, min: 14, max: 17, color: '#2563eb', restAfter: false },
      { code: 'N', name: 'نايت', start: '20:00', end: '08:00', quota: 4, min: 5, max: 7, color: '#7c3aed', restAfter: true },
    ],
    bands: { greenAbove: 90, yellowMin: 70, yellowMax: 80 },
    intake: { closeDaysBefore: 3, allowEdits: true },
  }
}

/** Easy room-creation wizard: owner gives Morning/Long/Night counts per
 *  person (+ people count); coverage defaults are derived arithmetically
 *  (people x quota / days, band around the daily average) and explained in
 *  the UI. Everything stays editable afterwards in settings. */
export function wizardConfig(input: {
  morning: number; long: number; night: number; peopleCount?: number; daysInMonth?: number
}): { cfg: RoomConfig; total: number; lines: string[] } {
  const days = input.daysInMonth ?? 31
  const people = Math.max(1, input.peopleCount ?? 46)
  const derive = (quota: number) => {
    if (quota <= 0) return { min: 0, max: 0 }
    const perDay = (people * quota) / days
    const min = Math.max(0, Math.min(Math.floor(perDay), Math.round(perDay * 0.92)))
    const max = Math.max(Math.ceil(perDay), Math.round(perDay * 1.15))
    return { min, max, perDay }
  }
  const m = derive(input.morning), l = derive(input.long), n = derive(input.night)
  const cfg = normalizeConfig({
    shifts: [
      { code: 'M', name: 'مورنينج', start: '08:00', end: '14:00', quota: input.morning, min: m.min, max: m.max, color: '#d97706', restAfter: false },
      { code: 'L', name: 'لونج', start: '08:00', end: '17:00', quota: input.long, min: l.min, max: l.max, color: '#2563eb', restAfter: false },
      { code: 'N', name: 'نايت', start: '20:00', end: '08:00', quota: input.night, min: n.min, max: n.max, color: '#7c3aed', restAfter: true },
    ].filter((s) => s.quota > 0),
  })
  const total = input.morning + input.long + input.night
  const lines = [
    `كل شخص: ${input.morning} مورنينج + ${input.long} لونج + ${input.night} نايت = ${total} شيفت في الشهر.`,
    ...cfg.shifts.map((s) => {
      const d = derive(s.quota)
      return `${s.name} ${s.start}–${s.end}${s.end <= s.start ? ' تاني يوم' : ''}: ${people} شخص × ${s.quota} ÷ ${days} يوم ≈ ${(d.perDay ?? 0).toFixed(1)} في اليوم، فالتغطية اتظبطت ${s.min}–${s.max} (قابلة للتعديل في الإعدادات).`
    }),
  ]
  return { cfg, total, lines }
}

/** Maternity-kiosk starting point (PRD §13): seed/config, not hard-coded logic. */
export function maternityKioskConfig(): RoomConfig {
  const c = defaultConfig()
  c.rotation = { departments: ['باطنة خاصة', 'باطنة عامة', 'CCU'], quotaPerPerson: { 'باطنة خاصة': 4, 'باطنة عامة': 5, 'CCU': 5 } }
  return c
}

/** Per-person custom rules (round 4): quota overrides per shift code,
 *  rule-code exemptions (e.g. ['R-05']), and the written reason. Stored as
 *  JSON on people.custom_json; null/absent = room defaults apply. */
export interface PersonCustom {
  quotas: Record<string, number>
  exemptions: string[]
  reason?: string
}
export interface Person {
  id: string; code: string; fullName: string; phone?: string | null
  protected?: boolean; mirrorOf?: string | null; mirrorTolerance?: number; excluded?: boolean
  listed?: boolean; reviewStatus?: string; source?: string; excludeReason?: string | null
  pinned?: boolean; custom?: PersonCustom | null; hasInvite?: boolean
  filler?: boolean // «سدّ عجز»: prefs not a goal; assigned last to fill coverage deficits
}
/** Parse stored custom_json (string) or an incoming object; null if empty/invalid. */
export function parseCustom(input: unknown): PersonCustom | null {
  let raw: any = input
  if (typeof raw === 'string') { try { raw = JSON.parse(raw) } catch { return null } }
  if (!raw || typeof raw !== 'object') return null
  const quotas: Record<string, number> = {}
  if (raw.quotas && typeof raw.quotas === 'object')
    for (const [k, v] of Object.entries(raw.quotas)) {
      const n = Number(v)
      if (Number.isFinite(n)) quotas[String(k).toUpperCase()] = Math.max(0, Math.round(n))
    }
  const exemptions: string[] = Array.isArray(raw.exemptions)
    ? [...new Set<string>(raw.exemptions.map((x: unknown) => String(x).trim().toUpperCase()).filter(Boolean))]
    : []
  const reason = typeof raw.reason === 'string' && raw.reason.trim() ? raw.reason.trim() : undefined
  if (!Object.keys(quotas).length && !exemptions.length && !reason) return null
  return { quotas, exemptions, ...(reason ? { reason } : {}) }
}
/** Effective per-person quotas: room quotas with the person's overrides on top. */
export function effectiveQuotas(
  base: Partial<Record<string, number>>, person?: { custom?: PersonCustom | null } | null,
): Record<string, number> {
  const out: Record<string, number> = {}
  for (const [k, v] of Object.entries(base)) if (v != null) out[k] = v
  for (const [k, v] of Object.entries(person?.custom?.quotas ?? {})) out[k] = v
  return out
}
export const customQuotasLabel = (custom?: PersonCustom | null): string =>
  Object.entries(custom?.quotas ?? {}).sort(([a], [b]) => a.localeCompare(b))
    .map(([k, v]) => `${k}=${v}`).join(';')
export const isPendingUnlisted = (p: Person) => p.reviewStatus === 'pending'
/** Human hours label; overnight shifts say so explicitly (Night 20:00-08:00). */
export const shiftHoursLabel = (s: { start: string; end: string }) =>
  `${s.start}–${s.end}${s.end <= s.start ? ' تاني يوم' : ''}`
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
export function bandOf(pct: number | null, bands = { greenAbove: 90, yellowMin: 70, yellowMax: 80 }): Fulfilment['band'] {
  if (pct == null) return 'none'
  if (pct > bands.greenAbove) return 'green'
  if (pct >= bands.yellowMin && pct <= bands.yellowMax) return 'yellow'
  return 'white' // PRD §7.2 default: 80-90 and below 70 are white (now configurable)
}
export function fulfilment(people: Person[], prefs: PrefCell[], assignments: AssignCell[], submittedIds: Set<string>, bands?: RoomConfig['bands'], baseQuotas?: Partial<Record<string, number>>): Fulfilment[] {
  const aMap = new Map(assignments.map((a) => [`${a.personId}|${a.day}`, a.shift]))
  return people.map((p) => {
    const mine = prefs.filter((x) => x.personId === p.id && x.shift && !x.unavailable)
    // Filler («سدّ عجز»): preferences are deliberately not pursued, so no
    // fulfilment % at all (neutral, excluded from every overall average).
    if (p.filler)
      return { personId: p.id, requested: mine.length, matched: 0, pct: null, band: 'none' as const }
    if (!submittedIds.has(p.id) || mine.length === 0)
      return { personId: p.id, requested: mine.length, matched: 0, pct: null, band: 'none' as const }
    // Custom-quota aware: preferences beyond the person's effective quota for
    // a shift (e.g. submitted before a quota was lowered) cannot be honoured,
    // so they leave both numerator and denominator instead of capping the %.
    const caps = effectiveQuotas(baseQuotas ?? {}, p)
    const seen: Record<string, number> = {}
    let requested = 0, matched = 0
    for (const x of [...mine].sort((a, b) => a.day - b.day)) {
      const cap = caps[x.shift!]
      seen[x.shift!] = (seen[x.shift!] ?? 0) + 1
      if (cap != null && seen[x.shift!] > cap) continue
      requested++
      if (aMap.get(`${p.id}|${x.day}`) === x.shift) matched++
    }
    if (requested === 0)
      return { personId: p.id, requested: 0, matched: 0, pct: null, band: 'none' as const }
    const pct = Math.round((matched / requested) * 1000) / 10
    return { personId: p.id, requested, matched, pct, band: bandOf(pct, bands) }
  })
}

/** R-29 feasibility pre-flight (PRD §7.4): arithmetic before any build.
 *  When `people` is given, supply honours per-person custom quotas. */
export function feasibility(peopleCount: number, cfg: RoomConfig, month: string, people?: Person[]): { ok: boolean; lines: string[] } {
  const dim = daysInMonthOf(month)
  const lines: string[] = []
  let ok = true
  const included = people?.filter((p) => !p.excluded)
  const supplyOf = (sh: string) => included
    ? included.reduce((s, p) => s + (effectiveQuotas(cfg.quotas, p)[sh] ?? 0), 0)
    : peopleCount * (cfg.quotas[sh] ?? 0)
  const totalSupply = cfg.shiftTypes.reduce((s, sh) => s + supplyOf(sh), 0)
  const totalQuota = cfg.shiftTypes.reduce((s, sh) => s + (cfg.quotas[sh] ?? 0), 0)
  lines.push(included && included.some((p) => p.custom?.quotas && Object.keys(p.custom.quotas).length)
    ? `${included.length} شخص (بحصص مخصصة لبعضهم) = ${totalSupply} شيفت في الشهر.`
    : `${peopleCount} شخص × ${totalQuota} شيفت = ${peopleCount * totalQuota} شيفت في الشهر.`)
  for (const sh of cfg.shiftTypes) {
    const supply = supplyOf(sh)
    const perDay = supply / dim
    let minSum = 0, maxSum = 0
    for (let d = 1; d <= dim; d++) { const r = dailyRange(cfg, month, d, sh); minSum += r.min; maxSum += r.max }
    const r0 = dailyRange(cfg, month, 1, sh)
    if (supply < minSum) {
      ok = false
      lines.push(`ال${shiftName(cfg, sh)}: ${supply} شيفت ÷ ${dim} يوم = ${perDay.toFixed(1)} في اليوم، وإنت طالب ${r0.min} على الأقل، يعني مستحيل. اختار: يا الحد الأدنى لل${shiftName(cfg, sh)} يقل، يا ال${shiftName(cfg, sh)} لكل شخص يزيد، يا الشهر يبقى فيه ناس أكتر.`)
    } else if (supply > maxSum) {
      ok = false
      lines.push(`ال${shiftName(cfg, sh)}: ${supply} شيفت ÷ ${dim} يوم = ${perDay.toFixed(1)} في اليوم، والحد الأقصى ${r0.max}، يعني مستحيل. اختار: يا الحد الأقصى لل${shiftName(cfg, sh)} يزيد، يا ال${shiftName(cfg, sh)} لكل شخص يقل، يا الشهر يبقى فيه ناس أقل.`)
    } else {
      lines.push(`ال${shiftName(cfg, sh)} ${r0.min}–${r0.max} متسق مع ${perDay.toFixed(1)} في اليوم، بس ده معناه أيام عند الحد الأقصى وأيام عند الحد الأدنى، وناس كتير هتنزل تحت 90% تحقيق.`)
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

/** Close-name suggestions for unlisted registration (typo/duplicate guard).
 *  Returns listed people whose normalised name shares most tokens or is a
 *  small edit distance away. Suggestion only — never blocks registration. */
export function similarNames<T extends { fullName: string }>(typed: string, people: T[], limit = 4): T[] {
  const q = normalizeName(typed)
  if (q.length < 3) return []
  const qTokens = new Set(q.split(' ').filter((x) => x.length >= 2))
  const lev = (a: string, b: string) => {
    const d = Array.from({ length: b.length + 1 }, (_, i) => i)
    for (let i = 1; i <= a.length; i++) {
      let prev = d[0]; d[0] = i
      for (let j = 1; j <= b.length; j++) {
        const cur = d[j]
        d[j] = Math.min(d[j] + 1, d[j - 1] + 1, prev + (a[i - 1] === b[j - 1] ? 0 : 1))
        prev = cur
      }
    }
    return d[b.length]
  }
  return people
    .map((p) => {
      const n = normalizeName(p.fullName)
      const tokens = n.split(' ').filter((x) => x.length >= 2)
      const shared = tokens.filter((x) => qTokens.has(x)).length
      const score = shared * 10 - lev(q, n)
      const close = n.includes(q) || q.includes(n) || shared >= Math.min(2, qTokens.size) ||
        lev(q, n) <= Math.max(2, Math.floor(q.length / 4))
      return { p, score, close }
    })
    .filter((x) => x.close)
    .sort((a, b) => b.score - a.score)
    .slice(0, limit)
    .map((x) => x.p)
}

/** Arabic partial-name autocomplete matching (ة/ه, ي/ى, hamza normalised). */
export function matchNameQuery(names: string[], q: string, limit = 12): string[] {
  const nq = normalizeName(q)
  if (nq.length < 2) return []
  return names.filter((n) => normalizeName(n).includes(nq)).slice(0, limit)
}
