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

/** Tiny toast bus: any component can toast('...', 'ok'|'err'); <Toasts/> renders. */
export function toast(message: string, kind: 'ok' | 'err' | 'warn' = 'ok') {
  window.dispatchEvent(new CustomEvent('roster-toast', { detail: { message, kind, id: Date.now() + Math.random() } }))
}
