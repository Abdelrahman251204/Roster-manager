// Roster Manager worker: JSON API + embedded app HTML.
// The HTML placeholder below is replaced at deploy with the gzipped single-file build.
const json = (o, s = 200) =>
  new Response(JSON.stringify(o), { status: s, headers: { 'content-type': 'application/json' } })

let htmlCache = null
async function appHtml() {
  if (htmlCache) return htmlCache
  const bytes = Uint8Array.from(atob('__HTML_GZ_B64__'), (c) => c.charCodeAt(0))
  const stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip'))
  htmlCache = await new Response(stream).text()
  return htmlCache
}

export default {
  async fetch(req, env) {
    const url = new URL(req.url)

    if (url.pathname === '/api/health') {
      return json({
        ok: true,
        app: 'roster-manager',
        supabase: env.SUPABASE_URL ? 'configured' : 'not-provisioned',
        time: new Date().toISOString(),
      })
    }
    if (url.pathname.startsWith('/api/')) return json({ error: 'not_found' }, 404)

    return new Response(await appHtml(), {
      headers: { 'content-type': 'text/html; charset=utf-8' },
    })
  },
}
