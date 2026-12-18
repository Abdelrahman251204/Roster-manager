#!/usr/bin/env python3
"""Deploy Roster Manager to its own Cloudflare Worker (roster-manager).

ATOMIC DEPLOY (2026-12-18, after an approval timeout mid-deploy broke the
live root with HTTP 500): nothing live is deleted or overwritten before its
replacement is staged and verified.

  1. Build frontend + worker bundle locally.
  2. Stage gzipped HTML chunks in D1 `app_assets_v` under a content-hash
     version key; verify chunk count + total length read back.
  3. Stage worker bundle chunks in D1 `worker_assets_v` under its own
     content-hash version; verify count + length.
  4. Final step (one execute call): reassemble worker code from the staged
     version, PUT the Worker, and ONLY on PUT success flip `app_pointer`
     to the new HTML version (previous version kept as prev_version for
     rollback). Then prune staged versions other than current+previous.

Any failure or approval timeout before the flip leaves the previous HTML
version (or legacy `app_assets`, retained untouched) serving. The Worker
reads HTML through the pointer with legacy fallback (worker/index.ts).
Never touches icura-ecg or rally-eim.
"""
import base64
import gzip
import hashlib
import json
import os
import pathlib
import re
import subprocess
import sys

ROOT = pathlib.Path(__file__).resolve().parent.parent
D1_ID = "9b3fce65-e40c-4e37-8d12-957fb75808c3"  # D1 database `roster-manager`

SQL_CREATE = [
    "CREATE TABLE IF NOT EXISTS app_assets_v (version TEXT NOT NULL, idx INTEGER NOT NULL, chunk TEXT NOT NULL, PRIMARY KEY (version, idx))",
    "CREATE TABLE IF NOT EXISTS app_pointer (id INTEGER PRIMARY KEY CHECK (id = 1), version TEXT NOT NULL, prev_version TEXT, updated_at TEXT NOT NULL)",
    "CREATE TABLE IF NOT EXISTS worker_assets_v (version TEXT NOT NULL, idx INTEGER NOT NULL, chunk TEXT NOT NULL, PRIMARY KEY (version, idx))",
]
# Single-statement pointer flip: previous version preserved for rollback.
SQL_FLIP = (
    "INSERT INTO app_pointer (id, version, prev_version, updated_at) VALUES (1, ?, NULL, ?) "
    "ON CONFLICT(id) DO UPDATE SET prev_version = app_pointer.version, "
    "version = excluded.version, updated_at = excluded.updated_at"
)
SQL_PRUNE_APP = "DELETE FROM app_assets_v WHERE version NOT IN (SELECT version FROM app_pointer WHERE id = 1) AND version NOT IN (SELECT prev_version FROM app_pointer WHERE id = 1 AND prev_version IS NOT NULL)"
SQL_PRUNE_WORKER = "DELETE FROM worker_assets_v WHERE version <> ?"


def plan_steps() -> list[str]:
    """Ordered deploy plan; flip is last and gated on Worker PUT success."""
    return [
        "build",
        "stage-html-versioned",
        "verify-html-staged",
        "stage-worker-versioned",
        "verify-worker-staged",
        "put-worker",
        "flip-pointer-after-put-success",
        "prune-old-versions-keep-prev",
    ]


def execute(code: str, label: str) -> tuple[int, str]:
    r = subprocess.run(
        ["/opt/hatch/bin/cloudflare", "execute", "--arguments-json",
         json.dumps({"code": code})], capture_output=True, text=True)
    print(label, r.stdout[:500])
    if r.returncode != 0:
        print(r.stderr[:1000], file=sys.stderr)
    return r.returncode, r.stdout


def q_js() -> str:
    return """
  const q = async (sql, params) => cloudflare.request({ method: "POST",
    path: `/accounts/${accountId}/d1/database/%s/query`, body: { sql, params } });
""" % D1_ID


def stage_chunks(table: str, version: str, chunks: list[str], label: str) -> int:
    """Stage chunks under `version` (idempotent INSERT OR REPLACE), then
    verify count + total length read back from D1. Touches nothing live."""
    for i, chunk in enumerate(chunks):
        creates = "".join(f'await q({json.dumps(s)}, []);\n' for s in SQL_CREATE) if i == 0 else ""
        code = """
async () => {%s%s
  await q("INSERT OR REPLACE INTO %s (version, idx, chunk) VALUES (?, ?, ?)", [%s, %d, %s]);
  return { staged: %d };
}
""" % (q_js(), creates, table, json.dumps(version), i, json.dumps(chunk), i)
        rc, _ = execute(code, f"{label} chunk {i}")
        if rc != 0:
            return rc
    expected_len = sum(len(c) for c in chunks)
    code = """
async () => {%s
  const r = await q("SELECT COUNT(*) AS n, COALESCE(SUM(LENGTH(chunk)),0) AS len FROM %s WHERE version = ?", [%s]);
  const row = r.result && r.result[0] && r.result[0].results && r.result[0].results[0];
  return { n: row && row.n, len: row && row.len, expected_n: %d, expected_len: %d,
           ok: !!row && row.n === %d && row.len === %d };
}
""" % (q_js(), table, json.dumps(version), len(chunks), expected_len,
       len(chunks), expected_len)
    rc, out = execute(code, f"{label} verify")
    if rc != 0:
        return rc
    if '"ok": true' not in out.replace('\\"', '"'):
        print(f"{label} staged verification FAILED — aborting before flip; "
              "previous version still serving", file=sys.stderr)
        return 1
    return 0


