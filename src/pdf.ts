// The three PDFs of PRD §11.2 as print-ready standalone HTML.
// This HTML is opened in a print window and saved via the browser's
// "Save as PDF" — that is deliberate: the browser's text engine shapes
// Arabic correctly, which hand-rolled PDF generators do not.
import {
  WEEKDAYS_AR, shiftName, daysInMonthOf, weekdayOf, monthLabelOf, fulfilment,
} from './domain.ts'
import type { WorkbookData } from './xlsx.ts'

const esc = (s: string) =>
  s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;').replace(/'/g, '&#39;')

const pctLabel = (pct: number) => `${Number.isInteger(pct) ? pct : pct.toFixed(1)}%`

type PdfData = WorkbookData & { exportDateLabel: string }

function headerHtml(data: PdfData, title: string): string {
  return `<header class="doc-header">
    <h1>${esc(title)}</h1>
    <p class="meta">${esc(data.roomName)} — ${esc(monthLabelOf(data.month))} ${esc(data.month.split('-')[0])} (${esc(data.month)})
    · النسخة v${data.version} · تاريخ التصدير: ${esc(data.exportDateLabel)} · عدد الناس: ${data.people.length}</p>
  </header>`
}

function footerHtml(data: PdfData): string {
  return `<footer class="doc-footer">${esc(data.roomName)} — ${esc(monthLabelOf(data.month))} ${esc(data.month.split('-')[0])}
  · النسخة v${data.version} · تاريخ التصدير: ${esc(data.exportDateLabel)} · عدد الناس: ${data.people.length}</footer>`
}

const CSS = `
  @page { size: A4; margin: 12mm; }
  * { box-sizing: border-box; }
  body { font-family: "Segoe UI", Tahoma, Arial, sans-serif; color: #111; margin: 0; font-size: 14px; line-height: 1.6; }
  h1 { font-size: 20px; margin: 0 0 4px; }
  h2 { font-size: 17px; margin: 0 0 10px; }
  .meta { color: #444; margin: 0 0 14px; font-size: 13px; }
  .doc-footer { margin-top: 18px; padding-top: 8px; border-top: 1px solid #bbb; color: #555; font-size: 12px; }
  table { width: 100%; border-collapse: collapse; }
  th, td { border: 1px solid #bbb; padding: 6px 8px; text-align: right; vertical-align: top; }
  th { background: #eef2f8; }
  .day { page-break-after: always; break-after: page; padding: 6px 2px; }
  .day:last-of-type { page-break-after: auto; break-after: auto; }
  .day.weekend { background: #fdf3e0; }
  .columns { display: flex; gap: 14px; }
  .shift-col { flex: 1; border: 1px solid #bbb; border-radius: 6px; padding: 10px 12px; background: #fff; }
  .shift-col h3 { margin: 0 0 2px; font-size: 16px; }
  .shift-col .hours { color: #444; font-size: 13px; }
  .shift-col .headcount { font-weight: bold; font-size: 15px; margin: 6px 0 8px; }
  .shift-col ul { margin: 0; padding-inline-start: 18px; }
  .summary { display: flex; gap: 14px; margin-bottom: 14px; }
  .summary .box { flex: 1; border: 1px solid #bbb; border-radius: 6px; padding: 10px 12px; background: #f7f9fc; }
  .summary .box .value { font-size: 20px; font-weight: bold; }
  .bar-track { background: #eee; border: 1px solid #ccc; border-radius: 4px; height: 14px; min-width: 120px; }
  .bar { height: 100%; border-radius: 3px; }
  .bar.green { background: #58b368; }
  .bar.yellow { background: #f2c94c; }
  .bar.white { background: #fff; border-inline-end: 2px solid #999; }
  .bar.none { background: transparent; }
  @media print { body { font-size: 13px; } }
`

function shell(data: PdfData, title: string, body: string): string {
  return `<!DOCTYPE html>
<html dir="rtl" lang="ar">
<head>
<meta charset="utf-8">
<title>${esc(title)} — ${esc(data.roomName)} — ${esc(monthLabelOf(data.month))} ${esc(data.month.split('-')[0])} — v${data.version}</title>
<style>${CSS}</style>
</head>
<body>
${headerHtml(data, title)}
${body}
${footerHtml(data)}
</body>
</html>`
}

function dayByDay(data: PdfData): string {
  const dim = daysInMonthOf(data.month)
  const nameOf = new Map(data.people.map((p) => [p.id, p.fullName]))
  const order = new Map(data.people.map((p, i) => [p.id, i]))
  const sections: string[] = []
  for (let day = 1; day <= dim; day++) {
    const wd = weekdayOf(data.month, day)
    const weekend = wd === 5 || wd === 6 // Friday / Saturday
    const cols = data.cfg.shiftTypes.map((shift) => {
      const names = data.assignments
        .filter((a) => a.day === day && a.shift === shift)
        .sort((a, b) => (order.get(a.personId) ?? 999) - (order.get(b.personId) ?? 999))
        .map((a) => nameOf.get(a.personId) ?? a.personId)
      const hours = data.cfg.shiftHours[shift]
      return `<section class="shift-col" data-shift="${shift}">
        <h3>${shiftName(data.cfg, shift)} <span class="hours">(${hours.start}–${hours.end}${hours.end <= hours.start ? ' تاني يوم' : ''})</span></h3>
        <p class="headcount">العدد: ${names.length}</p>
        <ul>${names.map((n) => `<li>${esc(n)}</li>`).join('') || '<li>—</li>'}</ul>
      </section>`
    }).join('')
    sections.push(`<section class="day${weekend ? ' weekend' : ''}" data-day="${day}">
      <h2>${WEEKDAYS_AR[wd]} ${day} ${monthLabelOf(data.month)} ${data.month.split('-')[0]}</h2>
      <div class="columns">${cols}</div>
    </section>`)
  }
  return shell(data, 'الروستر يوم بيوم', sections.join('\n'))
}

