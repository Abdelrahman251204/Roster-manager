#!/usr/bin/env python3
"""Deploy Roster Manager to its own Cloudflare Worker (roster-manager).

Builds the frontend, inlines it into one HTML file, gzips + base64-encodes it
into worker/index.js, and uploads via the Muse Cloudflare connector CLI.
Never touches the icura-ecg or rally-eim workers.
"""
import base64
import gzip
import json
import pathlib
import re
import subprocess
import sys

ROOT = pathlib.Path(__file__).resolve().parent.parent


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
    payload = base64.b64encode(gzip.compress(html.encode(), 9)).decode()
    worker = (ROOT / "worker/index.js").read_text().replace("__HTML_GZ_B64__", payload)
    code = """
async () => {
  const workerCode = %s;
  const metadata = { main_module: "worker.js", compatibility_date: "2026-12-01", bindings: [{ type: "plain_text", name: "SUPABASE_URL", text: "https://rxjpczmndjusadbwkhid.supabase.co" }] };
  const form = new FormData();
  form.append("metadata", new Blob([JSON.stringify(metadata)], { type: "application/json" }));
  form.append("worker.js", new Blob([workerCode], { type: "application/javascript+module" }), "worker.js");
  const put = await cloudflare.request({ method: "PUT", path: `/accounts/${accountId}/workers/scripts/roster-manager`, body: form });
  const sub = await cloudflare.request({ method: "POST", path: `/accounts/${accountId}/workers/scripts/roster-manager/subdomain`, body: { enabled: true } });
  return { put_success: put.success, script_id: put.result && put.result.id, subdomain_success: sub.success };
}
""" % json.dumps(worker)
    p = subprocess.run(
        ["/opt/hatch/bin/cloudflare", "execute", "--arguments-json", json.dumps({"code": code})],
        capture_output=True, text=True)
    print(p.stdout[:3000])
    print(p.stderr[:2000], file=sys.stderr)
    return p.returncode


if __name__ == "__main__":
    sys.exit(main())
