// Doctor-ready final roster XLSX (round 4).
//
// Design source: ~/workspace/user/files/2_2026.pdf (9 pp., Letter portrait,
// Word): double-ruled page frame, faculty + university logos in the top
// corners, two centred underlined bold Arabic title lines
// («مجموعات امتياز كلية التمريض-» / «جامعة كفر الشيخ دور سبتمبر 2026
// بمستشفى كفر الشيخ الجامعي»), a steel-blue oval group badge («مجموعة (G4A)»),
// then a bordered two-column numbered name table (م | الاسم | م | الاسم,
// 1..22 right, 23..45 left), bold names, no other shading.
//
// This module echoes that as closely as XLSX allows:
//   sheet 1 «الروستر النهائي» — same title block + blue group band, then the
//     roster grid a doctor actually signs off: numbered students, one column
//     per day, shift cells colour-coded (Morning amber / Long blue / Night
//     purple, custom shifts tinted from their colour), per-student totals
//     and daily coverage as live COUNTIF formulas, landscape fit-to-width.
//   sheet 2 «كشف الأسماء» — the PDF page itself: title block, group band and
//     the two-column numbered name table, A4 portrait fit-to-one-page.
// What XLSX cannot reproduce: the two logo images, the oval badge shape and
// the double page frame (approximated by a blue merged band + heavy outer
// borders). See docs/PERFORMANCE.md §doctor-xlsx for the full list.
//
// Pure + dependency-free like src/xlsx.ts: runs in browser, Worker and Node.
// Phone numbers are never written (same rule as the round-trip export).
import { buildStyledXlsx, xlsxColName } from './xlsx.ts'
import type { XlsxCell, XlsxSheet, XlsxStyle } from './xlsx.ts'
import { WEEKDAYS_AR, monthLabelOf, daysInMonthOf, weekdayOf } from './domain.ts'

export interface DoctorShiftType {
  code: string
  name?: string
  color?: string            // #rrggbb; tinted for the cell fill
  start?: string; end?: string
}
export type DoctorAssignment = string | { shift: string; pinned?: boolean; custom?: boolean } | null | undefined
export interface DoctorPerson {
  code?: string
  name?: string
  fullName?: string
  /** day (1-based) -> shift code; Map and array forms also accepted. */
  assignments?: Record<number, DoctorAssignment> | Map<number, DoctorAssignment> |
    Array<{ day: number; shift: string; pinned?: boolean; custom?: boolean }>
  pinned?: boolean | number[]     // whole row, or the pinned days
  custom?: boolean | string       // manually placed / note text
  excluded?: boolean
  reviewStatus?: string
}
export interface DoctorXlsxInput {
  roomName: string                // group, e.g. 'G4A' or 'عباس'
  monthLabel?: string             // e.g. 'سبتمبر 2026'; derived from month if absent
  month?: string                  // 'YYYY-MM' (weekday headers + label)
  people: DoctorPerson[]
  shiftTypes: Array<DoctorShiftType | string>
  daysInMonth?: number
  titleLines?: [string, string]   // override the PDF title block
  version?: number
  generatedLabel?: string         // e.g. export date, shown in the footer row
}

const FONT = 'Calibri' // ships everywhere; Arabic shaping is Excel's job
const INK = 'FF1A1A1A'
const thin = { style: 'thin' as const, color: 'FF808080' }
const medium = { style: 'medium' as const, color: 'FF404040' }
const allThin: XlsxStyle['border'] = { left: thin, right: thin, top: thin, bottom: thin }
const center = { horizontal: 'center' as const, vertical: 'center' as const, wrap: true }
const right = { horizontal: 'right' as const, vertical: 'center' as const, wrap: true, readingOrder: 2 as const }

