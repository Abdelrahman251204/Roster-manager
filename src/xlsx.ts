// Roster Manager XLSX round trip (PRD §10), hand-rolled zip + XML so it runs
// identically in the browser, a Cloudflare Worker and Node 24 with no deps.
// Export uses the zip "store" method and inline strings; import additionally
// understands deflate entries and shared strings, because a workbook that
// went through Excel/LibreOffice comes back in that shape.
// Phone numbers are never written to the file (PRD §12.2).
import {
  WEEKDAYS_AR, shiftName, daysInMonthOf, weekdayOf, monthLabelOf,
  dailyRange, fulfilment, normalizeName,
} from './domain.ts'
import type { RoomConfig, Person, PrefCell, AssignCell, Shift } from './domain.ts'

export interface WorkbookData {
  roomName: string; month: string; version: number
  people: Person[]; prefs: PrefCell[]; assignments: AssignCell[]
  submittedIds: Set<string>; cfg: RoomConfig
}
export interface ImportResult {
  ok: boolean
  assignments: AssignCell[]        // parsed, source 'import' (empty if template invalid)
  violations: Array<{ code: string; personId?: string; day?: number; message: string }>
  diff: { cells: number; people: string[]; biggest?: { personId: string; cells: number }; details: Array<{ personId: string; day: number; from: string; to: string }> }
}

// ---------------------------------------------------------------------------
// Small shared helpers
// ---------------------------------------------------------------------------
const esc = (s: string) =>
  s.replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\uFFFE\uFFFF]/g, '')
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;').replace(/'/g, '&apos;')

const colName = (idx: number) => { // 0-based -> A, B, ..., AA
  let n = idx + 1, out = ''
  while (n > 0) { const r = (n - 1) % 26; out = String.fromCharCode(65 + r) + out; n = Math.floor((n - 1) / 26) }
  return out
}
const colIndex = (letters: string) => {
  let n = 0
  for (const ch of letters.toUpperCase()) n = n * 26 + (ch.charCodeAt(0) - 64)
  return n - 1
}

// Style indexes into cellXfs in stylesXml() below.
const S = { plain: 0, title: 1, header: 2, red: 3, green: 4, yellow: 5, white: 6, center: 7, unavailable: 8, bold: 9 } as const

type Cell = { v: string | number | null; s?: number }
const cellXml = (row: number, col: number, c: Cell) => {
  const ref = `${colName(col)}${row}`
  const style = c.s ? ` s="${c.s}"` : ''
  if (c.v == null || c.v === '') return c.s ? `<c r="${ref}"${style}/>` : ''
  if (typeof c.v === 'number') return `<c r="${ref}"${style}><v>${c.v}</v></c>`
  return `<c r="${ref}"${style} t="inlineStr"><is><t xml:space="preserve">${esc(c.v)}</t></is></c>`
}

interface SheetDef { name: string; rows: Cell[][]; widths?: number[]; freezeCols?: number; rowHeights?: Record<number, number> }

function sheetXml(sheet: SheetDef): string {
  const maxCol = Math.max(1, ...sheet.rows.map((r) => r.length))
  const cols = sheet.widths?.length
    ? `<cols>${sheet.widths.map((w, i) => `<col min="${i + 1}" max="${i + 1}" width="${w}" customWidth="1"/>`).join('')}</cols>`
    : ''
  const freeze = sheet.freezeCols
    ? `<pane xSplit="${sheet.freezeCols}" ySplit="2" topLeftCell="${colName(sheet.freezeCols)}3" activePane="bottomRight" state="frozen"/><selection pane="topRight" activeCell="${colName(sheet.freezeCols)}1" sqref="${colName(sheet.freezeCols)}1"/><selection pane="bottomLeft" activeCell="A3" sqref="A3"/><selection pane="bottomRight" activeCell="${colName(sheet.freezeCols)}3" sqref="${colName(sheet.freezeCols)}3"/>`
    : `<selection activeCell="A1" sqref="A1"/>`
  const rows = sheet.rows.map((cells, ri) => {
    const row = ri + 1
    const h = sheet.rowHeights?.[row]
    const inner = cells.map((c, ci) => cellXml(row, ci, c)).join('')
    return `<row r="${row}"${h ? ` ht="${h}" customHeight="1"` : ''}>${inner}</row>`
  }).join('')
  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n` +
    `<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" ` +
    `xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">` +
    `<dimension ref="A1:${colName(maxCol - 1)}${sheet.rows.length}"/>` +
    `<sheetViews><sheetView workbookViewId="0" rightToLeft="1">${freeze}</sheetView></sheetViews>` +
    `<sheetFormatPr defaultRowHeight="15"/>${cols}<sheetData>${rows}</sheetData></worksheet>`
}

function stylesXml(): string {
  // fills: 0 none, 1 gray125 (both mandatory), then our tints.
  const fills = ['none', 'gray125']
  const solid = (rgb: string) => `<fill><patternFill patternType="solid"><fgColor rgb="${rgb}"/><bgColor rgb="${rgb}"/></patternFill></fill>`
  const fillXml = [
    `<fill><patternFill patternType="${fills[0]}"/></fill>`,
    `<fill><patternFill patternType="${fills[1]}"/></fill>`,
    solid('FFD9E2F3'), // 2 header
    solid('FFFFC7CE'), // 3 red: changed from preference (PRD §10.1)
    solid('FFC6EFCE'), // 4 green band >90%
    solid('FFFFEB9C'), // 5 yellow band 70-80%
    solid('FFFFFFFF'), // 6 white band (explicit, PRD §7.2)
    solid('FFD9D9D9'), // 7 «مش متاح»
  ].join('')
  const fonts = [
    `<font><sz val="11"/><name val="Calibri"/></font>`,
    `<font><b/><sz val="14"/><name val="Calibri"/></font>`,
    `<font><b/><sz val="11"/><name val="Calibri"/></font>`,
  ].join('')
  const center = `<alignment horizontal="center" vertical="center" wrapText="1"/>`
  const xf = (font: number, fill: number, align = '') =>
    `<xf numFmtId="0" fontId="${font}" fillId="${fill}" borderId="0" xfId="0"` +
    `${font ? ' applyFont="1"' : ''}${fill ? ' applyFill="1"' : ''}${align ? ' applyAlignment="1"' : ''}>${align}</xf>`
  const cellXfs = [
    xf(0, 0),                 // 0 plain
    xf(1, 0),                 // 1 title
    xf(2, 2, center),         // 2 header
    xf(0, 3, center),         // 3 red
    xf(0, 4, center),         // 4 green
    xf(0, 5, center),         // 5 yellow
    xf(0, 6, center),         // 6 white
    xf(0, 0, center),         // 7 center
    xf(0, 7, center),         // 8 unavailable
    xf(2, 0),                 // 9 bold
  ].join('')
  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n` +
    `<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">` +
    `<fonts count="3">${fonts}</fonts><fills count="8">${fillXml}</fills>` +
    `<borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders>` +
    `<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>` +
    `<cellXfs count="9">${cellXfs}</cellXfs>` +
    `<cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>`
}

