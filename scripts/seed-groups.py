#!/usr/bin/env python3
"""Load group pre-seeds into D1 (server-side only).

Reads seeds/groups.local.json (GITIGNORED — people's names must never enter
the public GitHub repo or the frontend bundle) shaped:
  {"groups": [{"id": "G4A", "name": "G4A", "names": ["...", ...]}, ...]}
and upserts into D1 table group_seeds via the Muse Cloudflare connector CLI,
one group per execute call (names travel only to Cloudflare D1).
"""
import json
import pathlib
import subprocess
import sys

ROOT = pathlib.Path(__file__).resolve().parent.parent
D1_ID = "9b3fce65-e40c-4e37-8d12-957fb75808c3"  # D1 database `roster-manager`
SEED_FILE = ROOT / "seeds" / "groups.local.json"


def main() -> int:
    data = json.loads(SEED_FILE.read_text())
    groups = data["groups"]
    if len(sys.argv) > 1:
        groups = [g for g in groups if g["id"] in sys.argv[1:]]
    for g in groups:
        names = [n.strip() for n in g["names"] if n and n.strip()]
        assert len(names) == len(set(names)), f"duplicate names in {g['id']}"
        code = """
async () => {
  const q = async (sql, params) => cloudflare.request({ method: "POST",
    path: `/accounts/${accountId}/d1/database/%s/query`, body: { sql, params } });
  await q(`CREATE TABLE IF NOT EXISTS group_seeds (
    id TEXT PRIMARY KEY, name TEXT NOT NULL, names_json TEXT NOT NULL,
    created_at TEXT NOT NULL, updated_at TEXT NOT NULL)`, []);
  const now = new Date().toISOString();
  await q(`INSERT INTO group_seeds (id, name, names_json, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?)
    ON CONFLICT(id) DO UPDATE SET name = excluded.name,
      names_json = excluded.names_json, updated_at = excluded.updated_at`,
    [%s, %s, %s, now, now]);
  const r = await q("SELECT id, name, names_json FROM group_seeds WHERE id = ?", [%s]);
  const row = r.result[0].results[0];
  return { id: row.id, name: row.name, people: JSON.parse(row.names_json).length };
}
""" % (D1_ID, json.dumps(g["id"]), json.dumps(g["name"], ensure_ascii=False),
       json.dumps(json.dumps(names, ensure_ascii=False), ensure_ascii=False),
       json.dumps(g["id"]))
        r = subprocess.run(["/opt/hatch/bin/cloudflare", "execute", "--arguments-json",
                            json.dumps({"code": code})], capture_output=True, text=True)
        print(g["id"], len(names), r.stdout[:400])
        if r.returncode != 0:
            print(r.stderr[:1000], file=sys.stderr)
            return r.returncode
    return 0


if __name__ == "__main__":
    sys.exit(main())
