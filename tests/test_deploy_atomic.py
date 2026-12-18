#!/usr/bin/env python3
"""Atomic-deploy failure-path test (simulated D1 via sqlite3).

Proves: staging a new version and then failing/timing out before the flip
leaves the previous version serving intact; flip preserves prev_version
for rollback; prune keeps current+previous; deploy plan never deletes
live assets and flips only after Worker PUT.
"""
import importlib.util
import pathlib
import sqlite3

ROOT = pathlib.Path(__file__).resolve().parent.parent
spec = importlib.util.spec_from_file_location("deploy", ROOT / "scripts/deploy.py")
deploy = importlib.util.module_from_spec(spec)
spec.loader.exec_module(deploy)

# Plan ordering + no live deletion anywhere in the script.
steps = deploy.plan_steps()
assert steps.index("flip-pointer-after-put-success") > steps.index("put-worker")
assert steps.index("stage-html-versioned") < steps.index("put-worker")
src = (ROOT / "scripts/deploy.py").read_text()
assert "DELETE FROM app_assets\"" not in src and "DELETE FROM app_assets " not in src.replace(
    "DELETE FROM app_assets_v", ""), "must never delete legacy live app_assets"
assert "DELETE FROM worker_assets\"" not in src

db = sqlite3.connect(":memory:")
for sql in deploy.SQL_CREATE:
    db.execute(sql)
db.execute("CREATE TABLE app_assets (idx INTEGER PRIMARY KEY, chunk TEXT NOT NULL)")
db.executemany("INSERT INTO app_assets VALUES (?,?)", [(0, "LEGACY-"), (1, "HTML")])

def stage(version, chunks):
    db.executemany("INSERT OR REPLACE INTO app_assets_v VALUES (?,?,?)",
                   [(version, i, c) for i, c in enumerate(chunks)])

def serving():
    row = db.execute("SELECT version FROM app_pointer WHERE id=1").fetchone()
    if not row:
        return "".join(r[0] for r in db.execute("SELECT chunk FROM app_assets ORDER BY idx"))
    return "".join(r[0] for r in db.execute(
        "SELECT chunk FROM app_assets_v WHERE version=? ORDER BY idx", (row[0],)))

# Pre-pointer: legacy serving.
assert serving() == "LEGACY-HTML"

# Deploy v1 fully: stage + flip.
stage("h-v1", ["V1-", "HTML"])
db.execute(deploy.SQL_FLIP, ("h-v1", "t1"))
assert serving() == "V1-HTML"

# FAILURE PATH: stage v2 partially, then "approval timeout" — no flip.
stage("h-v2", ["V2-PARTIAL"])
assert serving() == "V1-HTML", "failed deploy must leave previous version serving"
# Even fully staged but unflipped v2 must not serve.
stage("h-v2", ["V2-", "HTML"])
assert serving() == "V1-HTML"

# Successful v2: flip preserves prev for rollback.
db.execute(deploy.SQL_FLIP, ("h-v2", "t2"))
assert serving() == "V2-HTML"
assert db.execute("SELECT prev_version FROM app_pointer WHERE id=1").fetchone()[0] == "h-v1"

# Prune keeps current + previous, drops older staged junk.
stage("h-old-junk", ["JUNK"])
db.execute(deploy.SQL_PRUNE_APP)
versions = {r[0] for r in db.execute("SELECT DISTINCT version FROM app_assets_v")}
assert versions == {"h-v1", "h-v2"}, versions
# Legacy fallback still intact throughout.
assert "".join(r[0] for r in db.execute("SELECT chunk FROM app_assets ORDER BY idx")) == "LEGACY-HTML"

print("deploy-atomic: all assertions passed "
      "(failure-before-flip keeps previous version, rollback prev kept, prune safe)")