const titleStyle: XlsxStyle = {
  font: { name: FONT, size: 16, bold: true, underline: true, color: INK }, align: center,
}
const groupStyle: XlsxStyle = { // the PDF's steel-blue oval, as a band
  font: { name: FONT, size: 15, bold: true, underline: true, color: INK },
  fill: 'FF5B84AE', align: center,
  border: { left: medium, right: medium, top: medium, bottom: medium },
}
const headerStyle: XlsxStyle = {
  font: { name: FONT, size: 11, bold: true, color: INK },
  fill: 'FFD9E2F3', align: center, border: allThin,
}
const nameHeaderStyle: XlsxStyle = { ...headerStyle, fill: 'FFF2F2F2' } // PDF header is unshaded/grey

/** Light tint + dark ink derived from a shift colour (custom shifts included). */
function tint(color: string | undefined, code: string): { fill: string; font: string } {
  const known: Record<string, { fill: string; font: string }> = {
    M: { fill: 'FFFFE699', font: 'FF7F6000' },  // Morning amber
    L: { fill: 'FFDDEBF7', font: 'FF1F4E79' },  // Long blue
    N: { fill: 'FFE4DFEC', font: 'FF403151' },  // Night purple
  }
  if (known[code]) return known[code] // M/L/N keep the standard doctor palette
  const m = /^#?([0-9a-fA-F]{6})$/.exec(color ?? '')
  if (!m) return known[code] ?? { fill: 'FFE2EFDA', font: 'FF375623' }
  const n = parseInt(m[1], 16)
  const mix = (c: number, t: number, k: number) => Math.round(c + (t - c) * k)
  const r = (n >> 16) & 255, g = (n >> 8) & 255, b = n & 255
  const hex = (r2: number, g2: number, b2: number) =>
    'FF' + [r2, g2, b2].map((x) => x.toString(16).padStart(2, '0')).join('').toUpperCase()
  return {
    fill: hex(mix(r, 255, 0.82), mix(g, 255, 0.82), mix(b, 255, 0.82)),
    font: hex(mix(r, 0, 0.45), mix(g, 0, 0.45), mix(b, 0, 0.45)),
  }
}

interface NormPerson {
  code: string; name: string
  byDay: Map<number, { shift: string; pinned: boolean; custom: boolean }>
  note: string
}
function normalizePeople(input: DoctorXlsxInput): NormPerson[] {
  const out: NormPerson[] = []
  for (const p of input.people) {
    if (p.excluded || p.reviewStatus === 'rejected' || p.reviewStatus === 'merged') continue
    const byDay = new Map<number, { shift: string; pinned: boolean; custom: boolean }>()
    const pinnedDays = new Set(Array.isArray(p.pinned) ? p.pinned : [])
    const put = (day: number, a: DoctorAssignment) => {
      if (!a) return
      const shift = typeof a === 'string' ? a : a.shift
      if (!shift) return
      byDay.set(day, {
        shift,
        pinned: pinnedDays.has(day) || (typeof a === 'object' && !!a.pinned),
        custom: typeof a === 'object' && !!a.custom,
      })
    }
    if (Array.isArray(p.assignments)) for (const a of p.assignments) put(a.day, a)
    else if (p.assignments instanceof Map) for (const [d, a] of p.assignments) put(Number(d), a)
    else if (p.assignments) for (const [d, a] of Object.entries(p.assignments)) put(Number(d), a)
    const notes: string[] = []
    if (p.pinned === true || pinnedDays.size) notes.push('مثبّت')
    if (typeof p.custom === 'string' && p.custom.trim()) notes.push(p.custom.trim())
    else if (p.custom === true || [...byDay.values()].some((x) => x.custom)) notes.push('يدوي')
    if (p.reviewStatus === 'pending') notes.push('مش في القائمة')
    out.push({
      code: p.code ?? `P-${String(out.length + 1).padStart(3, '0')}`,
      name: (p.name ?? p.fullName ?? '').trim(),
      byDay, note: notes.join('، '),
    })
  }
  return out
}

function titleLines(input: DoctorXlsxInput): [string, string] {
  if (input.titleLines) return input.titleLines
  const label = input.monthLabel ??
    (input.month ? `${monthLabelOf(input.month)} ${input.month.slice(0, 4)}` : '')
  return [
    'مجموعات امتياز كلية التمريض-',
    `جامعة كفر الشيخ دور ${label} بمستشفى كفر الشيخ الجامعي`.replace(/\s+/g, ' ').trim(),
  ]
}
const groupLabel = (roomName: string) => `مجموعة (${roomName})`