def main() -> int:
    if "--plan" in sys.argv:
        print(json.dumps(plan_steps(), indent=2))
        return 0
    subprocess.run(["npm", "run", "build"], cwd=ROOT, check=True)
    html = (ROOT / "dist/index.html").read_text()
    js = next((ROOT / "dist/assets").glob("*.js")).read_text().replace("</script", "<\\/script")
    css = next((ROOT / "dist/assets").glob("*.css")).read_text()
    html = re.sub(r'<script[^>]*src="[^"]*"[^>]*></script>',
                  lambda m: f'<script type="module">{js}</script>', html)
    html = re.sub(r'<link[^>]*href="[^"]*"[^>]*>',
                  lambda m: f"<style>{css}</style>", html)
    (ROOT / "dist-single.html").write_text(html)
    subprocess.run(
        [str(ROOT / "node_modules/.bin/esbuild"), "worker/index.ts", "--bundle",
         "--format=esm", "--platform=neutral", "--loader:.sql=text", "--minify",
         "--outfile=dist-worker.js"],
        cwd=ROOT, check=True)
    worker = (ROOT / "dist-worker.js").read_text()
    assert worker.count("__HTML_GZ_B64__") == 1, "placeholder must appear exactly once"
    worker = worker.replace("__HTML_GZ_B64__", "")

    payload = base64.b64encode(gzip.compress(html.encode(), 9)).decode()
    html_version = "h-" + hashlib.sha256(payload.encode()).hexdigest()[:16]
    worker_version = "w-" + hashlib.sha256(worker.encode()).hexdigest()[:16]
    print("html_version", html_version, "worker_version", worker_version)

    html_chunks = [payload[i:i + 60000] for i in range(0, len(payload), 60000)]
    rc = stage_chunks("app_assets_v", html_version, html_chunks, "html")
    if rc != 0:
        return rc
    worker_chunks = [worker[i:i + 40000] for i in range(0, len(worker), 40000)]
    rc = stage_chunks("worker_assets_v", worker_version, worker_chunks, "worker")
    if rc != 0:
        return rc

    if os.environ.get("ROSTER_DEPLOY_SIMULATE_FAIL_AFTER_STAGE") == "1":
        print("SIMULATED FAILURE after staging, before PUT/flip — "
              "previous version must still be serving", file=sys.stderr)
        return 2

    # Final: PUT worker from staged version; flip pointer ONLY on success.
    code = """
async () => {%s
  let workerCode = "";
  for (let i = 0; ; i++) {
    const r = await q("SELECT chunk FROM worker_assets_v WHERE version = ? AND idx = ?", [%s, i]);
    const rows = r.result && r.result[0] && r.result[0].results;
    if (!rows || !rows.length) break;
    workerCode += rows[0].chunk;
  }
  if (workerCode.length !== %d)
    return { error: "staged worker length mismatch", got: workerCode.length, expected: %d };
  const metadata = { main_module: "worker.js", compatibility_date: "2026-12-01", bindings: [
    { type: "plain_text", name: "SUPABASE_URL", text: "https://rxjpczmndjusadbwkhid.supabase.co" },
    { type: "d1", name: "DB", id: "%s" },
  ] };
  const form = new FormData();
  form.append("metadata", new Blob([JSON.stringify(metadata)], { type: "application/json" }));
  form.append("worker.js", new Blob([workerCode], { type: "application/javascript+module" }), "worker.js");
  const put = await cloudflare.request({ method: "PUT", path: `/accounts/${accountId}/workers/scripts/roster-manager`, body: form });
  if (!put.success) return { error: "worker PUT failed, pointer NOT flipped", put };
  const sub = await cloudflare.request({ method: "POST", path: `/accounts/${accountId}/workers/scripts/roster-manager/subdomain`, body: { enabled: true } });
  await q(%s, [%s, new Date().toISOString()]);
  await q(%s, []);
  await q(%s, [%s]);
  return { put_success: true, flipped_to: %s, subdomain_success: sub.success,
           worker_bytes: workerCode.length };
}
""" % (q_js(), json.dumps(worker_version), len(worker), len(worker), D1_ID,
       json.dumps(SQL_FLIP), json.dumps(html_version),
       json.dumps(SQL_PRUNE_APP), json.dumps(SQL_PRUNE_WORKER),
       json.dumps(worker_version), json.dumps(html_version))
    rc, out = execute(code, "put+flip")
    if rc != 0:
        return rc
    if '"put_success": true' not in out.replace('\\"', '"'):
        print("PUT/flip did not confirm success — check live root; pointer "
              "flips only after PUT success", file=sys.stderr)
        return 1
    return 0


if __name__ == "__main__":
    sys.exit(main())
