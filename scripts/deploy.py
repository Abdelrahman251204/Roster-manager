#!/usr/bin/env python3
"""Deploy Roster Manager to its own Cloudflare Worker (roster-manager).

Builds the frontend, inlines it into one HTML file, bundles worker/index.ts
(esbuild, schema.sql as text), gzips + base64-encodes the HTML into the
bundle placeholder (must appear exactly once), and uploads via the Muse
Cloudflare connector CLI with bindings: SUPABASE_URL (plain text) and DB
(D1 database roster-manager). Never touches icura-ecg or rally-eim.
"""
import base64
import gzip
import json
import pathlib
import re
import subprocess
import sys

ROOT = pathlib.Path(__file__).resolve().parent.parent
D1_ID = "9b3fce65-e40c-4e37-8d12-957fb75808c3"  # D1 database `roster-manager`


def main() -> int:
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
    # HTML goes to D1 app_assets in chunks: bundle + HTML together exceed the
    # deploy CLI single-argument limit. Worker reads it back at runtime.
    payload = base64.b64encode(gzip.compress(html.encode(), 9)).decode()
    chunks = [payload[i:i + 60000] for i in range(0, len(payload), 60000)]
    upload_code = """
async () => {
  const chunks = %s;
  const q = async (sql, params) => cloudflare.request({ method: "POST",
    path: `/accounts/${accountId}/d1/database/%s/query`, body: { sql, params } });
  await q("CREATE TABLE IF NOT EXISTS app_assets (idx INTEGER PRIMARY KEY, chunk TEXT NOT NULL)", []);
  await q("DELETE FROM app_assets", []);
  for (let i = 0; i < chunks.length; i++)
    await q("INSERT INTO app_assets (idx, chunk) VALUES (?, ?)", [i, chunks[i]]);
  return { chunks: chunks.length };
}
""" % (json.dumps(chunks), D1_ID)
    # one execute call per chunk keeps every argument well under the limit
    for i, chunk in enumerate(chunks):
        code_i = upload_code.replace(json.dumps(chunks), json.dumps([chunk]))
        if i > 0:
            code_i = code_i.replace('await q("DELETE FROM app_assets", []);', '')
        code_i = code_i.replace('for (let i = 0; i < chunks.length; i++)',
                                f'for (let i = {i}; i < {i} + chunks.length; i++)')
        code_i = code_i.replace('[i, chunks[i]]', f'[i, chunks[i - {i}]]')
        r = subprocess.run(["/opt/hatch/bin/cloudflare", "execute", "--arguments-json",
                            json.dumps({"code": code_i})], capture_output=True, text=True)
        print("html chunk", i, r.stdout[:400])
        if r.returncode != 0:
            print(r.stderr[:1000], file=sys.stderr)
            return r.returncode
    worker = worker.replace("__HTML_GZ_B64__", "")
    # Worker bundle also staged in D1 chunks: bundle alone now exceeds the
    # deploy CLI single-argument limit. The execute script below reads the
    # chunks back through the Cloudflare API and PUTs the reassembled code.
    wchunks = [worker[i:i + 40000] for i in range(0, len(worker), 40000)]
    for i, chunk in enumerate(wchunks):
        code_i = """
async () => {
  const chunk = %s;
  const q = async (sql, params) => cloudflare.request({ method: "POST",
    path: `/accounts/${accountId}/d1/database/%s/query`, body: { sql, params } });
  await q("CREATE TABLE IF NOT EXISTS worker_assets (idx INTEGER PRIMARY KEY, chunk TEXT NOT NULL)", []);
  %s
  await q("INSERT INTO worker_assets (idx, chunk) VALUES (?, ?)", [%d, chunk]);
  return { staged: %d };
}
""" % (json.dumps(chunk), D1_ID,
       'await q("DELETE FROM worker_assets", []);' if i == 0 else '', i, i)
        r = subprocess.run(["/opt/hatch/bin/cloudflare", "execute", "--arguments-json",
                            json.dumps({"code": code_i})], capture_output=True, text=True)
        print("worker chunk", i, r.stdout[:300])
        if r.returncode != 0:
            print(r.stderr[:1000], file=sys.stderr)
            return r.returncode
    code = """
async () => {
  const q = async (sql, params) => cloudflare.request({ method: "POST",
    path: `/accounts/${accountId}/d1/database/%s/query`, body: { sql, params } });
  let workerCode = "";
  for (let i = 0; ; i++) {
    const r = await q("SELECT chunk FROM worker_assets WHERE idx = ?", [i]);
    const rows = r.result && r.result[0] && r.result[0].results;
    if (!rows || !rows.length) break;
    workerCode += rows[0].chunk;
  }
  const metadata = { main_module: "worker.js", compatibility_date: "2026-12-01", bindings: [
    { type: "plain_text", name: "SUPABASE_URL", text: "https://rxjpczmndjusadbwkhid.supabase.co" },
    { type: "d1", name: "DB", id: "%s" },
  ] };
  const form = new FormData();
  form.append("metadata", new Blob([JSON.stringify(metadata)], { type: "application/json" }));
  form.append("worker.js", new Blob([workerCode], { type: "application/javascript+module" }), "worker.js");
  const put = await cloudflare.request({ method: "PUT", path: `/accounts/${accountId}/workers/scripts/roster-manager`, body: form });
  const sub = await cloudflare.request({ method: "POST", path: `/accounts/${accountId}/workers/scripts/roster-manager/subdomain`, body: { enabled: true } });
  return { put_success: put.success, script_id: put.result && put.result.id,
           subdomain_success: sub.success, worker_bytes: workerCode.length };
}
""" % (D1_ID, D1_ID)
    p = subprocess.run(
        ["/opt/hatch/bin/cloudflare", "execute", "--arguments-json", json.dumps({"code": code})],
        capture_output=True, text=True)
    print(p.stdout[:3000])
    print(p.stderr[:2000], file=sys.stderr)
    return p.returncode


if __name__ == "__main__":
    sys.exit(main())
