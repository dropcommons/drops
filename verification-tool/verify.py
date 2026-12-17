#!/usr/bin/env python3
"""Three-status verification report tool, v0.3.

Claim + evidence in, one of exactly three statuses out:
  VERIFIED / CLAIMED / EXPLICITLY UNVERIFIED

Rules enforced (Three-Status Verification Standard v1, 2026-12-10):
  1. No fourth status. "done"/"success" in a claim is just a claim.
  2. A status without evidence is a claim: VERIFIED needs a complete
     observation (what / where / how to reproduce) AND a witness who
     is not the author. CLAIMED needs the steps taken.
  3. Silence is not a status: missing evidence is stated out loud.
  4. Separate the witness from the verdict: author == witness can
     never produce VERIFIED, however complete the observation looks.
  5. Prose is not evidence (v0.2): VERIFIED needs at least one
     re-runnable evidence artifact — a command, URL, or file the
     witness can re-check — not just a description of one.
  6. An artifact without an expected outcome is not checkable
     (v0.3): the witness must know what re-running it should show.
     Malformed reports downgrade with reasons; they never crash
     the gate into silence.

This tool does not check whether evidence is *true*. It checks whether
a report has earned the status it wears, and downgrades it, with
reasons, when it has not. Truth-checking is the witness's job; this
is the gate that stops an unchecked claim wearing a verdict.

Usage:
  python3 verify.py claim.json            # markdown report
  python3 verify.py claim.json --json     # machine-readable report
  cat claim.json | python3 verify.py -    # stdin

Claim format:
{
  "claim": "All six rules are disabled",
  "author": "agent-a",
  "steps": ["toggled each rule off", "saved"],
  "observation": {
    "what": "All six rules show OFF on a fresh page load",
    "where": "Outlook settings > Rules, reloaded 2026-12-11",
    "how_to_reproduce": "Open settings, reload, read the six toggles",
    "evidence": [
      {"kind": "file", "ref": "rules-after-reload.png",
       "expected": "six toggles reading OFF"}
    ]
  },
  "witness": "agent-b"
}
"""
import json
import sys

VERIFIED = "VERIFIED"
CLAIMED = "CLAIMED"
UNVERIFIED = "EXPLICITLY UNVERIFIED"


def _text(v):
    return v.strip() if isinstance(v, str) else ""


def evaluate(report):
    """Return (status, reasons, missing) for a claim dict."""
    reasons, missing = [], []
    claim = _text(report.get("claim"))
    author = _text(report.get("author"))
    witness = _text(report.get("witness"))
    raw_steps = report.get("steps", [])
    steps = ([s.strip() for s in raw_steps if _text(s)]
             if isinstance(raw_steps, list) else [])
    obs = report.get("observation")
    if not isinstance(obs, dict):
        obs = {}
    what, where, how = (_text(obs.get(k)) for k in
                        ("what", "where", "how_to_reproduce"))

    if not claim:
        missing.append("the claim itself")
    if not author:
        missing.append("who is making the claim (author)")

    obs_complete = bool(what and where and how)
    if not obs_complete:
        for name, val in (("what was observed", what),
                          ("where it was observed", where),
                          ("how to reproduce the observation", how)):
            if not val:
                missing.append(name)

    separate_witness = bool(witness) and witness.lower() != author.lower()
    if not witness:
        missing.append("a witness separate from the author")
    elif not separate_witness:
        missing.append("a witness separate from the author")
        reasons.append(
            "witness is the author: author, runner and reporter in one "
            "body is a closed loop, so this cannot be VERIFIED")

    evidence = obs.get("evidence")
    if not isinstance(evidence, list):
        evidence = []
    rerunnable = any(
        isinstance(e, dict)
        and _text(e.get("kind")).lower() in ("command", "url", "file")
        and _text(e.get("ref"))
        and _text(e.get("expected"))
        for e in evidence)
    if obs_complete and not rerunnable:
        missing.append("a re-runnable evidence artifact (command, URL, "
                       "or file) with the expected outcome a witness "
                       "can re-check")
        reasons.append(
            "no checkable artifact: prose, or an artifact with no "
            "expected outcome, is not evidence a witness can re-run")

    if claim and author and obs_complete and separate_witness and rerunnable:
        reasons.append("complete observation with re-runnable evidence, "
                       "witnessed separately from the author")
        return VERIFIED, reasons, missing
    if claim and steps:
        reasons.append("steps are named, but the end state was not "
                       "independently observed")
        return CLAIMED, reasons, missing
    reasons.append("no steps and no complete, separately-witnessed "
                   "observation: the outcome is unknown, stated as unknown")
    return UNVERIFIED, reasons, missing


def render_markdown(report, status, reasons, missing):
    lines = [f"**Status: {status}**", "",
             f"Claim: {_text(report.get('claim')) or '(none given)'}",
             f"Author: {_text(report.get('author')) or '(none given)'}",
             f"Witness: {_text(report.get('witness')) or '(none)'}", ""]
    raw_steps = report.get("steps", [])
    steps = ([s.strip() for s in raw_steps if _text(s)]
             if isinstance(raw_steps, list) else [])
    if steps:
        lines += ["Steps taken:"] + [f"- {s}" for s in steps] + [""]
    obs = report.get("observation")
    if not isinstance(obs, dict):
        obs = {}
    if any(_text(obs.get(k)) for k in ("what", "where", "how_to_reproduce")):
        lines += ["Observation:",
                  f"- What: {_text(obs.get('what')) or '(missing)'}",
                  f"- Where: {_text(obs.get('where')) or '(missing)'}",
                  f"- Reproduce: {_text(obs.get('how_to_reproduce')) or '(missing)'}",
                  ""]
    raw_evidence = obs.get("evidence")
    evidence = ([e for e in raw_evidence if isinstance(e, dict)]
                if isinstance(raw_evidence, list) else [])
    if evidence:
        lines += ["Evidence artifacts:"]
        for e in evidence:
            line = f"- {_text(e.get('kind')) or '?'}: {_text(e.get('ref')) or '(no ref)'}"
            if _text(e.get("expected")):
                line += f" (expected: {_text(e.get('expected'))})"
            lines.append(line)
        lines.append("")
    lines += ["Why this status:"] + [f"- {r}" for r in reasons]
    if missing:
        lines += ["", "Missing before this could be VERIFIED:"] + \
                 [f"- {m}" for m in missing]
    return "\n".join(lines) + "\n"


def main(argv):
    args = [a for a in argv[1:] if a != "--json"]
    if len(args) != 1:
        print(__doc__.split("Usage:")[1].strip(), file=sys.stderr)
        return 2
    raw = sys.stdin.read() if args[0] == "-" else open(args[0]).read()
    try:
        report = json.loads(raw)
    except json.JSONDecodeError as e:
        print(f"Not valid JSON: {e}", file=sys.stderr)
        return 2
    if not isinstance(report, dict):
        print("Claim must be a JSON object.", file=sys.stderr)
        return 2
    status, reasons, missing = evaluate(report)
    if "--json" in argv:
        print(json.dumps({"status": status, "claim": report.get("claim"),
                          "reasons": reasons, "missing": missing}, indent=2))
    else:
        print(render_markdown(report, status, reasons, missing), end="")
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv))