// ---------------------------------------------------------------------------
// Zip writer (store method, correct CRC32) — no compression needed at this size
// ---------------------------------------------------------------------------
const CRC_TABLE = (() => {
  const t = new Uint32Array(256)
  for (let n = 0; n < 256; n++) {
    let c = n
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
    t[n] = c >>> 0
  }
  return t
})()
function crc32(bytes: Uint8Array): number {
  let c = 0xffffffff
  for (let i = 0; i < bytes.length; i++) c = CRC_TABLE[(c ^ bytes[i]) & 0xff] ^ (c >>> 8)
  return (c ^ 0xffffffff) >>> 0
}

function zipStore(files: Array<{ name: string; data: Uint8Array }>): Uint8Array {
  const enc = new TextEncoder()
  const chunks: Uint8Array[] = []
  const central: Uint8Array[] = []
  let offset = 0
  // Fixed DOS timestamp (2026-01-01 00:00) so exports are byte-stable.
  const dosTime = 0, dosDate = ((2026 - 1980) << 9) | (1 << 5) | 1
  for (const f of files) {
    const nameBytes = enc.encode(f.name)
    const crc = crc32(f.data)
    const local = new DataView(new ArrayBuffer(30))
    local.setUint32(0, 0x04034b50, true)
    local.setUint16(4, 20, true)            // version needed
    local.setUint16(6, 0x0800, true)        // UTF-8 filename flag
    local.setUint16(8, 0, true)             // method: store
    local.setUint16(10, dosTime, true)
    local.setUint16(12, dosDate, true)
    local.setUint32(14, crc, true)
    local.setUint32(18, f.data.length, true)
    local.setUint32(22, f.data.length, true)
    local.setUint16(26, nameBytes.length, true)
    local.setUint16(28, 0, true)
    chunks.push(new Uint8Array(local.buffer), nameBytes, f.data)

    const cen = new DataView(new ArrayBuffer(46))
    cen.setUint32(0, 0x02014b50, true)
    cen.setUint16(4, 20, true)              // version made by
    cen.setUint16(6, 20, true)
    cen.setUint16(8, 0x0800, true)
    cen.setUint16(10, 0, true)
    cen.setUint16(12, dosTime, true)
    cen.setUint16(14, dosDate, true)
    cen.setUint32(16, crc, true)
    cen.setUint32(20, f.data.length, true)
    cen.setUint32(24, f.data.length, true)
    cen.setUint16(28, nameBytes.length, true)
    cen.setUint32(42, offset, true)
    central.push(new Uint8Array(cen.buffer), nameBytes)
    offset += 30 + nameBytes.length + f.data.length
  }
  const centralSize = central.reduce((s, c) => s + c.length, 0)
  const end = new DataView(new ArrayBuffer(22))
  end.setUint32(0, 0x06054b50, true)
  end.setUint16(8, files.length, true)
  end.setUint16(10, files.length, true)
  end.setUint32(12, centralSize, true)
  end.setUint32(16, offset, true)
  const all = [...chunks, ...central, new Uint8Array(end.buffer)]
  const out = new Uint8Array(all.reduce((s, c) => s + c.length, 0))
  let pos = 0
  for (const c of all) { out.set(c, pos); pos += c.length }
  return out
}

// ---------------------------------------------------------------------------
// Export (PRD §10.1)
// ---------------------------------------------------------------------------
const titleOf = (data: WorkbookData) =>
  `${data.roomName} — ${monthLabelOf(data.month)} ${data.month.split('-')[0]} (${data.month}) — النسخة v${data.version}`

function peopleSheet(data: WorkbookData, kind: 'roster' | 'prefs'): SheetDef {
  const dim = daysInMonthOf(data.month)
  const prefMap = new Map(data.prefs.map((p) => [`${p.personId}|${p.day}`, p]))
  const assignMap = new Map(data.assignments.map((a) => [`${a.personId}|${a.day}`, a]))
  const dayHeaders: Cell[] = []
  for (let d = 1; d <= dim; d++)
    dayHeaders.push({ v: `${d}\n${WEEKDAYS_AR[weekdayOf(data.month, d)]}`, s: S.header })
  const rows: Cell[][] = [
    [{ v: titleOf(data), s: S.title }],
    [{ v: 'code', s: S.header }, { v: 'name', s: S.header }, { v: 'room', s: S.header },
     ...dayHeaders,
     ...data.cfg.shiftTypes.map((s) => ({ v: s, s: S.header })), { v: 'total', s: S.header }],
  ]
  for (const person of data.people) {
    const counts: Record<string, number> = Object.fromEntries(data.cfg.shiftTypes.map((s) => [s, 0]))
    const dayCells: Cell[] = []
    for (let d = 1; d <= dim; d++) {
      const pref = prefMap.get(`${person.id}|${d}`)
      if (kind === 'prefs') {
        if (pref?.unavailable) dayCells.push({ v: 'مش متاح', s: S.unavailable })
        else if (pref?.shift) { counts[pref.shift] = (counts[pref.shift] ?? 0) + 1; dayCells.push({ v: pref.shift, s: S.center }) }
        else dayCells.push({ v: null })
      } else {
        const a = assignMap.get(`${person.id}|${d}`)
        // Red = differs from the submitted preference (incl. a requested day
        // that was dropped, or an assigned day that was never requested).
        // Non-submitters have no preference to differ from, so no red.
        const changed = data.submittedIds.has(person.id) &&
          (pref?.unavailable ? !!a : (pref?.shift ?? null) !== (a?.shift ?? null))
        if (a) counts[a.shift] = (counts[a.shift] ?? 0) + 1
        dayCells.push({ v: a?.shift ?? null, s: changed ? S.red : S.center })
      }
    }
    rows.push([
      { v: person.code }, { v: person.fullName }, { v: data.roomName },
      ...dayCells,
      ...data.cfg.shiftTypes.map((s) => ({ v: counts[s] ?? 0, s: S.center })),
      { v: Object.values(counts).reduce((a, b) => a + b, 0), s: S.center },
    ])
  }
  return {
    name: kind === 'roster' ? 'الروستر' : 'الرغبات', rows, freezeCols: 3,
    widths: [10, 28, 16, ...Array(dim).fill(7), ...data.cfg.shiftTypes.map(() => 6), 8],
    rowHeights: { 2: 30 },
  }
}

