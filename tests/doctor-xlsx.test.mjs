// Doctor XLSX (round 4): build a 46-student September roster, unzip/parse it
// back, and assert the PDF-derived design contract: RTL sheets, Arabic title
// block, blue group band, numbered students, colour-coded M/L/N cells,
// formula totals/coverage, freeze panes, filter, print setup, and the
// two-column «كشف الأسماء» sheet echoing 2_2026.pdf. Cross-checked with
// openpyxl when python3 has it (real Excel-reader validation).
import assert from 'node:assert'
import { execFileSync } from 'node:child_process'
import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { buildDoctorXlsx, doctorInputFromState, doctorXlsxFilename } from '../src/doctor-xlsx.ts'
import { exportXlsx, importXlsx } from '../src/xlsx.ts'
import { defaultConfig } from '../src/domain.ts'

const cfg = defaultConfig()
const people = Array.from({ length: 46 }, (_, i) => ({
  id: `p${i + 1}`, code: `P-${String(i + 1).padStart(3, '0')}`,
  fullName: `طالب رقم ${i + 1} بالثلاثي`,
}))
// Deterministic assignments: every student M x4, L x10, N x4 on rotating days.
const assignments = []
for (const [i, p] of people.entries()) {
  const days = Array.from({ length: 30 }, (_, d) => ((d * 7 + i * 3) % 30) + 1)
  const used = [...new Set(days)]
  const plan = [...Array(4).fill('M'), ...Array(10).fill('L'), ...Array(4).fill('N')]
  plan.forEach((shift, k) => assignments.push({
    personId: p.id, day: used[k], shift, source: k === 0 ? 'manual' : 'build',
  }))
}
const input = doctorInputFromState({
  roomName: 'G4A', month: '2026-09', version: 2, people, assignments, cfg,
  generatedLabel: '17 ديسمبر 2026',
})
assert.equal(input.daysInMonth, 30)
assert.equal(doctorXlsxFilename(input), 'roster-doctor-G4A-2026-09.xlsx')

const t0 = performance.now()
const bytes = buildDoctorXlsx(input)
const buildMs = performance.now() - t0
assert.ok(bytes.length > 5000, `doctor xlsx too small: ${bytes.length}`)
assert.equal(bytes[0], 0x50) // PK zip

// --- Minimal store-method unzip (our writer never deflates) ----------------
function unzipStore(buf) {
  const view = new DataView(buf.buffer, buf.byteOffset, buf.byteLength)
  const files = new Map()
  let pos = 0
  while (view.getUint32(pos, true) === 0x04034b50) {
    const size = view.getUint32(pos + 18, true)
    const nameLen = view.getUint16(pos + 26, true)
    const extraLen = view.getUint16(pos + 28, true)
    const name = new TextDecoder().decode(buf.subarray(pos + 30, pos + 30 + nameLen))
    const start = pos + 30 + nameLen + extraLen
    files.set(name, new TextDecoder().decode(buf.subarray(start, start + size)))
    pos = start + size
  }
  return files
}
const files = unzipStore(bytes)
const workbook = files.get('xl/workbook.xml')
const sheet1 = files.get('xl/worksheets/sheet1.xml')
const sheet2 = files.get('xl/worksheets/sheet2.xml')
const styles = files.get('xl/styles.xml')
assert.ok(workbook && sheet1 && sheet2 && styles, 'missing workbook parts')

// Sheet order + names
assert.ok(workbook.indexOf('الروستر النهائي') < workbook.indexOf('كشف الأسماء'))
// RTL on both sheets, gridlines off (print document, not a data dump)
assert.equal((sheet1.match(/rightToLeft="1"/g) ?? []).length, 1)
assert.equal((sheet2.match(/rightToLeft="1"/g) ?? []).length, 1)
assert.ok(sheet1.includes('showGridLines="0"'))
// PDF title block + group band
for (const needle of ['مجموعات امتياز كلية التمريض-', 'جامعة كفر الشيخ دور سبتمبر 2026 بمستشفى كفر الشيخ الجامعي',
  'مجموعة (G4A)', 'دليل الشيفتات:', 'M = مورنينج 08:00–14:00', 'L = لونج 08:00–17:00',
  'N = نايت 20:00–08:00 تاني يوم', 'توقيع المشرف'])
  assert.ok(sheet1.includes(needle), `roster sheet missing: ${needle}`)
assert.ok(styles.includes('FF5B84AE'), 'steel-blue group band fill missing')
// Shift tints: Morning amber, Long blue, Night purple
for (const fill of ['FFFFE699', 'FFDDEBF7', 'FFE4DFEC'])
  assert.ok(styles.includes(fill), `shift tint ${fill} missing`)
// Numbered students + names + codes, September has 30 day columns
assert.ok(sheet1.includes('طالب رقم 1 بالثلاثي') && sheet1.includes('طالب رقم 46 بالثلاثي'))
assert.ok(sheet1.includes('P-001') && sheet1.includes('P-046'))
assert.ok(sheet1.includes('30\nالأربع') || sheet1.includes('>30'), 'day 30 header missing') // 30 Sep 2026 = Wed
assert.ok(!sheet1.includes('31\n'), 'September must not grow a day 31')
// Freeze below header + after name columns, filter over students, merges
assert.ok(sheet1.includes('xSplit="3"') && sheet1.includes('ySplit="5"'), 'freeze panes wrong')
assert.ok(sheet1.includes('<autoFilter ref="A5:'), 'autoFilter missing')
assert.ok(sheet1.includes('<mergeCell ref="A1:'), 'title merge missing')
// Formulas: per-student COUNTIF totals + coverage COUNTIF + cached values
assert.ok(sheet1.includes('COUNTIF(D6:AG6,&quot;M&quot;)') || sheet1.includes('COUNTIF(D6:AG6,"M")'),
  'student COUNTIF total missing')
