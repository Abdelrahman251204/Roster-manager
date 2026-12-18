/** People-list parsing shared by paste, JSON textarea and file upload.
 *  One parser for every entry path: the file handler must call this
 *  directly — dispatching a DOM 'change' event never reaches React. */

export interface NameEntry { name: string; phone?: string }

export type JsonNamesError = 'empty' | 'invalid' | 'no-names' | null

/** Parse a JSON people list: array of name strings or {name|fullName, phone}. */
export function parseJsonNames(text: string): { names: NameEntry[]; error: JsonNamesError } {
  if (!text.trim()) return { names: [], error: 'empty' }
  let parsed: unknown
  try { parsed = JSON.parse(text) } catch { return { names: [], error: 'invalid' } }
  if (!Array.isArray(parsed)) return { names: [], error: 'no-names' }
  const names = parsed
    .map((x: any): NameEntry => typeof x === 'string'
      ? { name: x.trim() }
      : {
          name: String(x?.name ?? x?.fullName ?? '').trim(),
          phone: x?.phone != null && String(x.phone).trim() ? String(x.phone).trim() : undefined,
        })
    .filter((x) => x.name)
  return { names, error: names.length ? null : 'no-names' }
}

/** Parse one-name-per-line text, optional Egyptian mobile after the name. */
export function parseNameLines(s: string): NameEntry[] {
  return s.split(/\r?\n/).map((line) => {
    const t = line.trim(); if (!t) return null
    const m = t.match(/^(.*?)\s*[,|\t-]\s*(01\d{9})\s*$/) ?? t.match(/^(.*?)\s+(01\d{9})\s*$/)
    return m ? { name: m[1].trim(), phone: m[2] } : { name: t }
  }).filter(Boolean) as NameEntry[]
}
