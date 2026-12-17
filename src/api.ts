export const token = () => localStorage.getItem('roster_token') ?? ''
export async function api(path: string, opts: { method?: string; body?: unknown } = {}) {
  const res = await fetch(path, {
    method: opts.method ?? (opts.body ? 'POST' : 'GET'),
    headers: { 'content-type': 'application/json', authorization: 'Bearer ' + token() },
    body: opts.body ? JSON.stringify(opts.body) : undefined,
  })
  const data = await res.json().catch(() => ({}))
  if (!res.ok) throw Object.assign(new Error(data.message ?? 'حصلت مشكلة'), { data, status: res.status })
  return data
}
export const copyText = async (t: string) => { await navigator.clipboard.writeText(t); toast('اتنسخ ✓') }
export function download(name: string, content: string | Blob, type = 'text/plain;charset=utf-8') {
  const blob = content instanceof Blob ? content : new Blob([content], { type })
  const a = document.createElement('a')
  a.href = URL.createObjectURL(blob); a.download = name; a.click()
  setTimeout(() => URL.revokeObjectURL(a.href), 4000)
}

/** Authenticated file download (CSV/XLSX endpoints): honours the server's
 *  Content-Disposition filename when present, else the fallback name. */
export async function downloadAuthed(path: string, fallbackName: string) {
  const res = await fetch(path, { headers: { authorization: 'Bearer ' + token() } })
  if (!res.ok) {
    const data = await res.json().catch(() => ({}))
    throw Object.assign(new Error(data.message ?? 'التنزيل فشل، جرّب تاني'), { data, status: res.status })
  }
  const disp = res.headers.get('content-disposition') ?? ''
  const m = disp.match(/filename\*?=(?:UTF-8''|")?([^";]+)/i)
  const name = m ? decodeURIComponent(m[1].replace(/"$/, '')) : fallbackName
  download(name, await res.blob())
  return name
}

/** Tiny toast bus: any component can toast('...', 'ok'|'err'); <Toasts/> renders. */
export function toast(message: string, kind: 'ok' | 'err' | 'warn' = 'ok') {
  window.dispatchEvent(new CustomEvent('roster-toast', { detail: { message, kind, id: Date.now() + Math.random() } }))
}

// ---- Round 4 contract types (shared by RoomView / PublicIntake) ----
export interface CustomRules {
  quotas: Record<string, number>
  exemptions: string[]
  reason?: string
}
/** Normalise a person/custom payload of unknown exact shape; null = no custom rules. */
export function normalizeCustom(raw: any): CustomRules | null {
  if (!raw || typeof raw !== 'object') return null
  const quotas: Record<string, number> = {}
  for (const [k, v] of Object.entries(raw.quotas ?? {}))
    if (v != null && Number.isFinite(Number(v))) quotas[k] = Math.max(0, Math.round(Number(v)))
  const exemptions: string[] = Array.isArray(raw.exemptions)
    ? raw.exemptions.map(String) : []
  const reason = typeof raw.reason === 'string' ? raw.reason : ''
  if (!Object.keys(quotas).length && !exemptions.length && !reason) return null
  return { quotas, exemptions, reason }
}
/** Arabic labels for rule ids an admin can exempt a student from. */
export const RULE_LABELS: Record<string, string> = {
  'R-01': 'ممنوع شيفتين راحة-بعده ورا بعض (نايتين ورا بعض)',
  'R-02': 'راحة إجبارية تاني يوم بعد النايت',
  'R-03': 'حد حصص الشيفتات (لونج/مورنينج)',
  'R-04': 'حد حصة النايت',
  'R-05': 'أقصى شيفتات في أي 7 أيام',
  'R-06': 'تنبيه الأيام الفاضية الكتير ورا بعض',
  'R-17': 'حد أيام «مش متاح»',
  'R-20': 'الحد الأدنى للتغطية اليومية',
  'R-21': 'الحد الأقصى للتغطية اليومية',
  'R-22': 'الحصة بالظبط لكل شيفت في البناء',
  'R-23': 'حماية رغبة المحمي من التغيير',
  'R-24': 'تطابق «زي مين» (mirror)',
  'R-26': 'قفل يوم 1 زي ما اتسلّم',
  'R-28': 'ممنوع تعيين في يوم «مش متاح»',
  'R-31': 'إعادة فحص قواعد الراحة والـ7 أيام على الروستر',
}
export const EXEMPTABLE_RULES = Object.keys(RULE_LABELS)