function coverageSheet(data: WorkbookData): SheetDef {
  const dim = daysInMonthOf(data.month)
  const shifts = data.cfg.shiftTypes
  const header: Cell[] = [{ v: 'اليوم', s: S.header }, { v: 'يوم الأسبوع', s: S.header }]
  for (const sh of shifts) {
    header.push(
      { v: `${shiftName(data.cfg, sh)} (${sh})`, s: S.header },
      { v: `الحد الأدنى ${sh}`, s: S.header },
      { v: `الحد الأقصى ${sh}`, s: S.header },
      { v: `الفرق عن النطاق ${sh}`, s: S.header },
      { v: `حالة ${sh}`, s: S.header },
    )
  }
  const rows: Cell[][] = [[{ v: titleOf(data), s: S.title }], header]
  for (let d = 1; d <= dim; d++) {
    const row: Cell[] = [{ v: d, s: S.center }, { v: WEEKDAYS_AR[weekdayOf(data.month, d)], s: S.center }]
    for (const sh of shifts) {
      const count = data.assignments.filter((a) => a.day === d && a.shift === sh).length
      const { min, max } = dailyRange(data.cfg, data.month, d, sh)
      const gap = count < min ? count - min : count > max ? count - max : 0
      row.push(
        { v: count, s: S.center }, { v: min, s: S.center }, { v: max, s: S.center },
        { v: gap, s: gap === 0 ? S.center : S.red },
        { v: count < min ? 'أقل من الحد الأدنى' : count > max ? 'أكتر من الحد الأقصى' : 'داخل النطاق', s: S.center },
      )
    }
    rows.push(row)
  }
  return { name: 'التغطية', rows, widths: [8, 14, ...Array(shifts.length * 5).fill(13)] }
}

function fulfilmentSheet(data: WorkbookData): SheetDef {
  const rows: Cell[][] = [
    [{ v: titleOf(data), s: S.title }],
    [{ v: 'code', s: S.header }, { v: 'name', s: S.header }, { v: 'room', s: S.header },
     { v: 'المطلوب', s: S.header }, { v: 'المتحقق', s: S.header }, { v: 'النسبة %', s: S.header },
     { v: 'الحالة', s: S.header }],
  ]
  const byId = new Map(fulfilment(data.people, data.prefs, data.assignments, data.submittedIds, data.cfg.bands)
    .map((f) => [f.personId, f]))
  for (const person of data.people) {
    const f = byId.get(person.id)!
    const bandStyle = f.band === 'green' ? S.green : f.band === 'yellow' ? S.yellow : S.white
    rows.push([
      { v: person.code }, { v: person.fullName }, { v: data.roomName },
      { v: f.requested, s: S.center }, { v: f.matched, s: S.center },
      f.pct == null ? { v: 'ما سجّلش', s: S.center } : { v: f.pct, s: bandStyle },
      { v: f.pct == null ? 'ما سجّلش' : f.band === 'green' ? 'أكتر من 90%' : f.band === 'yellow' ? '70–80%' : 'بره النطاقين', s: S.center },
    ])
  }
  return { name: 'النسب', rows, widths: [10, 28, 16, 12, 12, 12, 16] }
}

function departmentsSheet(data: WorkbookData): SheetDef {
  const departments = data.cfg.rotation?.departments ?? []
  const rows: Cell[][] = [
    [{ v: titleOf(data), s: S.title }],
    [{ v: 'code', s: S.header }, { v: 'name', s: S.header }, { v: 'room', s: S.header },
     ...departments.map((d) => ({ v: d, s: S.header })),
     { v: 'total', s: S.header }],
  ]
  for (const person of data.people) {
    const mine = data.assignments.filter((a) => a.personId === person.id)
    rows.push([
      { v: person.code }, { v: person.fullName }, { v: data.roomName },
      ...departments.map((d) => ({ v: mine.filter((a) => a.department === d).length, s: S.center })),
      { v: mine.length, s: S.center },
    ])
  }
  return { name: 'الأقسام', rows, widths: [10, 28, 16, ...departments.map(() => 16), 8] }
}

export function exportXlsx(data: WorkbookData): Uint8Array {
  const sheets: SheetDef[] = [
    peopleSheet(data, 'roster'),
    peopleSheet(data, 'prefs'),
    coverageSheet(data),
    fulfilmentSheet(data),
  ]
  if (data.cfg.rotation) sheets.push(departmentsSheet(data))

  const enc = new TextEncoder()
  const contentTypes = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n` +
    `<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">` +
    `<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>` +
    `<Default Extension="xml" ContentType="application/xml"/>` +
    `<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>` +
    `<Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>` +
    sheets.map((_, i) => `<Override PartName="/xl/worksheets/sheet${i + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`).join('') +
    `</Types>`
  const rootRels = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n` +
    `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">` +
    `<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>`
  const workbook = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n` +
    `<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" ` +
    `xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">` +
    `<bookViews><workbookView xWindow="0" yWindow="0" windowWidth="16000" windowHeight="9000"/></bookViews>` +
    `<sheets>${sheets.map((s, i) => `<sheet name="${esc(s.name)}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`).join('')}</sheets></workbook>`
  const workbookRels = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n` +
    `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">` +
    sheets.map((_, i) => `<Relationship Id="rId${i + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`).join('') +
    `<Relationship Id="rId${sheets.length + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>`

  return zipStore([
    { name: '[Content_Types].xml', data: enc.encode(contentTypes) },
    { name: '_rels/.rels', data: enc.encode(rootRels) },
    { name: 'xl/workbook.xml', data: enc.encode(workbook) },
    { name: 'xl/_rels/workbook.xml.rels', data: enc.encode(workbookRels) },
    { name: 'xl/styles.xml', data: enc.encode(stylesXml()) },
    ...sheets.map((s, i) => ({ name: `xl/worksheets/sheet${i + 1}.xml`, data: enc.encode(sheetXml(s)) })),
  ])
}