function fulfilmentPdf(data: PdfData): string {
  const rows = fulfilment(data.people, data.prefs, data.assignments, data.submittedIds, data.cfg.bands)
  const scored = rows.filter((f) => f.pct != null)
  const totalReq = scored.reduce((s, f) => s + f.requested, 0)
  const totalMatched = scored.reduce((s, f) => s + f.matched, 0)
  const overall = totalReq ? Math.round((totalMatched / totalReq) * 1000) / 10 : null
  const nameOf = new Map(data.people.map((p) => [p.id, p.fullName]))
  const lowest = scored.length ? scored.reduce((a, b) => (b.pct! < a.pct! ? b : a)) : null
  const highest = scored.length ? scored.reduce((a, b) => (b.pct! > a.pct! ? b : a)) : null
  const summary = `<div class="summary">
    <div class="box"><div>النسبة العامة</div><div class="value">${overall == null ? '—' : pctLabel(overall)}</div><div>${totalMatched} من ${totalReq}</div></div>
    <div class="box"><div>الأعلى</div><div class="value">${highest ? pctLabel(highest.pct!) : '—'}</div><div>${highest ? esc(nameOf.get(highest.personId) ?? '') : ''}</div></div>
    <div class="box"><div>الأقل</div><div class="value">${lowest ? pctLabel(lowest.pct!) : '—'}</div><div>${lowest ? esc(nameOf.get(lowest.personId) ?? '') : ''}</div></div>
  </div>`
  const bodyRows = rows.map((f) => {
    const name = esc(nameOf.get(f.personId) ?? f.personId)
    if (f.pct == null)
      return `<tr><td>${name}</td><td>${f.requested}</td><td>${f.matched}</td><td>ما سجّلش</td><td><div class="bar-track"><div class="bar none" style="width:0%"></div></div></td></tr>`
    return `<tr><td>${name}</td><td>${f.requested}</td><td>${f.matched}</td><td>${pctLabel(f.pct)}</td>` +
      `<td><div class="bar-track"><div class="bar ${f.band}" style="width:${f.pct}%"></div></div></td></tr>`
  }).join('')
  const table = `<table><thead><tr><th>الاسم</th><th>المطلوب</th><th>المتحقق</th><th>نسبة التحقيق</th><th>النسبة</th></tr></thead><tbody>${bodyRows}</tbody></table>`
  return shell(data, 'نسب تحقيق الرغبات', summary + table)
}

function beforeAfter(data: PdfData): string {
  const rows = fulfilment(data.people, data.prefs, data.assignments, data.submittedIds, data.cfg.bands)
  const fById = new Map(rows.map((f) => [f.personId, f]))
  const dayList = (cells: Array<{ day: number; label: string }>) =>
    cells.length ? cells.map((c) => `${c.day} ${c.label}`).join('، ') : '—'
  const bodyRows = data.people.map((person) => {
    const submitted = data.submittedIds.has(person.id)
    const prefs = data.prefs
      .filter((p) => p.personId === person.id && (p.shift || p.unavailable))
      .sort((a, b) => a.day - b.day)
    const assigns = data.assignments
      .filter((a) => a.personId === person.id)
      .sort((a, b) => a.day - b.day)
    const prefText = !submitted ? 'ما سجّلش' : dayList(prefs.map((p) => ({
      day: p.day, label: p.unavailable ? 'مش متاح' : shiftName(data.cfg, p.shift!),
    })))
    const finalText = dayList(assigns.map((a) => ({ day: a.day, label: shiftName(data.cfg, a.shift) })))
    let diffText = 'لا فرق'
    if (!submitted) diffText = '—'
    else {
      const prefMap = new Map(prefs.filter((p) => p.shift && !p.unavailable).map((p) => [p.day, p.shift!]))
      const assignMap = new Map(assigns.map((a) => [a.day, a.shift]))
      const diffs = [...new Set([...prefMap.keys(), ...assignMap.keys()])]
        .filter((d) => prefMap.get(d) !== assignMap.get(d))
        .sort((a, b) => a - b)
        .map((d) => `يوم ${d}: طلبت ${prefMap.has(d) ? shiftName(data.cfg, prefMap.get(d)!) : 'مفيش شيفت'} ← ${assignMap.has(d) ? shiftName(data.cfg, assignMap.get(d)!) : 'مفيش شيفت'}`)
      if (diffs.length) diffText = diffs.join('؛ ')
    }
    const f = fById.get(person.id)
    const pct = f?.pct == null ? '—' : pctLabel(f.pct)
    return `<tr><td>${esc(person.fullName)}</td><td>${esc(prefText)}</td><td>${esc(finalText)}</td><td>${esc(diffText)}</td><td>${pct}</td></tr>`
  }).join('')
  const table = `<table><thead><tr><th>الاسم</th><th>الرغبة الأصلية</th><th>الروستر النهائي</th><th>الفرق</th><th>نسبة التحقيق</th></tr></thead><tbody>${bodyRows}</tbody></table>`
  return shell(data, 'قبل وبعد: الرغبة مقابل الروستر', table)
}

export function pdfHtml(
  kind: 'day-by-day' | 'fulfilment' | 'before-after',
  data: WorkbookData & { exportDateLabel: string },
): string {
  if (kind === 'day-by-day') return dayByDay(data)
  if (kind === 'fulfilment') return fulfilmentPdf(data)
  return beforeAfter(data)
}
