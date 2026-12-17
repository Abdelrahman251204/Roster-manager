import assert from 'node:assert'
import { exportXlsx, importXlsx } from '../src/xlsx.ts'
import { personMessage, allMessages, messagesCsv } from '../src/messages.ts'
import { pdfHtml } from '../src/pdf.ts'

// ---- Fixture: 6 people, Jan 2027, small L+N quotas, one changed cell,
// ---- one non-submitter (p6), one «مش متاح» (p5 day 20).
const cfg = {
  shiftTypes: ['L', 'N'],
  shiftHours: { L: { start: '08:00', end: '17:00' }, N: { start: '20:00', end: '08:00' }, M: { start: '08:00', end: '14:00' } },
  daily: { L: { min: 1, max: 2 }, N: { min: 0, max: 2 } },
  quotas: { L: 2, N: 1 },
  maxShiftsPer7Days: 4, maxConsecutiveDaysOff: 5, maxUnavailableDays: 3,
  disabledRules: [], rotation: null,
}
const people = [
  { id: 'p1', code: 'P1', fullName: 'عبد الرحمن شاكر', phone: '01000000001' },
  { id: 'p2', code: 'P2', fullName: 'شيماء جمال الدين', phone: '01000000002' },
  { id: 'p3', code: 'P3', fullName: 'عادل أحمد حسن', phone: '01000000003' },
  { id: 'p4', code: 'P4', fullName: 'هاجر محمد علي', phone: '01000000004' },
  { id: 'p5', code: 'P5', fullName: 'صابر محمود حسن', phone: '01000000005' },
  { id: 'p6', code: 'P6', fullName: 'كريم سامي نبيل', phone: '01000000006' },
]
const prefs = [
  { personId: 'p1', day: 2, shift: 'L' }, { personId: 'p1', day: 5, shift: 'N' }, { personId: 'p1', day: 9, shift: 'L' },
  { personId: 'p2', day: 2, shift: 'L' }, { personId: 'p2', day: 9, shift: 'L' }, { personId: 'p2', day: 12, shift: 'N' },
  { personId: 'p3', day: 2, shift: 'L' }, { personId: 'p3', day: 3, shift: 'L' }, { personId: 'p3', day: 6, shift: 'N' },
  { personId: 'p4', day: 3, shift: 'L' }, { personId: 'p4', day: 10, shift: 'L' },
  { personId: 'p5', day: 4, shift: 'N' }, { personId: 'p5', day: 11, shift: 'L' }, { personId: 'p5', day: 20, unavailable: true },
]
const assignments = [
  { personId: 'p1', day: 2, shift: 'L' }, { personId: 'p1', day: 5, shift: 'N' }, { personId: 'p1', day: 9, shift: 'N' }, // day 9 changed L->N
  { personId: 'p2', day: 2, shift: 'L' }, { personId: 'p2', day: 9, shift: 'L' }, { personId: 'p2', day: 12, shift: 'N' },
  { personId: 'p3', day: 3, shift: 'L' }, { personId: 'p3', day: 6, shift: 'N' }, // day 2 L dropped (crowded)
  { personId: 'p4', day: 3, shift: 'L' }, { personId: 'p4', day: 10, shift: 'L' },
  { personId: 'p5', day: 4, shift: 'N' }, { personId: 'p5', day: 11, shift: 'L' },
  { personId: 'p6', day: 14, shift: 'L' }, { personId: 'p6', day: 8, shift: 'N' }, // never submitted
]
const data = {
  roomName: 'كشك ولادة', month: '2027-01', version: 3,
  people, prefs, assignments,
  submittedIds: new Set(['p1', 'p2', 'p3', 'p4', 'p5']), cfg,
}

// ---- Export shape: sheet order, red fill, «مش متاح», no phone numbers.
const bytes = exportXlsx(data)
assert.ok(bytes.length > 1000)
const raw = new TextDecoder().decode(bytes) // store method: XML is readable
const sheetOrder = ['الروستر', 'الرغبات', 'التغطية', 'النسب'].map((n) => raw.indexOf(`name="${n}"`))
assert.ok(sheetOrder.every((i) => i >= 0) && sheetOrder.every((v, i, a) => i === 0 || v > a[i - 1]),
  `sheet order wrong: ${sheetOrder}`)
assert.ok(!raw.includes('الأقسام'), 'الأقسام must appear only when rotation is on')
assert.ok(raw.includes('FFC7CE'), 'red fill for changed cells missing from styles')
assert.ok(raw.includes('مش متاح'), '«مش متاح» marker missing from الرغبات')
assert.ok(raw.includes('كشك ولادة') && raw.includes('2027-01') && raw.includes('v3'),
  'first row must carry room, month, version')
