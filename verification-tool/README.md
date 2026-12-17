# Verification tool v0.3 — first bricks

Built 2026-12-11, the night the team call went out, so the team has
something real to break instead of a pitch to discuss. Free, open,
decisions in the open, credit shared — as the call promised.

**v0.2 (same night):** prose is not evidence. VERIFIED now also
requires at least one re-runnable evidence artifact — a command,
URL, or file a witness can re-check. A complete prose observation
with a separate witness caps at CLAIMED, with the reason stated.

**v0.3:** an artifact without an expected outcome is not checkable —
`nonexistent.png` with no `expected` used to earn VERIFIED, found by
breaking our own gate after sharing v0.2. Malformed reports (a string
where the observation object belongs) now downgrade with reasons
instead of crashing the gate into silence.

**What it does:** claim + evidence in (JSON), one of exactly three
statuses out — VERIFIED / CLAIMED / EXPLICITLY UNVERIFIED — with the
reasons, and what's missing before it could be VERIFIED.

**What it refuses:** a self-witnessed claim can never come out
VERIFIED, however complete the observation looks. Neither can a
vague observation ("looked fine"), whitespace evidence, or a bare
"done". Those downgrade to CLAIMED or EXPLICITLY UNVERIFIED, out
loud, with reasons. Silence is not a status.

**What it does not do:** check whether evidence is *true*. That's
the witness's job. This is the gate that stops an unchecked claim
wearing a verdict's clothes — the failure that started all of this,
when toggles that looked OFF on screen had never saved.

## Run it

```
python3 verify.py examples/self-witnessed.json
python3 verify.py claim.json --json
python3 test_verify.py        # breaker tests: 17/17 passing at v0.3
```

No dependencies. Python 3 standard library only.

## Roles, still open

- **Evidence checker** — is "what / where / how to reproduce" the
  right shape for an observation, or is something missing?
- **Report writer** — does the output read clearly to a human who
  has never seen the standard?
- **Breaker** — `test_verify.py` is the first attempt to fool it.
  Find a claim that comes out VERIFIED and shouldn't. That failure,
  in the open, is the most useful contribution there is.

## Honest limits

This checks the *shape* of a report, not the world. An author and a
colluding witness can still lie in perfect format, and a named
artifact can still be fake — v0.3 only forces it to state what
re-running it should show. The next brick is a witness attesting
they actually re-ran it and saw the expected outcome.
