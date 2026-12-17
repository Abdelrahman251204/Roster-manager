// Per-person outbound messages (PRD §11.1, verbatim template).
// The app never sends: this module only prepares copyable text / CSV.
import {
  WEEKDAYS_AR, shiftName, weekdayOf, monthLabelOf, fulfilment, priorityRanks,
} from './domain.ts'
import type { RoomConfig, Person, PrefCell, AssignCell } from './domain.ts'

export interface MessageInput {
  roomName: string; month: string; version?: number
  people: Person[]; prefs: PrefCell[]; assignments: AssignCell[]
  submittedIds: Set<string>; submittedAt: Map<string, string>
  cfg: RoomConfig; deadlineLabel?: string
}

const pctLabel = (pct: number) => `${Number.isInteger(pct) ? pct : pct.toFixed(1)}%`

const derivedCache = new WeakMap<MessageInput, {
  ful: ReturnType<typeof fulfilment>; ranks: ReturnType<typeof priorityRanks> }>()
function derived(input: MessageInput) {
  let d = derivedCache.get(input)
  if (!d) {
    d = { ful: fulfilment(input.people, input.prefs, input.assignments, input.submittedIds, input.cfg.bands, input.cfg.quotas),
          ranks: priorityRanks(input.prefs, input.submittedAt, input.cfg, input.month) }
    derivedCache.set(input, d)
  }
  return d
}
export function personMessage(input: MessageInput, personId: string): string {
  const person = input.people.find((p) => p.id === personId)
  if (!person) throw new Error(`personMessage: unknown person ${personId}`)
  const monthLabel = monthLabelOf(input.month)
  const year = input.month.split('-')[0]
  const mine = input.assignments
    .filter((a) => a.personId === personId)
    .sort((a, b) => a.day - b.day)
  const submitted = input.submittedIds.has(personId)

  const lines: string[] = [
    `أهلًا ${person.fullName} 👋`,
    `روستر ${input.roomName}, ${monthLabel} ${year} نزل.`,
    `أيامك (${mine.length} شيفت):`,
  ]
  if (!mine.length) lines.push('مفيش أيام متعيّنة ليك في الروستر ده.')
  for (const a of mine) {
    const hours = input.cfg.shiftHours[a.shift]
    lines.push(
      `${WEEKDAYS_AR[weekdayOf(input.month, a.day)]} ${a.day} ${monthLabel}, ` +
      `${shiftName(input.cfg, a.shift)} (${hours.start}–${hours.end}${hours.end <= hours.start ? ' تاني يوم' : ''})`,
    )
  }

  // Fulfilment line: omitted for people who never submitted (PRD §11.1).
  if (submitted) {
    const f = derived(input).ful.find((x) => x.personId === personId)
    if (f && f.pct != null)
      lines.push(`رغبتك اتحققت: ${f.matched} من ${f.requested} (${pctLabel(f.pct)}).`)

    // Changed days only, one line each: requested vs final.
    const prefMap = new Map(
      input.prefs.filter((p) => p.personId === personId && p.shift && !p.unavailable)
        .map((p) => [p.day, p.shift!]),
    )
    const assignMap = new Map(mine.map((a) => [a.day, a.shift]))
    const changedDays = [...new Set([...prefMap.keys(), ...assignMap.keys()])]
      .filter((d) => prefMap.get(d) !== assignMap.get(d))
      .sort((a, b) => a - b)
    for (const day of changedDays) {
      const asked = prefMap.get(day)
      const got = assignMap.get(day)
      lines.push(
        `اتغيّر لك يوم ${day}: طلبت ${asked ? shiftName(input.cfg, asked) : 'مفيش شيفت'}، ` +
        `والروستر ${got ? shiftName(input.cfg, got) : 'مفيش شيفت'}.`,
      )
    }
  }

  // Crowding block (R-18): only days where the person ranks outside the cap.
  const ranks = derived(input).ranks
  const crowded = input.prefs
    .filter((p) => p.personId === personId && p.shift && !p.unavailable)
    .map((p) => ({ pref: p, rank: ranks.get(`${personId}|${p.day}`) }))
    .filter((x) => x.rank?.atRisk)
    .sort((a, b) => a.pref.day - b.pref.day)
  if (crowded.length) {
    lines.push('أيام عليها زحمة، وترتيبك فيها:')
    for (const { pref, rank } of crowded) {
      lines.push(
        `${WEEKDAYS_AR[weekdayOf(input.month, pref.day)]} ${pref.day} ${monthLabel}, ` +
        `${shiftName(input.cfg, pref.shift!)}: إنت رقم ${rank!.rank} من ${rank!.cap}، فممكن يتغيّر.`,
      )
    }
    lines.push('الأولوية باللي سجّل الأول.')
  }

  lines.push(input.deadlineLabel
    ? `لو فيه حاجة غلط، كلّمني قبل ${input.deadlineLabel}.`
    : 'لو فيه حاجة غلط، كلّمني.')
  return lines.join('\n')
}

export function allMessages(input: MessageInput): Array<{ personId: string; name: string; message: string }> {
  return input.people
    .filter((p) => !p.excluded)
    .map((p) => ({ personId: p.id, name: p.fullName, message: personMessage(input, p.id) }))
}

/** CSV (name,message) with a UTF-8 BOM so Excel opens the Arabic correctly. */
export function messagesCsv(input: MessageInput): string {
  const quote = (s: string) => `"${s.replace(/"/g, '""')}"`
  const rows = allMessages(input).map((m) => `${quote(m.name)},${quote(m.message)}`)
  return '\uFEFF' + ['name,message', ...rows].join('\r\n') + '\r\n'
}