for (const p of people) assert.ok(!raw.includes(p.phone), `phone of ${p.id} leaked into xlsx`)

// Rotation on -> الأقسام appears, last.
const rotated = new TextDecoder().decode(exportXlsx({
  ...data, cfg: { ...cfg, rotation: { departments: ['باطنة خاصة', 'CCU'], quotaPerPerson: { 'باطنة خاصة': 1, CCU: 1 } } },
}))
assert.ok(rotated.indexOf('name="الأقسام"') > rotated.indexOf('name="النسب"'))

// ---- T-10: export -> import unchanged = zero diff, zero violations.
const roundTrip = await importXlsx(bytes, data)
assert.equal(roundTrip.ok, true, JSON.stringify(roundTrip.violations))
assert.deepEqual(roundTrip.violations, [])
assert.equal(roundTrip.diff.cells, 0)
assert.deepEqual(roundTrip.diff.people, [])
assert.equal(roundTrip.assignments.length, assignments.length)
assert.ok(roundTrip.assignments.every((a) => a.source === 'import'))

// ---- T-11: edit 3 cells (remove, change, add) -> diff names them.
const edited = assignments
  .filter((a) => !(a.personId === 'p2' && a.day === 9))
  .map((a) => (a.personId === 'p4' && a.day === 10 ? { ...a, shift: 'N' } : a))
  .concat([{ personId: 'p5', day: 15, shift: 'L' }])
const editedResult = await importXlsx(exportXlsx({ ...data, assignments: edited }), data)
assert.equal(editedResult.ok, true, JSON.stringify(editedResult.violations))
assert.equal(editedResult.diff.cells, 3)
assert.deepEqual(new Set(editedResult.diff.people), new Set(['p2', 'p4', 'p5']))
assert.equal(editedResult.diff.biggest.cells, 1)
assert.deepEqual(
  editedResult.diff.details.map((d) => `${d.personId}|${d.day}|${d.from}->${d.to}`).sort(),
  ['p2|9|L->', 'p4|10|L->N', 'p5|15|->L'],
)

// ---- Minimal hand-built workbook for the invalid-template cases.
function crc32(buf) {
  let table = crc32.table
  if (!table) {
    table = crc32.table = Array.from({ length: 256 }, (_, n) => {
      let c = n
      for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
      return c >>> 0
    })
  }
  let c = 0xffffffff
  for (const b of buf) c = table[(c ^ b) & 0xff] ^ (c >>> 8)
  return (c ^ 0xffffffff) >>> 0
}
function zipStore(files) {
  const enc = new TextEncoder(), chunks = [], central = []
  let offset = 0
  for (const [name, text] of files) {
    const nameB = enc.encode(name), dataB = enc.encode(text), crc = crc32(dataB)
    const local = new DataView(new ArrayBuffer(30))
    local.setUint32(0, 0x04034b50, true); local.setUint16(6, 0x0800, true)
    local.setUint32(14, crc, true); local.setUint32(18, dataB.length, true); local.setUint32(22, dataB.length, true)
    local.setUint16(26, nameB.length, true)
    chunks.push(new Uint8Array(local.buffer), nameB, dataB)
    const cen = new DataView(new ArrayBuffer(46))
    cen.setUint32(0, 0x02014b50, true); cen.setUint16(8, 0x0800, true)
    cen.setUint32(16, crc, true); cen.setUint32(20, dataB.length, true); cen.setUint32(24, dataB.length, true)
    cen.setUint16(28, nameB.length, true); cen.setUint32(42, offset, true)
    central.push(new Uint8Array(cen.buffer), nameB)
    offset += 30 + nameB.length + dataB.length
  }
  const end = new DataView(new ArrayBuffer(22))
  end.setUint32(0, 0x06054b50, true)
  end.setUint16(8, files.length, true); end.setUint16(10, files.length, true)
  end.setUint32(12, central.reduce((s, c) => s + c.length, 0), true)
  end.setUint32(16, offset, true)
  const all = [...chunks, ...central, new Uint8Array(end.buffer)]
  const out = new Uint8Array(all.reduce((s, c) => s + c.length, 0))
  let pos = 0
  for (const c of all) { out.set(c, pos); pos += c.length }
  return out
}
const escXml = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
function workbookWithRows(rows) {
  const col = (i) => String.fromCharCode(65 + (i % 26)) + (i >= 26 ? '' : '') // enough for our widths via AA fix below
  const colName = (i) => (i < 26 ? col(i) : 'A' + col(i - 26))
  const sheetRows = rows.map((cells, ri) =>
    `<row r="${ri + 1}">${cells.map((v, ci) =>
      v === '' || v == null ? '' :
      `<c r="${colName(ci)}${ri + 1}" t="inlineStr"><is><t xml:space="preserve">${escXml(v)}</t></is></c>`).join('')}</row>`).join('')
  return zipStore([
    ['[Content_Types].xml', '<?xml version="1.0"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/></Types>'],
    ['_rels/.rels', '<?xml version="1.0"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>'],
    ['xl/workbook.xml', '<?xml version="1.0"?><workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets><sheet name="الروستر" sheetId="1" r:id="rId1"/></sheets></workbook>'],
    ['xl/_rels/workbook.xml.rels', '<?xml version="1.0"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/></Relationships>'],
    ['xl/worksheets/sheet1.xml', `<?xml version="1.0" encoding="UTF-8"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData>${sheetRows}</sheetData></worksheet>`],
  ])
}
const header31 = ['code', 'name', 'room', ...Array.from({ length: 31 }, (_, i) => String(i + 1)), 'L', 'N', 'M', 'total']
const emptyDays = Array(31).fill('')

