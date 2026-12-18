import assert from 'node:assert'
import { readFileSync } from 'node:fs'
import { parseJsonNames, parseNameLines } from '../src/names.ts'

// Regression (2026-12-18): JSON file upload showed 0 names. The file handler
// set the textarea state then dispatched a DOM 'change' event, which never
// triggers React onChange, so onChange(names) was never called. The handler
// now parses the file text directly through parseJsonNames — the exact call
// simulated here with file-shaped input.
const fileText = JSON.stringify([
  { name: 'اسم تجريبي أول' },
  { name: 'اسم تجريبي تاني', phone: '01000000000' },
  { fullName: 'اسم تجريبي تالت' },
  'اسم تجريبي رابع',
])
const fromFile = parseJsonNames(fileText)
assert.equal(fromFile.error, null)
assert.equal(fromFile.names.length, 4)
assert.deepEqual(fromFile.names[0], { name: 'اسم تجريبي أول', phone: undefined })
assert.equal(fromFile.names[1].phone, '01000000000')
assert.equal(fromFile.names[2].name, 'اسم تجريبي تالت')
assert.equal(fromFile.names[3].name, 'اسم تجريبي رابع')

// Whitespace/BOM-free pretty-printed file, blank entries dropped, names trimmed
const pretty = parseJsonNames('[\n  { "name": "  أ  " },\n  { "name": "" },\n  ""\n]')
assert.deepEqual(pretty.names, [{ name: 'أ', phone: undefined }])
assert.equal(pretty.error, null)

// Error states the UI maps to Arabic messages
assert.deepEqual(parseJsonNames(''), { names: [], error: 'empty' })
assert.deepEqual(parseJsonNames('   '), { names: [], error: 'empty' })
assert.equal(parseJsonNames('[{"name":').error, 'invalid')
assert.equal(parseJsonNames('{"name":"أ"}').error, 'no-names')
assert.equal(parseJsonNames('[]').error, 'no-names')
assert.equal(parseJsonNames('[1, null, {}]').error, 'no-names')

// Paste/text-file path unchanged: one name per line, optional mobile
const lines = parseNameLines('أحمد سامي علي\nشيماء السعيد محي 01000000000\n\n  منى خالد  ')
assert.equal(lines.length, 3)
assert.deepEqual(lines[1], { name: 'شيماء السعيد محي', phone: '01000000000' })
assert.equal(lines[2].name, 'منى خالد')

// Guard the wiring itself: file handler must parse directly, never dispatch
// a synthetic change event hoping React picks it up.
const src = readFileSync(new URL('../src/ConfigEditor.tsx', import.meta.url), 'utf8')
assert.ok(!src.includes("dispatchEvent(new Event('change'))"),
  'synthetic change dispatch is back — uploaded names will silently vanish')
assert.ok(src.includes('applyJson(t, true)'), 'file handler must parse uploaded JSON directly')
assert.ok(src.includes('parseJsonNames'), 'shared parser must be used')

console.log('names.test.mjs OK')