// ---------------------------------------------------------------------------
// Import (PRD §10.2, rules R-40..R-46). Async because deflate entries need
// DecompressionStream; the parsed result is then validated by the caller
// (validateAssignments) — this function only parses, matches and diffs.
// ---------------------------------------------------------------------------
async function unzip(bytes: Uint8Array): Promise<Map<string, Uint8Array>> {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  // Find End Of Central Directory (scan back over a possible zip comment).
  let eocd = -1
  for (let i = bytes.length - 22; i >= Math.max(0, bytes.length - 22 - 65536); i--) {
    if (view.getUint32(i, true) === 0x06054b50) { eocd = i; break }
  }
  if (eocd < 0) throw new Error('الملف مش ملف xlsx سليم (مفيش فهرس zip).')
  const count = view.getUint16(eocd + 10, true)
  let pos = view.getUint32(eocd + 16, true)
  const dec = new TextDecoder()
  const out = new Map<string, Uint8Array>()
  for (let n = 0; n < count; n++) {
    if (view.getUint32(pos, true) !== 0x02014b50) throw new Error('الملف مش ملف xlsx سليم (فهرس zip بايظ).')
    const method = view.getUint16(pos + 10, true)
    const compSize = view.getUint32(pos + 20, true)
    const nameLen = view.getUint16(pos + 28, true)
    const extraLen = view.getUint16(pos + 30, true)
    const commentLen = view.getUint16(pos + 32, true)
    const localOffset = view.getUint32(pos + 42, true)
    const name = dec.decode(bytes.subarray(pos + 46, pos + 46 + nameLen))
    // Local header repeats name/extra with possibly different extra length.
    const lNameLen = view.getUint16(localOffset + 26, true)
    const lExtraLen = view.getUint16(localOffset + 28, true)
    const dataStart = localOffset + 30 + lNameLen + lExtraLen
    const comp = bytes.subarray(dataStart, dataStart + compSize)
    if (method === 0) {
      out.set(name, new Uint8Array(comp))
    } else if (method === 8) {
      const stream = new Blob([comp as BlobPart]).stream()
        .pipeThrough(new DecompressionStream('deflate-raw'))
      out.set(name, new Uint8Array(await new Response(stream).arrayBuffer()))
    } else {
      throw new Error(`طريقة ضغط مش مدعومة في الملف (${method}).`)
    }
    pos += 46 + nameLen + extraLen + commentLen
  }
  return out
}