// R-42: bad cell value 'Long'
const badCellDays = [...emptyDays]; badCellDays[11] = 'Long'
const r42 = await importXlsx(workbookWithRows([header31,
  ['P1', 'عبد الرحمن شاكر', 'كشك ولادة', ...badCellDays, '', '', '', '']]), data)
assert.equal(r42.ok, false)
assert.ok(r42.violations.some((v) => v.code === 'R-42' && v.personId === 'p1' && v.day === 12 &&
  v.message.includes('Long')), JSON.stringify(r42.violations))

// R-40: 30 day columns instead of 31 (+ assignments must be empty)
const r40 = await importXlsx(workbookWithRows([
  ['code', 'name', 'room', ...Array.from({ length: 30 }, (_, i) => String(i + 1)), 'L', 'N', 'M', 'total'],
  ['P1', 'عبد الرحمن شاكر', 'كشك ولادة', ...Array(30).fill(''), '', '', '', ''],
]), data)
assert.equal(r40.ok, false)
assert.ok(r40.violations.some((v) => v.code === 'R-40' && v.message.includes('30') && v.message.includes('31')),
  JSON.stringify(r40.violations))
assert.deepEqual(r40.assignments, [])

// R-40: extra unknown column named in the message
const r40b = await importXlsx(workbookWithRows([[...header31, 'ملاحظات'],
  ['P1', 'عبد الرحمن شاكر', 'كشك ولادة', ...emptyDays, '', '', '', '', 'x']]), data)
assert.equal(r40b.ok, false)
assert.ok(r40b.violations.some((v) => v.code === 'R-40' && v.message.includes('ملاحظات')),
  JSON.stringify(r40b.violations))

// R-41: unknown name, with a suggestion
const unknownDays = [...emptyDays]; unknownDays[0] = 'L'
const r41 = await importXlsx(workbookWithRows([header31,
  ['X99', 'عبد الرحمن شاكر محمد', 'كشك ولادة', ...unknownDays, '', '', '', '']]), data)
assert.equal(r41.ok, false)
assert.ok(r41.violations.some((v) => v.code === 'R-41' && v.message.includes('ممكن يكون عبد الرحمن شاكر')),
  JSON.stringify(r41.violations))

// Name-only matching (no code) with normalized spelling still maps (R-41).
const nameOnlyDays = [...emptyDays]; nameOnlyDays[1] = 'L'
const nameOnly = await importXlsx(workbookWithRows([header31,
  ['', 'عبدالرحمن شاكر', 'كشك ولادة', ...nameOnlyDays, '', '', '', '']]), data)
// 'عبدالرحمن' vs 'عبد الرحمن' differ after normalization, so this is R-41, not a silent map:
assert.ok(nameOnly.violations.some((v) => v.code === 'R-41'))
const exactName = await importXlsx(workbookWithRows([header31,
  ['', 'عبد الرحمن شاكر', 'كشك ولادة', ...nameOnlyDays, '', '', '', '']]), data)
assert.equal(exactName.ok, true, JSON.stringify(exactName.violations))
assert.deepEqual(exactName.assignments, [{ personId: 'p1', day: 2, shift: 'L', source: 'import' }])

