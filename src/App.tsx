import { useEffect, useState } from 'react'

export default function App() {
  const [health, setHealth] = useState<'checking' | 'ok' | 'local'>('checking')

  useEffect(() => {
    fetch('/api/health')
      .then((r) => (r.ok ? setHealth('ok') : setHealth('local')))
      .catch(() => setHealth('local'))
  }, [])

  return (
    <main className="shell">
      <section className="card">
        <p className="eyebrow">New environment</p>
        <h1>Roster Manager</h1>
        <p className="sub">Environment is ready. Product scope is next.</p>
        <ul className="status">
          <li>Frontend: React + Vite + TypeScript</li>
          <li>Backend: Cloudflare Worker (<code>roster-manager</code>)</li>
          <li>Database: Cloudflare D1 (to provision)</li>
          <li>
            API health:{' '}
            {health === 'checking' ? 'checking…' : health === 'ok' ? 'ok' : 'local dev (no worker yet)'}
          </li>
        </ul>
      </section>
    </main>
  )
}