assert.ok(sheet1.includes('تغطية مورنينج (M)') && sheet1.includes('تغطية لونج (L)') &&
  sheet1.includes('تغطية نايت (N)') && sheet1.includes('إجمالي اليوم'))
assert.ok(sheet1.includes('<v>18</v>'), 'cached total 18 (4+10+4) missing')
// Print setup: roster landscape A3 fit-to-width, names portrait A4 fit-to-page
assert.ok(sheet1.includes('orientation="landscape"') && sheet1.includes('paperSize="8"') &&
  sheet1.includes('fitToWidth="1"') && sheet1.includes('fitToPage="1"'), 'roster print setup wrong')
assert.ok(sheet2.includes('orientation="portrait"') && sheet2.includes('paperSize="9"') &&
  sheet2.includes('fitToHeight="1"'), 'names print setup wrong')
assert.ok(workbook.includes('_xlnm.Print_Titles'), 'print title rows missing')

// Names sheet = PDF two-column layout: 1..23 right column, 24..46 left.
for (const needle of ['مجموعات امتياز كلية التمريض-', 'مجموعة (G4A)', 'الاسم', 'عدد الطلاب: 46'])
  assert.ok(sheet2.includes(needle), `names sheet missing: ${needle}`)
const rowOf = (xml, name) => xml.split('<row').find((r) => r.includes(name)) ?? ''
assert.ok(rowOf(sheet2, 'طالب رقم 1 بالثلاثي').includes('طالب رقم 24 بالثلاثي'),
  'names sheet must pair 1 with 24 (two-column PDF layout)')
assert.ok(rowOf(sheet2, 'طالب رقم 23 بالثلاثي').includes('طالب رقم 46 بالثلاثي'))

// Excluded / rejected people never reach the doctor sheet; pending flagged.
const filtered = new TextDecoder().decode(buildDoctorXlsx({
  ...input,
  people: [
    { code: 'P-001', name: 'طالب ظاهر', assignments: { 1: 'L' } },
    { code: 'P-002', name: 'طالب مستبعد', excluded: true, assignments: { 1: 'L' } },
    { code: 'P-003', name: 'طالب منتظر', reviewStatus: 'pending', assignments: { 2: { shift: 'N', pinned: true } } },
  ],
}))
assert.ok(filtered.includes('طالب ظاهر') && !filtered.includes('طالب مستبعد'))
assert.ok(filtered.includes('مش في القائمة'), 'pending unlisted must be flagged, not hidden')

// Round-trip workbook untouched by the additive styled writer.
const rtData = {
  roomName: 'G4A', month: '2026-09', version: 1, people, prefs: [],
  assignments, submittedIds: new Set(), cfg,
}
const rt = await importXlsx(exportXlsx(rtData), rtData)
assert.equal(rt.ok, true, JSON.stringify(rt.violations))
assert.equal(rt.diff.cells, 0)

// --- openpyxl cross-check (independent reader) -----------------------------
let openpyxl = 'skipped (not installed)'
try {
  const dir = mkdtempSync(join(tmpdir(), 'doctor-xlsx-'))
  const path = join(dir, 'doctor.xlsx')
  writeFileSync(path, bytes)
  const out = execFileSync('python3', ['-c', `
import openpyxl, json, sys
wb = openpyxl.load_workbook(sys.argv[1])
ws = wb['الروستر النهائي']
names = wb['كشف الأسماء']
print(json.dumps({
  'sheets': wb.sheetnames,
  'rtl': ws.sheet_view.rightToLeft,
  'title': ws['A1'].value,
  'group': ws['A3'].value,
  'freeze': ws.freeze_panes,
  'filter': ws.auto_filter.ref,
  'orientation': ws.page_setup.orientation,
  'paper': ws.page_setup.paperSize,
  'fitW': ws.page_setup.fitToWidth,
  'firstStudent': ws['B6'].value,
  'totalFormula': ws.cell(row=6, column=37).value,
  'namesPair': [names['B5'].value, names['D5'].value],
  'namesRtl': names.sheet_view.rightToLeft,
}, ensure_ascii=False))
`, path], { encoding: 'utf8' })
  const r = JSON.parse(out)
  assert.deepEqual(r.sheets, ['الروستر النهائي', 'كشف الأسماء'])
  assert.equal(r.rtl, true)
  assert.equal(r.title, 'مجموعات امتياز كلية التمريض-')
  assert.equal(r.group, 'مجموعة (G4A)')
  assert.equal(r.freeze, 'D6')
  assert.ok(r.filter.startsWith('A5:'))
  assert.equal(r.orientation, 'landscape')
  assert.equal(r.paper, 8)
  assert.equal(r.fitW, 1)
  assert.equal(r.firstStudent, 'طالب رقم 1 بالثلاثي')
  assert.ok(String(r.totalFormula).startsWith('=SUM('), `total formula: ${r.totalFormula}`)
  assert.deepEqual(r.namesPair, ['طالب رقم 1 بالثلاثي', 'طالب رقم 24 بالثلاثي'])
  assert.equal(r.namesRtl, true)
  openpyxl = 'passed'
} catch (e) {
  if (!/ModuleNotFoundError|No module named/.test(String(e.stderr ?? e.message))) throw e
}

console.log(`doctor-xlsx: all checks passed (46 students, ${(bytes.length / 1024).toFixed(0)} KB, ` +
  `built in ${buildMs.toFixed(1)}ms, openpyxl ${openpyxl})`)