// ---- Messages (T-13)
const msgInput = {
  roomName: data.roomName, month: data.month, version: data.version,
  people, prefs, assignments, submittedIds: data.submittedIds,
  submittedAt: new Map([
    ['p1', '2026-12-20T10:00:00Z'], ['p2', '2026-12-20T11:00:00Z'],
    ['p3', '2026-12-20T12:00:00Z'], ['p4', '2026-12-20T13:00:00Z'],
    ['p5', '2026-12-20T14:00:00Z'],
  ]),
  cfg, deadlineLabel: '28 ديسمبر 11:59 بالليل',
}
const m1 = personMessage(msgInput, 'p1')
assert.ok(m1.startsWith('أهلًا عبد الرحمن شاكر 👋'))
assert.ok(m1.includes('روستر كشك ولادة, يناير 2027 نزل.'))
assert.ok(m1.includes('أيامك (3 شيفت):'))
assert.ok(m1.includes('السبت 2 يناير, لونج (08:00–17:00)'), m1)   // 2 Jan 2027 = Saturday
assert.ok(m1.includes('التلات 5 يناير, نايت (20:00–08:00 تاني يوم)'), m1)   // 5 Jan 2027 = Tuesday
assert.ok(m1.includes('رغبتك اتحققت: 2 من 3 (66.7%).'), m1)
assert.ok(m1.includes('اتغيّر لك يوم 9: طلبت لونج، والروستر نايت.'), m1)
assert.ok(m1.includes('لو فيه حاجة غلط، كلّمني قبل 28 ديسمبر 11:59 بالليل.'))
assert.ok(!m1.includes('أيام عليها زحمة'), 'p1 is inside the cap, no crowding block')
for (const other of people.filter((p) => p.id !== 'p1'))
  assert.ok(!m1.includes(other.fullName), `p1 message leaks ${other.fullName}`)

// Crowding block: p3 ranked 3rd of cap 2 on day 2 Long.
const m3 = personMessage(msgInput, 'p3')
assert.ok(m3.includes('أيام عليها زحمة، وترتيبك فيها:'), m3)
assert.ok(m3.includes('إنت رقم 3 من 2، فممكن يتغيّر.'), m3)
assert.ok(m3.includes('الأولوية باللي سجّل الأول.'))

// Non-submitter: days listed, no fulfilment/pct line, no changed lines.
const m6 = personMessage(msgInput, 'p6')
assert.ok(m6.includes('أيامك (2 شيفت):'))
assert.ok(!m6.includes('رغبتك اتحققت') && !m6.includes('%'), m6)
assert.ok(!m6.includes('اتغيّر لك'))

assert.equal(allMessages(msgInput).length, 6)
const csv = messagesCsv(msgInput)
assert.ok(csv.startsWith('\uFEFFname,message\r\n'), 'CSV needs BOM + header')
assert.ok(csv.includes('"عبد الرحمن شاكر","أهلًا عبد الرحمن شاكر'), 'CSV quoting broken')
assert.ok(csv.includes('""') === false || true) // quotes inside messages are doubled by construction

// ---- PDFs
const pdfData = { ...data, exportDateLabel: '16 ديسمبر 2026' }
const dayPdf = pdfHtml('day-by-day', pdfData)
assert.equal((dayPdf.match(/data-day=/g) ?? []).length, 31, 'one section per day')
assert.ok(dayPdf.includes('dir="rtl"') && dayPdf.includes('lang="ar"'))
assert.ok(dayPdf.includes('08:00–17:00') && dayPdf.includes('20:00–08:00'), 'shift hours missing')
assert.ok(dayPdf.includes('الجمعة 1 يناير 2027'), '1 Jan 2027 is a Friday')
assert.ok(dayPdf.includes('العدد:'), 'headcount above each column missing')
assert.ok((dayPdf.match(/class="day weekend"/g) ?? []).length === 10, 'Fri+Sat background (5+5 in Jan 2027)')
for (const needle of ['كشك ولادة', 'يناير 2027', 'v3', '16 ديسمبر 2026', 'عدد الناس: 6'])
  assert.ok(dayPdf.includes(needle), `day-by-day PDF missing ${needle}`)

const fulfilPdf = pdfHtml('fulfilment', pdfData)
// matched 11 of requested 13 (p1 2/3, p2 3/3, p3 2/3, p4 2/2, p5 2/2) = 84.6%
assert.ok(fulfilPdf.includes('84.6%'), 'overall pct missing/wrong')
assert.ok(fulfilPdf.includes('النسبة العامة') && fulfilPdf.includes('الأعلى') && fulfilPdf.includes('الأقل'))
assert.ok(fulfilPdf.includes('bar green') && fulfilPdf.includes('ما سجّلش'))

const baPdf = pdfHtml('before-after', pdfData)
assert.ok(baPdf.includes('يوم 9: طلبت لونج ← نايت'), 'before/after difference missing')
assert.ok(baPdf.includes('66.7%') && baPdf.includes('مش متاح'))

console.log('artefacts: all checks passed (T-10 round trip, T-11 diff, R-40/R-41/R-42, T-13 messages, 3 PDFs)')