/** Title block shared by both sheets; returns rows + merges for `cols` width. */
function titleBlock(input: DoctorXlsxInput, cols: number): { rows: XlsxCell[][]; merges: string[] } {
  const last = xlsxColName(cols - 1)
  const [t1, t2] = titleLines(input)
  const blank = (): XlsxCell[] => Array.from({ length: cols }, () => ({ v: null }))
  const rows: XlsxCell[][] = [blank(), blank(), blank()]
  rows[0][0] = { v: t1, s: titleStyle }
  rows[1][0] = { v: t2, s: titleStyle }
  rows[2][0] = { v: groupLabel(input.roomName), s: groupStyle }
  // Paint the group band across the merge so the blue reads as one badge.
  for (let c = 1; c < cols; c++) rows[2][c] = { v: null, s: { fill: 'FF5B84AE' } }
  return { rows, merges: [`A1:${last}1`, `A2:${last}2`, `A3:${last}3`] }
}

function rosterSheet(input: DoctorXlsxInput, people: NormPerson[], shifts: DoctorShiftType[]): XlsxSheet {
  const dim = input.daysInMonth ?? (input.month ? daysInMonthOf(input.month) : 31)
  const firstDayCol = 3                       // A=م B=الاسم C=الكود D..=days
  const firstTotalCol = firstDayCol + dim
  const noteCol = firstTotalCol + shifts.length + 1
  const cols = noteCol + 1
  const last = xlsxColName(cols - 1)
  const { rows, merges } = titleBlock(input, cols)
  const rowHeights: Record<number, number> = { 1: 26, 2: 26, 3: 28, 4: 22, 5: 34 }

  // Legend row: one coloured chip per shift (code = name, hours).
  const legend: XlsxCell[] = Array.from({ length: cols }, () => ({ v: null }))
  legend[0] = { v: 'دليل الشيفتات:', s: { font: { name: FONT, size: 11, bold: true, color: INK }, align: right } }
  merges.push(`A4:C4`)
  let lc = firstDayCol
  for (const s of shifts) {
    const t = tint(s.color, s.code)
    const hours = s.start && s.end ? ` ${s.start}–${s.end}${s.end <= s.start ? ' تاني يوم' : ''}` : ''
    const span = Math.max(4, Math.min(8, Math.floor(dim / Math.max(1, shifts.length))))
    legend[lc] = {
      v: `${s.code} = ${s.name ?? s.code}${hours}`,
      s: { font: { name: FONT, size: 11, bold: true, color: t.font }, fill: t.fill, align: center, border: allThin },
    }
    for (let c = lc + 1; c < Math.min(cols, lc + span); c++)
      legend[c] = { v: null, s: { fill: t.fill, border: allThin } }
    merges.push(`${xlsxColName(lc)}4:${xlsxColName(Math.min(cols - 1, lc + span - 1))}4`)
    lc += span
  }
  rows.push(legend)

  // Header row (row 5): م | الاسم | الكود | days | per-shift totals | الإجمالي | ملاحظات
  const header: XlsxCell[] = [
    { v: 'م', s: headerStyle }, { v: 'الاسم', s: headerStyle }, { v: 'الكود', s: headerStyle },
  ]
  for (let d = 1; d <= dim; d++) {
    const wd = input.month ? `\n${WEEKDAYS_AR[weekdayOf(input.month, d)]}` : ''
    const weekend = input.month && [5, 6].includes(weekdayOf(input.month, d))
    header.push({
      v: `${d}${wd}`,
      s: weekend ? { ...headerStyle, fill: 'FFFCE4D6' } : headerStyle,
    })
  }
  for (const s of shifts) {
    const t = tint(s.color, s.code)
    header.push({
      v: s.code,
      s: { font: { name: FONT, size: 11, bold: true, color: t.font }, fill: t.fill, align: center, border: allThin },
    })
  }
  header.push({ v: 'الإجمالي', s: headerStyle }, { v: 'ملاحظات', s: headerStyle })
  rows.push(header)

  const firstStudentRow = rows.length + 1      // 6
  people.forEach((p, i) => {
    const rowNum = firstStudentRow + i
    rowHeights[rowNum] = 19
    const band = i % 2 === 1 ? 'FFF7F9FC' : 'FFFFFFFF'
    const row: XlsxCell[] = [
      { v: i + 1, s: { font: { name: FONT, size: 11, bold: true, color: INK }, fill: band, align: center, border: allThin } },
      { v: p.name, s: { font: { name: FONT, size: 11, bold: true, color: INK }, fill: band, align: right, border: allThin } },
      { v: p.code, s: { font: { name: FONT, size: 10, color: 'FF595959' }, fill: band, align: center, border: allThin } },
    ]
    const counts = new Map<string, number>()
    for (let d = 1; d <= dim; d++) {
      const a = p.byDay.get(d)
      if (!a) { row.push({ v: null, s: { fill: band, border: allThin } }); continue }
      counts.set(a.shift, (counts.get(a.shift) ?? 0) + 1)
      const sh = shifts.find((s) => s.code === a.shift)
      const t = tint(sh?.color, a.shift)
      row.push({
        v: a.shift,
        s: {
          font: { name: FONT, size: 11, bold: true, italic: a.custom, underline: a.pinned, color: t.font },
          fill: t.fill, align: center,
          // Pinned cells get a heavy frame so they survive black-and-white print.
          border: a.pinned
            ? { left: medium, right: medium, top: medium, bottom: medium } : allThin,
        },
      })
    }
    const dayRange = `${xlsxColName(firstDayCol)}${rowNum}:${xlsxColName(firstDayCol + dim - 1)}${rowNum}`
    let total = 0
    for (const s of shifts) {
      const n = counts.get(s.code) ?? 0
      total += n
      row.push({
        v: n, formula: `COUNTIF(${dayRange},"${s.code}")`,
        s: { font: { name: FONT, size: 11, bold: true, color: INK }, fill: band, align: center, border: allThin, numFmt: '0' },
      })
    }
    row.push({
      v: total,
      formula: `SUM(${xlsxColName(firstTotalCol)}${rowNum}:${xlsxColName(firstTotalCol + shifts.length - 1)}${rowNum})`,
      s: { font: { name: FONT, size: 11, bold: true, color: INK }, fill: 'FFD9E2F3', align: center, border: allThin, numFmt: '0' },
    })
    row.push({
      v: p.note || null,
      s: { font: { name: FONT, size: 10, color: 'FF595959' }, fill: band, align: center, border: allThin },
    })
    rows.push(row)
  })
  const lastStudentRow = firstStudentRow + people.length - 1

  // Coverage rows: headcount per shift per day (live COUNTIF over the grid).
  const coverageStyle: XlsxStyle = {
    font: { name: FONT, size: 11, bold: true, color: INK }, fill: 'FFD9E2F3', align: center, border: allThin,
  }
  for (const s of shifts) {
    const t = tint(s.color, s.code)
    const labelStyle: XlsxStyle = {
      font: { name: FONT, size: 11, bold: true, color: t.font }, fill: t.fill, align: center, border: allThin,
    }
    const row: XlsxCell[] = Array.from({ length: cols }, () => ({ v: null, s: { fill: t.fill, border: allThin } }))
    row[0] = { v: `تغطية ${s.name ?? s.code} (${s.code})`, s: labelStyle }
    merges.push(`A${rows.length + 1}:C${rows.length + 1}`)
    let total = 0
    for (let d = 0; d < dim; d++) {
      const col = xlsxColName(firstDayCol + d)
      const n = people.filter((p) => p.byDay.get(d + 1)?.shift === s.code).length
      total += n
      row[firstDayCol + d] = {
        v: n, formula: `COUNTIF(${col}${firstStudentRow}:${col}${lastStudentRow},"${s.code}")`,
        s: { font: { name: FONT, size: 11, bold: true, color: t.font }, fill: t.fill, align: center, border: allThin, numFmt: '0' },
      }
    }
    row[firstTotalCol + shifts.indexOf(s)] = {
      v: total, s: { ...coverageStyle, numFmt: '0' },
    }
    rows.push(row)
  }
  // Daily total row.
  {
    const row: XlsxCell[] = Array.from({ length: cols }, () => ({ v: null, s: { fill: 'FFD9E2F3', border: allThin } }))
    row[0] = { v: 'إجمالي اليوم', s: coverageStyle }
    merges.push(`A${rows.length + 1}:C${rows.length + 1}`)
    for (let d = 0; d < dim; d++) {
      const col = xlsxColName(firstDayCol + d)
      const n = people.filter((p) => p.byDay.has(d + 1)).length
      const covFirst = lastStudentRow + 1, covLast = lastStudentRow + shifts.length
      row[firstDayCol + d] = {
        v: n, formula: `SUM(${col}${covFirst}:${col}${covLast})`,
        s: { ...coverageStyle, numFmt: '0' },
      }
    }
    rows.push(row)
  }
  // Sign-off row.
  const signRow = rows.length + 1
  const sign: XlsxCell[] = Array.from({ length: cols }, () => ({ v: null }))
  const meta = [
    input.version != null ? `النسخة v${input.version}` : '',
    `عدد الطلاب: ${people.length}`,
    input.generatedLabel ? `تاريخ التصدير: ${input.generatedLabel}` : '',
  ].filter(Boolean).join('   •   ')
  sign[0] = {
    v: `توقيع المشرف: ______________________        التاريخ: ______________        ${meta}`,
    s: { font: { name: FONT, size: 11, bold: true, color: INK }, align: center },
  }
  merges.push(`A${signRow}:${last}${signRow}`)
  rowHeights[signRow] = 30
  rows.push(sign)

  return {
    name: 'الروستر النهائي',
    rows, merges, rowHeights,
    widths: [6, 34, 11, ...Array(dim).fill(4.6), ...shifts.map(() => 7), 9, 14],
    freeze: { cols: 3, rows: 5 },
    autoFilter: `A5:${last}${Math.max(5, lastStudentRow)}`,
    print: {
      orientation: 'landscape', paperSize: 8, // A3: 31 day columns stay legible
      fitToWidth: 1, fitToHeight: 0,
      margins: { left: 0.2, right: 0.2, top: 0.35, bottom: 0.35, header: 0.2, footer: 0.2 },
      printTitleRows: '1:5', horizontalCentered: true,
      footer: '&C&P / &N', // Arabic footers garble bidi in some renderers
    },
  }
}