const unesc = (s: string) =>
  s.replace(/&#x([0-9a-fA-F]+);/g, (_, h) => String.fromCodePoint(parseInt(h, 16)))
    .replace(/&#(\d+);/g, (_, d) => String.fromCodePoint(Number(d)))
    .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'").replace(/&amp;/g, '&')

const attr = (tag: string, name: string) => {
  const m = tag.match(new RegExp(`(?:^|\\s)${name.replace(':', '\\:')}="([^"]*)"`))
  return m ? unesc(m[1]) : null
}

/** All <t> text inside an <si>/<is> fragment (rich-text runs concatenated). */
function textOf(fragment: string): string {
  let out = ''
  for (const m of fragment.matchAll(/<t(?:\s[^>]*)?>([\s\S]*?)<\/t>/g)) out += unesc(m[1])
  return out
}

/** Parse a worksheet into row number -> (column index -> string value). */
function parseSheet(xml: string, sharedStrings: string[]): Map<number, Map<number, string>> {
  const rows = new Map<number, Map<number, string>>()
  for (const rowMatch of xml.matchAll(/<row\b([^>]*)>([\s\S]*?)<\/row>|<row\b([^>]*)\/>/g)) {
    const rowAttrs = rowMatch[1] ?? rowMatch[3] ?? ''
    const rowNum = Number(attr(rowAttrs, 'r') ?? rows.size + 1)
    const cells = new Map<number, string>()
    const inner = rowMatch[2] ?? ''
    for (const cellMatch of inner.matchAll(/<c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g)) {
      const attrs = cellMatch[1]
      const body = cellMatch[2] ?? ''
      const ref = attr(attrs, 'r')
      const col = ref ? colIndex(ref.replace(/[0-9]+$/, '')) : cells.size
      const type = attr(attrs, 't')
      let value = ''
      if (type === 'inlineStr') value = textOf(body)
      else {
        const v = body.match(/<v>([\s\S]*?)<\/v>/)?.[1]
        if (v != null) value = type === 's' ? (sharedStrings[Number(v)] ?? '') : unesc(v)
        else if (type === 'str') value = textOf(body)
      }
      // Fills/styles (R-46) and formulas are presentation only: value is truth.
      cells.set(col, value)
    }
    rows.set(rowNum, cells)
  }
  return rows
}

function parseSharedStrings(xml: string | undefined): string[] {
  if (!xml) return []
  return [...xml.matchAll(/<si>([\s\S]*?)<\/si>/g)].map((m) => textOf(m[1]))
}

const emptyDiff = (): ImportResult['diff'] => ({ cells: 0, people: [], details: [] })

function suggestionFor(name: string, people: Person[]): string | null {
  const target = normalizeName(name)
  const targetTokens = new Set(target.split(' '))
  let best: { name: string; score: number } | null = null
  for (const p of people) {
    const cand = normalizeName(p.fullName)
    const shared = cand.split(' ').filter((t) => targetTokens.has(t)).length
    // Token overlap first, then edit distance as tie-break / fallback.
    let score = shared * 100
    if (cand.startsWith(target) || target.startsWith(cand)) score += 50
    const dist = levenshtein(target, cand)
    if (dist <= 3) score += 40 - dist * 10
    if (score > 0 && (!best || score > best.score)) best = { name: p.fullName, score }
  }
  return best?.name ?? null
}
function levenshtein(a: string, b: string): number {
  const dp = Array.from({ length: b.length + 1 }, (_, i) => i)
  for (let i = 1; i <= a.length; i++) {
    let prev = dp[0]; dp[0] = i
    for (let j = 1; j <= b.length; j++) {
      const tmp = dp[j]
      dp[j] = Math.min(dp[j] + 1, dp[j - 1] + 1, prev + (a[i - 1] === b[j - 1] ? 0 : 1))
      prev = tmp
    }
  }
  return dp[b.length]
}

export async function importXlsx(bytes: Uint8Array, data: WorkbookData): Promise<ImportResult> {
  const violations: ImportResult['violations'] = []
  const dim = daysInMonthOf(data.month)
  const templateFail = (message: string): ImportResult => ({
    ok: false, assignments: [], diff: emptyDiff(),
    violations: [{ code: 'R-40', message }],
  })

  let files: Map<string, Uint8Array>
  try {
    files = await unzip(bytes)
  } catch (e) {
    return templateFail(`${e instanceof Error ? e.message : 'الملف مش مقروء.'} نزّل القالب من جديد واملاه.`)
  }
  const dec = new TextDecoder()
  const read = (name: string) => {
    const b = files.get(name)
    return b ? dec.decode(b) : undefined
  }
  const workbookXml = read('xl/workbook.xml')
  if (!workbookXml) return templateFail('الملف ناقص xl/workbook.xml، مش قالب الروستر. نزّل القالب من جديد واملاه.')

  // Sheet name -> part path, via workbook.xml + its rels.
  const rels = new Map<string, string>()
  for (const m of (read('xl/_rels/workbook.xml.rels') ?? '').matchAll(/<Relationship\b([^>]*)\/>/g)) {
    const id = attr(m[1], 'Id'), target = attr(m[1], 'Target')
    if (id && target) rels.set(id, target.replace(/^\//, '').replace(/^xl\//, ''))
  }
  const sheets: Array<{ name: string; path: string }> = []
  for (const m of workbookXml.matchAll(/<sheet\b([^>]*)\/>/g)) {
    const name = attr(m[1], 'name') ?? ''
    const rid = attr(m[1], 'r:id') ?? attr(m[1], 'id') ?? ''
    const target = rels.get(rid)
    if (target) sheets.push({ name, path: `xl/${target}` })
  }
  if (!sheets.length) return templateFail('الملف مفيهوش شيتات مقروءة. نزّل القالب من جديد واملاه.')
  // Only الروستر is imported; edits in الرغبات are ignored by construction.
  const rosterSheet = sheets.find((s) => s.name.trim() === 'الروستر') ?? sheets[0]
  const sheetXmlText = read(rosterSheet.path)
  if (!sheetXmlText) return templateFail(`شيت «${rosterSheet.name}» مش موجود في الملف. نزّل القالب من جديد واملاه.`)

  const shared = parseSharedStrings(read('xl/sharedStrings.xml'))
  const rows = parseSheet(sheetXmlText, shared)
  const rowNums = [...rows.keys()].sort((a, b) => a - b)

  // Locate the header row: the first row naming code/name or carrying day
  // numbers (the title row above it carries room/month/version, PRD §5).
  const isCode = (v: string) => ['code', 'الكود', 'كود'].includes(v.trim().toLowerCase())
  const isName = (v: string) => ['name', 'الاسم', 'اسم'].includes(v.trim().toLowerCase())
  const isRoom = (v: string) => ['room', 'الغرفة', 'غرفة'].includes(v.trim().toLowerCase())
  const computedCols = new Set(['l', 'n', 'm', 'total', 'المجموع', 'الإجمالي', 'الاجمالي',
    ...data.cfg.shiftTypes.map((s) => s.toLowerCase())])
  const isComputed = (v: string) => computedCols.has(v.trim().toLowerCase())
  const dayOfHeader = (v: string): number | null => {
    const m = v.trim().match(/^(\d{1,2})(?:\s|[\n\r\-–—/]|$)/)
    return m ? Number(m[1]) : null
  }
  let headerRow = -1
  for (const rn of rowNums.slice(0, 10)) {
    const values = [...(rows.get(rn)?.values() ?? [])]
    if (values.some((v) => isCode(v) || isName(v)) ||
        values.filter((v) => dayOfHeader(v) != null).length >= 7) { headerRow = rn; break }
  }
  if (headerRow < 0)
    return templateFail('مش لاقي صف العناوين (code | name | room | الأيام) في شيت الروستر. نزّل القالب من جديد واملاه.')

  // Isolation (PRD §5): a title naming a different month is another project.
  for (const rn of rowNums.filter((r) => r < headerRow)) {
    for (const v of rows.get(rn)?.values() ?? []) {
      const m = v.match(/\b(\d{4}-\d{2})\b/)
      if (m && m[1] !== data.month)
        return templateFail(`الملف ده بتاع شهر ${m[1]} وإنت بتستورد في ${data.month}. نزّل قالب الشهر ده واملاه.`)
    }
  }

  const header = rows.get(headerRow)!
  let codeCol = -1, nameCol = -1
  const dayCols = new Map<number, number>() // day -> column index
  const unknownCols: string[] = []
  for (const [col, raw] of [...header.entries()].sort((a, b) => a[0] - b[0])) {
    const v = raw.trim()
    if (!v) continue
    if (isCode(v)) codeCol = col
    else if (isName(v)) nameCol = col
    else if (isRoom(v) || isComputed(v)) { /* room label / computed: R-45, ignored */ }
    else {
      const day = dayOfHeader(v)
      if (day != null && day >= 1 && day <= 31 && !dayCols.has(day)) dayCols.set(day, col)
      else unknownCols.push(v.replace(/\s+/g, ' '))
    }
  }
  // R-40: template shape — identity columns, exact day count, no strangers.
  if (codeCol < 0 && nameCol < 0)
    return templateFail('القالب ناقص عمود code وعمود name. نزّل القالب من جديد واملاه.')
  const expectedDays = Array.from({ length: dim }, (_, i) => i + 1)
  const daysOk = dayCols.size === dim && expectedDays.every((d) => dayCols.has(d))
  if (!daysOk || unknownCols.length) {
    const parts: string[] = []
    if (!daysOk) parts.push(`الملف فيه ${dayCols.size} عمود يوم بدل ${dim}`)
    if (unknownCols.length)
      parts.push(`وعمود${unknownCols.length > 1 ? 'ين' : ''} زيادة اسم${unknownCols.length > 1 ? 'هم' : 'ه'} «${unknownCols.join('»، «')}»`)
    return templateFail(`${parts.join('، ')}. نزّل القالب من جديد واملاه.`)
  }

  // Match people (R-41) and read cells (R-42).
  const byCode = new Map(data.people.map((p) => [p.code.trim(), p]))
  const byExactName = new Map(data.people.map((p) => [p.fullName.trim(), p]))
  const byNormName = new Map<string, Person[]>()
  for (const p of data.people) {
    const k = normalizeName(p.fullName)
    byNormName.set(k, [...(byNormName.get(k) ?? []), p])
  }
  const assignments: AssignCell[] = []
  const seenPeople = new Set<string>()
  for (const rn of rowNums.filter((r) => r > headerRow)) {
    const row = rows.get(rn)!
    const code = codeCol >= 0 ? (row.get(codeCol) ?? '').trim() : ''
    const name = nameCol >= 0 ? (row.get(nameCol) ?? '').trim() : ''
    const dayValues = expectedDays.map((d) => (row.get(dayCols.get(d)!) ?? '').trim())
    if (!code && !name && dayValues.every((v) => !v)) continue // blank row

    const codeMatch = code ? byCode.get(code) : undefined
    let nameMatch = name ? byExactName.get(name) : undefined
    if (!nameMatch && name) {
      const norm = byNormName.get(normalizeName(name)) ?? []
      if (norm.length === 1) nameMatch = norm[0]
      else if (norm.length > 1 && !codeMatch) {
        violations.push({ code: 'R-41', message: `الاسم «${name}» مطابق لأكتر من شخص: ${norm.map((p) => p.fullName).join('، ')}. حط الكود الصح واختار لكل واحد.` })
        continue
      }
    }
    if (codeMatch && nameMatch && codeMatch.id !== nameMatch.id) {
      violations.push({ code: 'R-41', personId: codeMatch.id, message: `الكود «${code}» بتاع ${codeMatch.fullName} بس الاسم مكتوب «${name}». صلّح الصف ده.` })
      continue
    }
    const person = codeMatch ?? nameMatch
    if (!person) {
      const suggestion = name ? suggestionFor(name, data.people) : null
      violations.push({
        code: 'R-41',
        message: `الاسم «${name || code}» مش متطابق مع حد في الغرفة${suggestion ? ` (ممكن يكون ${suggestion})` : ''}. اختر لكل واحد أو صلّح الاسم زي الكشف.`,
      })
      continue
    }
    if (seenPeople.has(person.id)) {
      violations.push({ code: 'R-41', personId: person.id, message: `${person.fullName} موجود في أكتر من صف في الملف. سيب صف واحد لكل شخص.` })
      continue
    }
    seenPeople.add(person.id)

    expectedDays.forEach((day, i) => {
      const raw = dayValues[i]
      if (!raw) return
      const upper = raw.toUpperCase()
      const byName = data.cfg.shifts?.find((s) => s.name === raw.trim())?.code
      const code = data.cfg.shiftTypes.includes(upper) ? upper : byName
      if (code) {
        assignments.push({ personId: person.id, day, shift: code, source: 'import' })
      } else {
        violations.push({
          code: 'R-42', personId: person.id, day,
          message: `يوم ${day} عند ${person.fullName} فيه «${raw}» بالنص. استخدم أكواد شيفتات الغرفة بس (${data.cfg.shiftTypes.join(' أو ')}).`,
        })
      }
    })
  }

  // Diff vs the current roster (R-44).
  const oldMap = new Map(data.assignments.map((a) => [`${a.personId}|${a.day}`, a.shift]))
  const newMap = new Map(assignments.map((a) => [`${a.personId}|${a.day}`, a.shift]))
  const order = new Map(data.people.map((p, i) => [p.id, i]))
  const details: ImportResult['diff']['details'] = []
  for (const key of new Set([...oldMap.keys(), ...newMap.keys()])) {
    const from = oldMap.get(key) ?? '', to = newMap.get(key) ?? ''
    if (from === to) continue
    const [personId, day] = key.split('|')
    details.push({ personId, day: Number(day), from, to })
  }
  details.sort((a, b) =>
    (order.get(a.personId) ?? 999) - (order.get(b.personId) ?? 999) || a.day - b.day)
  const perPerson = new Map<string, number>()
  for (const d of details) perPerson.set(d.personId, (perPerson.get(d.personId) ?? 0) + 1)
  const people = [...perPerson.keys()].sort((a, b) => (order.get(a) ?? 999) - (order.get(b) ?? 999))
  const biggest = people.length
    ? { personId: people.reduce((a, b) => (perPerson.get(b)! > perPerson.get(a)! ? b : a)), cells: 0 }
    : undefined
  if (biggest) biggest.cells = perPerson.get(biggest.personId)!

  return {
    ok: violations.length === 0,
    assignments,
    violations,
    diff: { cells: details.length, people, ...(biggest ? { biggest } : {}), details },
  }
}

// ---------------------------------------------------------------------------
// Additive generic styled-workbook writer (round 4, doctor XLSX).
// The round-trip export/import above is untouched. This builder reuses the
// same zip/escaping helpers and adds what a print-ready sheet needs and the
// round-trip writer deliberately does not have: merged title blocks, real
// borders, per-cell fonts/fills, formulas with cached values, freeze panes
// at an arbitrary row, auto-filters and page setup (orientation, paper,
// fit-to-page, margins, print titles, header/footer). Styles are interned
// by value so a 46x31 grid does not emit thousands of style records.
// ---------------------------------------------------------------------------
export interface XlsxFont { name?: string; size?: number; bold?: boolean; italic?: boolean; underline?: boolean; color?: string }
export interface XlsxBorderSide { style: 'thin' | 'medium' | 'thick' | 'double' | 'dashed' | 'dotted'; color?: string }
export interface XlsxStyle {
  font?: XlsxFont
  fill?: string                       // ARGB or RRGGBB solid fill
  border?: { left?: XlsxBorderSide; right?: XlsxBorderSide; top?: XlsxBorderSide; bottom?: XlsxBorderSide }
  align?: { horizontal?: 'left' | 'center' | 'right'; vertical?: 'top' | 'center' | 'bottom'; wrap?: boolean; readingOrder?: 1 | 2 }
  numFmt?: string                     // e.g. '0', '0.0%'
}
export interface XlsxCell { v?: string | number | null; s?: XlsxStyle; formula?: string }
export interface XlsxSheet {
  name: string
  rows: XlsxCell[][]
  widths?: number[]
  merges?: string[]                   // e.g. 'A1:D1' (logical columns, RTL view flips display)
  freeze?: { cols: number; rows: number }
  autoFilter?: string                 // e.g. 'A6:AL52'
  rowHeights?: Record<number, number>
  rtl?: boolean                       // default true (Arabic sheets)
  print?: {
    orientation?: 'portrait' | 'landscape'
    paperSize?: number                // OOXML: 1=Letter 5=Legal 8=A3 9=A4
    fitToWidth?: number; fitToHeight?: number   // 0 = as many as needed
    margins?: { left: number; right: number; top: number; bottom: number; header: number; footer: number }
    printTitleRows?: string           // e.g. '1:6'
    header?: string; footer?: string  // Excel codes allowed: &P page, &N pages, &D date
    horizontalCentered?: boolean
  }
}

const argb = (c: string) => {
  const h = c.replace(/^#/, '').toUpperCase()
  return h.length === 6 ? 'FF' + h : h
}

export function buildStyledXlsx(sheets: XlsxSheet[]): Uint8Array {
  // Intern fonts / fills / borders / xfs by their XML so repeats are free.
  const intern = (list: string[], xml: string) => {
    const i = list.indexOf(xml)
    if (i >= 0) return i
    list.push(xml)
    return list.length - 1
  }
  const fonts: string[] = []
  const fills: string[] = [
    '<fill><patternFill patternType="none"/></fill>',
    '<fill><patternFill patternType="gray125"/></fill>',
  ]
  const borders: string[] = []
  const numFmts: string[] = []
  const xfs: string[] = []
  const fontId = (f: XlsxFont = {}) => intern(fonts,
    `<font>${f.bold ? '<b/>' : ''}${f.italic ? '<i/>' : ''}${f.underline ? '<u/>' : ''}` +
    `<sz val="${f.size ?? 11}"/>${f.color ? `<color rgb="${argb(f.color)}"/>` : ''}` +
    `<name val="${esc(f.name ?? 'Calibri')}"/><family val="2"/></font>`)
  const fillId = (fill?: string) => fill
    ? intern(fills, `<fill><patternFill patternType="solid"><fgColor rgb="${argb(fill)}"/><bgColor rgb="${argb(fill)}"/></patternFill></fill>`)
    : 0
  const borderId = (b: XlsxStyle['border']) => {
    const one = (tag: string, s?: XlsxBorderSide) => s
      ? `<${tag} style="${s.style}"><color rgb="${argb(s.color ?? 'FF000000')}"/></${tag}>`
      : `<${tag}/>`
    return intern(borders,
      `<border>${one('left', b?.left)}${one('right', b?.right)}${one('top', b?.top)}${one('bottom', b?.bottom)}<diagonal/></border>`)
  }
  const numFmtId = (fmt?: string) => {
    if (!fmt || fmt === 'General') return 0
    if (fmt === '0') return 1
    const i = intern(numFmts, fmt)
    return 164 + i
  }
  const styleId = (s?: XlsxStyle) => {
    const a = s?.align
    const alignXml = a
      ? `<alignment${a.horizontal ? ` horizontal="${a.horizontal}"` : ''}${a.vertical ? ` vertical="${a.vertical}"` : ''}` +
        `${a.wrap ? ' wrapText="1"' : ''}${a.readingOrder ? ` readingOrder="${a.readingOrder}"` : ''}/>`
      : ''
    const f = fontId(s?.font), fl = fillId(s?.fill), bo = borderId(s?.border), nf = numFmtId(s?.numFmt)
    return intern(xfs,
      `<xf numFmtId="${nf}" fontId="${f}" fillId="${fl}" borderId="${bo}" xfId="0"` +
      ` applyFont="1"${fl ? ' applyFill="1"' : ''}${bo ? ' applyBorder="1"' : ''}` +
      `${nf ? ' applyNumberFormat="1"' : ''}${alignXml ? ' applyAlignment="1"' : ''}>${alignXml}</xf>`)
  }
  // Resolve every cell's style first so the style table is complete.
  const resolved = sheets.map((sheet) => sheet.rows.map((row) =>
    row.map((c) => ({ ...c, sid: styleId(c.s) }))))

  const sheetXmlStyled = (sheet: XlsxSheet, si: number): string => {
    const rows = resolved[si]
    const maxCol = Math.max(1, ...rows.map((r) => r.length))
    const cols = sheet.widths?.length
      ? `<cols>${sheet.widths.map((w, i) => `<col min="${i + 1}" max="${i + 1}" width="${w}" customWidth="1"/>`).join('')}</cols>`
      : ''
    const fz = sheet.freeze
    const freeze = fz && (fz.cols || fz.rows)
      ? `<pane xSplit="${fz.cols}" ySplit="${fz.rows}" topLeftCell="${colName(fz.cols)}${fz.rows + 1}" ` +
        `activePane="${fz.cols && fz.rows ? 'bottomRight' : fz.cols ? 'topRight' : 'bottomLeft'}" state="frozen"/>` +
        `<selection pane="bottomRight" activeCell="${colName(fz.cols)}${fz.rows + 1}" sqref="${colName(fz.cols)}${fz.rows + 1}"/>`
      : `<selection activeCell="A1" sqref="A1"/>`
    const body = rows.map((cells, ri) => {
      const row = ri + 1
      const h = sheet.rowHeights?.[row]
      const inner = cells.map((c, ci) => {
        const ref = `${colName(ci)}${row}`
        if (c.formula)
          return `<c r="${ref}" s="${c.sid}"><f>${esc(c.formula)}</f>` +
            (typeof c.v === 'number' ? `<v>${c.v}</v>` : '') + `</c>`
        if (c.v == null || c.v === '') return c.s ? `<c r="${ref}" s="${c.sid}"/>` : ''
        if (typeof c.v === 'number') return `<c r="${ref}" s="${c.sid}"><v>${c.v}</v></c>`
        return `<c r="${ref}" s="${c.sid}" t="inlineStr"><is><t xml:space="preserve">${esc(c.v)}</t></is></c>`
      }).join('')
      return `<row r="${row}"${h ? ` ht="${h}" customHeight="1"` : ''}>${inner}</row>`
    }).join('')
    const p = sheet.print
    const fit = p && (p.fitToWidth != null || p.fitToHeight != null)
    const m = p?.margins ?? { left: 0.25, right: 0.25, top: 0.4, bottom: 0.4, header: 0.2, footer: 0.2 }
    return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n` +
      `<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" ` +
      `xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">` +
      (fit ? `<sheetPr><pageSetUpPr fitToPage="1"/></sheetPr>` : '') +
      `<dimension ref="A1:${colName(maxCol - 1)}${rows.length}"/>` +
      `<sheetViews><sheetView workbookViewId="0"${sheet.rtl === false ? '' : ' rightToLeft="1"'} showGridLines="0">${freeze}</sheetView></sheetViews>` +
      `<sheetFormatPr defaultRowHeight="15"/>${cols}<sheetData>${body}</sheetData>` +
      (sheet.autoFilter ? `<autoFilter ref="${sheet.autoFilter}"/>` : '') +
      (sheet.merges?.length
        ? `<mergeCells count="${sheet.merges.length}">${sheet.merges.map((r) => `<mergeCell ref="${r}"/>`).join('')}</mergeCells>` : '') +
      (p?.horizontalCentered ? `<printOptions horizontalCentered="1"/>` : '') +
      `<pageMargins left="${m.left}" right="${m.right}" top="${m.top}" bottom="${m.bottom}" header="${m.header}" footer="${m.footer}"/>` +
      (p ? `<pageSetup paperSize="${p.paperSize ?? 9}" orientation="${p.orientation ?? 'portrait'}"` +
        (fit ? ` fitToWidth="${p.fitToWidth ?? 1}" fitToHeight="${p.fitToHeight ?? 0}"` : '') + `/>` : '') +
      (p?.header || p?.footer
        ? `<headerFooter>${p.header ? `<oddHeader>${esc(p.header)}</oddHeader>` : ''}` +
          `${p.footer ? `<oddFooter>${esc(p.footer)}</oddFooter>` : ''}</headerFooter>` : '') +
      `</worksheet>`
  }

  const styles =
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n` +
    `<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">` +
    (numFmts.length
      ? `<numFmts count="${numFmts.length}">${numFmts.map((f, i) => `<numFmt numFmtId="${164 + i}" formatCode="${esc(f)}"/>`).join('')}</numFmts>` : '') +
    `<fonts count="${fonts.length}">${fonts.join('')}</fonts>` +
    `<fills count="${fills.length}">${fills.join('')}</fills>` +
    `<borders count="${borders.length}">${borders.join('')}</borders>` +
    `<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>` +
    `<cellXfs count="${xfs.length}">${xfs.join('')}</cellXfs>` +
    `<cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>`

  const enc = new TextEncoder()
  const definedNames = sheets
    .map((s, i) => s.print?.printTitleRows
      ? `<definedName name="_xlnm.Print_Titles" localSheetId="${i}">'${esc(s.name.replace(/'/g, "''"))}'!$${s.print.printTitleRows.replace(':', ':$')}</definedName>`
      : '')
    .filter(Boolean).join('')
  const contentTypes = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n` +
    `<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">` +
    `<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>` +
    `<Default Extension="xml" ContentType="application/xml"/>` +
    `<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>` +
    `<Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>` +
    sheets.map((_, i) => `<Override PartName="/xl/worksheets/sheet${i + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`).join('') +
    `</Types>`
  const rootRels = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n` +
    `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">` +
    `<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>`
  const workbook = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n` +
    `<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" ` +
    `xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">` +
    `<bookViews><workbookView xWindow="0" yWindow="0" windowWidth="16000" windowHeight="9000"/></bookViews>` +
    `<sheets>${sheets.map((s, i) => `<sheet name="${esc(s.name.slice(0, 31))}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`).join('')}</sheets>` +
    (definedNames ? `<definedNames>${definedNames}</definedNames>` : '') +
    `<calcPr fullCalcOnLoad="1"/></workbook>`
  const workbookRels = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n` +
    `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">` +
    sheets.map((_, i) => `<Relationship Id="rId${i + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`).join('') +
    `<Relationship Id="rId${sheets.length + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>`

  return zipStore([
    { name: '[Content_Types].xml', data: enc.encode(contentTypes) },
    { name: '_rels/.rels', data: enc.encode(rootRels) },
    { name: 'xl/workbook.xml', data: enc.encode(workbook) },
    { name: 'xl/_rels/workbook.xml.rels', data: enc.encode(workbookRels) },
    { name: 'xl/styles.xml', data: enc.encode(styles) },
    ...sheets.map((s, i) => ({ name: `xl/worksheets/sheet${i + 1}.xml`, data: enc.encode(sheetXmlStyled(s, i)) })),
  ])
}

/** Column letters for a 0-based index (exported for formula builders). */
export const xlsxColName = colName
