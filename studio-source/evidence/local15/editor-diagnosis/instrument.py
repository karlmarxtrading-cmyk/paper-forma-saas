"""Apply development-only timing marks to an isolated copy of application sources."""
import sys
from pathlib import Path
root=Path(sys.argv[1])
p=root/'src/ui/main.ts';s=p.read_text()
def add(before, after):
 global s
 assert s.count(before)==1,(before,s.count(before))
 s=s.replace(before,after)
def mark(n):return f"window.pfStage?.('phase.{n}');"
# Ledger, budget/history, actual input handler and input-state invalidation boundaries.
add("  const r = S.ledger.syncFromText(editor().value);",f"  {mark('ledger.begin')}\n  const r = S.ledger.syncFromText(editor().value);\n  {mark('ledger.end')}")
add("    const next = C.commitRevision(before, changes, label);",f"    {mark('commitRevision.begin')}\n    const next = C.commitRevision(before, changes, label);\n    {mark('commitRevision.end')}")
add("    S.project = next;\n",f"    S.project = next;\n    {mark('undoRecorded')}\n")
add("    invalidateOutput();\n  } catch",f"    {mark('invalidate.begin')} invalidateOutput(); {mark('invalidate.end')}\n  }} catch")
add("  const tok = S.revGuard.begin();",f"  {mark('refresh.begin')} const tok = S.revGuard.begin();")
add("    const ts = performance.now();\n    const snapshot = await C.makeSnapshot(p);",f"    const ts = performance.now(); {mark('snapshot.begin')}\n    const snapshot = await C.makeSnapshot(p); {mark('snapshot.end')}")
for phase in ['finish','integrity','compose']:
 target={"finish":"      const tf = performance.now();","integrity":"      const t2 = performance.now();","compose":"      const t3 = performance.now();"}[phase]
 add(target,target+" "+mark(phase+'.begin'))
 target={"finish":"      metric('finish', tf);","integrity":"      metric('integrity', t2);","compose":"      metric('compose', t3);"}[phase]
 add(target,mark(phase+'.end')+" "+target)
p.write_text(s)