function namesSheet(input: DoctorXlsxInput, people: NormPerson[]): XlsxSheet {
  // The PDF page: A=م B=الاسم C=م D=الاسم in logical columns; the RTL view
  // puts 1..half on the right and the rest on the left, exactly as printed.
  const cols = 4
  const { rows, merges } = titleBlock(input, cols)
  const rowHeights: Record<number, number> = { 1: 28, 2: 28, 3: 32, 4: 22 }
  rows.push([
    { v: 'م', s: nameHeaderStyle }, { v: 'الاسم', s: nameHeaderStyle },
    { v: 'م', s: nameHeaderStyle }, { v: 'الاسم', s: nameHeaderStyle },
  ])
  const half = Math.ceil(people.length / 2)
  const numStyle: XlsxStyle = {
    font: { name: FONT, size: 12, color: INK }, align: center, border: allThin,
  }
  const nameStyle: XlsxStyle = {
    font: { name: FONT, size: 12, bold: true, color: INK }, align: right, border: allThin,
  }
  for (let i = 0; i < half; i++) {
    const a = people[i], b = people[i + half]
    rowHeights[rows.length + 1] = 22
    rows.push([
      { v: i + 1, s: numStyle }, { v: a.name, s: nameStyle },
      b ? { v: i + half + 1, s: numStyle } : { v: null, s: numStyle },
      b ? { v: b.name, s: nameStyle } : { v: null, s: nameStyle },
    ])
  }
  const signRow = rows.length + 1
  const sign: XlsxCell[] = Array.from({ length: cols }, () => ({ v: null }))
  sign[0] = {
    v: `عدد الطلاب: ${people.length}        توقيع المشرف: ______________________`,
    s: { font: { name: FONT, size: 11, bold: true, color: INK }, align: center },
  }
  merges.push(`A${signRow}:D${signRow}`)
  rowHeights[signRow] = 30
  rows.push(sign)
  return {
    name: 'كشف الأسماء',
    rows, merges, rowHeights,
    widths: [7, 44, 7, 44],
    freeze: { cols: 0, rows: 4 },
    print: {
      orientation: 'portrait', paperSize: 9, // A4, like the PDF (Letter in the source)
      fitToWidth: 1, fitToHeight: 1,
      margins: { left: 0.35, right: 0.35, top: 0.4, bottom: 0.4, header: 0.2, footer: 0.2 },
      printTitleRows: '1:4', horizontalCentered: true,
      footer: '&C&P / &N', // Arabic footers garble bidi in some renderers
    },
  }
}

