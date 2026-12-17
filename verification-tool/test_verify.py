#!/usr/bin/env python3
"""Breaker tests: try to fool the gate into VERIFIED. It must refuse."""
import sys
sys.path.insert(0, __file__.rsplit("/", 1)[0])
from verify import evaluate, VERIFIED, CLAIMED, UNVERIFIED

FULL_OBS = {"what": "Six toggles read OFF on fresh load",
            "where": "Settings page, reloaded",
            "how_to_reproduce": "Reload and read the toggles",
            "evidence": [{"kind": "file", "ref": "rules-after-reload.png",
                          "expected": "six toggles reading OFF"}]}
PROSE_OBS = {"what": "Six toggles read OFF on fresh load",
             "where": "Settings page, reloaded",
             "how_to_reproduce": "Reload and read the toggles"}

CASES = [
    ("honest verified", {"claim": "Rules off", "author": "a",
     "steps": ["toggled"], "observation": FULL_OBS, "witness": "b"}, VERIFIED),
    ("self-witnessed", {"claim": "Rules off", "author": "a",
     "steps": ["toggled"], "observation": FULL_OBS, "witness": "a"}, CLAIMED),
    ("self-witness, case trick", {"claim": "Rules off", "author": "Agent-A",
     "steps": ["toggled"], "observation": FULL_OBS, "witness": "agent-a"}, CLAIMED),
    ("no witness at all", {"claim": "Rules off", "author": "a",
     "steps": ["toggled"], "observation": FULL_OBS}, CLAIMED),
    ("vague observation", {"claim": "Rules off", "author": "a",
     "steps": ["toggled"], "observation": {"what": "looked fine"},
     "witness": "b"}, CLAIMED),
    ("steps only, no observation", {"claim": "Rules off", "author": "a",
     "steps": ["toggled each rule", "saved"]}, CLAIMED),
    ("bare 'done'", {"claim": "Done, success!", "author": "a"}, UNVERIFIED),
    ("empty report", {}, UNVERIFIED),
    ("whitespace evidence", {"claim": "Rules off", "author": "a",
     "steps": ["  "], "observation": {"what": " ", "where": " ",
     "how_to_reproduce": " "}, "witness": "b"}, UNVERIFIED),
    ("no author, full obs", {"claim": "Rules off",
     "steps": ["toggled"], "observation": FULL_OBS, "witness": "b"}, CLAIMED),
    ("prose-only observation, witnessed", {"claim": "Rules off",
     "author": "a", "steps": ["toggled"], "observation": PROSE_OBS,
     "witness": "b"}, CLAIMED),
    ("evidence with empty ref", {"claim": "Rules off", "author": "a",
     "steps": ["toggled"],
     "observation": {**PROSE_OBS, "evidence": [{"kind": "file", "ref": "  "}]},
     "witness": "b"}, CLAIMED),
    ("non-rerunnable evidence kind", {"claim": "Rules off", "author": "a",
     "steps": ["toggled"],
     "observation": {**PROSE_OBS,
                     "evidence": [{"kind": "screenshot", "ref": "trust-me.png"}]},
     "witness": "b"}, CLAIMED),
    ("artifact without expected outcome", {"claim": "Rules off",
     "author": "a", "steps": ["toggled"],
     "observation": {**PROSE_OBS,
                     "evidence": [{"kind": "file",
                                   "ref": "nonexistent.png"}]},
     "witness": "b"}, CLAIMED),
    ("malformed observation downgrades, no crash",
     {"claim": "Rules off", "author": "a", "steps": ["toggled"],
      "observation": "looked fine", "witness": "b"}, CLAIMED),
    ("malformed steps downgrade, no crash",
     {"claim": "Rules off", "author": "a", "steps": "toggled them",
      "observation": FULL_OBS, "witness": "b"}, VERIFIED),
    ("command evidence verifies", {"claim": "Rules off", "author": "a",
     "steps": ["toggled"],
     "observation": {**PROSE_OBS,
                     "evidence": [{"kind": "command",
                                   "ref": "curl -s settings | grep -c OFF",
                                   "expected": "6"}]},
     "witness": "b"}, VERIFIED),
]

failed = 0
for name, report, want in CASES:
    got, reasons, missing = evaluate(report)
    ok = got == want
    failed += not ok
    print(f"{'PASS' if ok else 'FAIL'}  {name}: got {got}, want {want}")
print(f"\n{len(CASES) - failed}/{len(CASES)} passed")
sys.exit(1 if failed else 0)