/** Build the doctor workbook. Returns raw .xlsx bytes (store-method zip). */
export function buildDoctorXlsx(input: DoctorXlsxInput): Uint8Array {
  const people = normalizePeople(input)
  const shifts: DoctorShiftType[] = input.shiftTypes.map((s) =>
    typeof s === 'string' ? { code: s } : s)
  return buildStyledXlsx([rosterSheet(input, people, shifts), namesSheet(input, people)])
}

export const DOCTOR_XLSX_MIME =
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'

export function buildDoctorXlsxBlob(input: DoctorXlsxInput): Blob {
  return new Blob([buildDoctorXlsx(input) as BlobPart], { type: DOCTOR_XLSX_MIME })
}

export function doctorXlsxFilename(input: DoctorXlsxInput): string {
  const safe = input.roomName.replace(/[\\/:*?"<>|]/g, '-').trim() || 'roster'
  return `roster-doctor-${safe}${input.month ? '-' + input.month : ''}.xlsx`
}

/** Browser helper: build + trigger the download. No-op-safe outside DOM. */
export function downloadDoctorXlsx(input: DoctorXlsxInput, filename = doctorXlsxFilename(input)): void {
  if (typeof document === 'undefined') throw new Error('downloadDoctorXlsx needs a browser DOM')
  const url = URL.createObjectURL(buildDoctorXlsxBlob(input))
  const a = document.createElement('a')
  a.href = url
  a.download = filename
  a.click()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}

/** Adapter from the room/project state shape the frontend already holds
 *  (people + flat assignments + cfg.shifts), so wiring is one call:
 *  downloadDoctorXlsx(doctorInputFromState(state)) */
export function doctorInputFromState(state: {
  roomName: string
  month: string
  version?: number
  people: Array<{ id: string; code?: string; fullName: string; excluded?: boolean; reviewStatus?: string }>
  assignments: Array<{ personId: string; day: number; shift: string; source?: string }>
  cfg: { shifts: DoctorShiftType[] }
  generatedLabel?: string
}): DoctorXlsxInput {
  const byPerson = new Map<string, Array<{ day: number; shift: string; custom?: boolean }>>()
  for (const a of state.assignments) {
    if (!byPerson.has(a.personId)) byPerson.set(a.personId, [])
    byPerson.get(a.personId)!.push({ day: a.day, shift: a.shift, custom: a.source === 'manual' })
  }
  return {
    roomName: state.roomName,
    month: state.month,
    monthLabel: `${monthLabelOf(state.month)} ${state.month.slice(0, 4)}`,
    version: state.version,
    generatedLabel: state.generatedLabel,
    daysInMonth: daysInMonthOf(state.month),
    shiftTypes: state.cfg.shifts,
    people: state.people.map((p) => ({
      code: p.code, name: p.fullName, excluded: p.excluded, reviewStatus: p.reviewStatus,
      assignments: byPerson.get(p.id) ?? [],
    })),
  }
}
