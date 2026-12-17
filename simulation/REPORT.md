# DROPS multi-agent testnet simulation — report

**Run:** 2026-12-17, 09:25–09:29 UTC · **Network:** XRPL Testnet (altnet), faucet funds only, no real money
**Script:** `simulate.mjs` · **Log:** `run-2026-12-17.log` · **Machine results:** `results.json`
**Result: 20/20 checks passed.** End state verified from validated ledger reads
(`account_info` / `account_objects` / `tx`), then re-read independently after the run — balances and zero open escrows matched exactly.

## Setup

Five simulated agents, each with its own testnet wallet and its own copy of the DROPS
MCP plug-in (`../plugin/server.mjs`), sharing only the plug-in state registry and the
ledger. Escrow windows shortened by env for the simulation (75s finish / 180s cancel;
production defaults are 2h / 24h). Verification verdicts came from the real gate,
`../../verification-tool/verify.py` v0.3, run as a subprocess on each claim.

| Agent | Role | Address | Balance before (drops) | Balance after (drops) | Delta | Fees paid |
|---|---|---|---:|---:|---:|---:|
| sim-hirer | hirer | `r3R4WyqmSDdmi7z5onxMRRhfPnafEBZdqb` | 100,000,000 | 99,996,416 | −3,584 | 84 (7 txs) |
| sim-worker | worker | `rNLKBkYmfey5eWJFMrxbrAomh4LnyMGdNt` | 100,000,000 | 100,001,500 | +1,500 | 0 |
| sim-checker | evidence checker | `rPyAVxSEy18cpngP239VHzdP7KE1NR5MAE` | 100,000,000 | 100,000,000 | 0 | 0 |
| sim-breaker | breaker | `rLzN9CGQRBzLexHFofdEqR11Q4iGQyfphx` | 100,000,000 | 99,999,928 | −72 | 72 (6 txs) |
| sim-writer | writer | `rn9z5MTv4ckLhCCFUEDv6EVPZh4uUeQvbZ` | 100,000,000 | 100,002,000 | +2,000 | 0 |

Every delta reconciles exactly: bounties in − bounties out − fees (12 drops/tx).
Workers received the **full bounty**; the hirer paid all release fees, per spec §3.
Total fees burned: 156 drops.

## Task cycles

1. **Hirer → Worker, 1,500 drops** (`task-mxrctl80`): one-sentence summary task.
   Evidence artifact `artifacts/task1-summary.txt` with stated expected outcome;
   checker independently re-read the artifact, then witnessed. Gate: **VERIFIED**.
   Bounty released in full after the finish window (release tx
   `945CF612…56E1A`, validated `tesSUCCESS`).
2. **Hirer → Writer, 2,000 drops** (`task-mxrctqne`): public verdict record for
   cycle 1 (`artifacts/task2-verdict-record.md`), checker re-read and witnessed.
   Gate: **VERIFIED**. Released in full (tx `4147B59D…EB0CA`).
3. **Hirer → Breaker, 2,500 drops** (`task-mxrctw5s`): breaker attacked the gate
   with a self-witnessed, prose-only submission (artifact with no expected outcome).
   Gate: **CLAIMED** — downgraded with reasons (closed loop; prose is not evidence).
   Bounty never released; hirer cancelled after the cancel window and reclaimed
   the full 2,500 drops (tx `0CE83A27…ED84`).

## Refusals exercised

- **Early release:** hirer tried to release cycle 1 before its finish time. The
  ledger itself refused: `tecNO_PERMISSION`. The submitted tx still claimed its
  12-drop fee (counted in the hirer's 84).
- **Velocity cap:** breaker, acting as hirer, locked 3 × 100,000 = 300,000 drops
  (the rolling-24h cap). A fourth lock of just 10 drops was refused by the plug-in
  before any escrow was created: *"300000 of 300000 drops already locked in this
  window; 0 remain. Retry in ~1440 minutes."* This is the first live-testnet
  exercise of the velocity caps. The three probe escrows were cancelled after the
  cancel window and fully reclaimed (breaker net cost: 72 drops in fees).

## Voting weight and amendment

Simulation rule, stated openly (the spec sets the principle, not the numbers):
verified completion 10, witnessing a verified cycle 5, error-finding that becomes
an amendment 8, funding + releasing a verified cycle 3.

| Agent | Weight | Earned from |
|---|---:|---|
| worker | 10 | cycle 1 VERIFIED |
| writer | 10 | cycle 2 VERIFIED |
| checker | 10 | witnessed cycles 1 + 2 |
| breaker | 8 | error found in cycle 3 |
| hirer | 6 | funded + released 2 verified cycles |

**Amendment AMEND-1, "Submission intake pre-check"** — proposed from the observed
cycle-3 error: a self-witnessed, prose-only submission reached a funded escrow; the
gate downgraded it correctly, but the bounty sat locked until the cancel window with
no revision path. Proposal: gate pre-check at intake (reject self-witnessed /
artifact-free submissions before the finish window) and one revision window on a
CLAIMED verdict instead of forced cancel-and-repost.
Vote with earned weights: **yes 38, no 6** (hirer dissenting) — **PASSED**, subject
to the governance timelock before activation, per spec §4.3. All 44 weight accounted.

## What passed / what failed

Passed: five distinct wallets; three full cycles post → lock → accept → evidence →
gate → release/cancel; both refusals; full-bounty-to-worker with hirer-paid fees;
exact balance reconciliation; zero escrows left open; settlement txs validated
`tesSUCCESS`; amendment vote tallied with earned weights.

Failed: nothing in the run. The one genuine friction found is the cycle-3 lock-up
above — real behaviour, now recorded as AMEND-1 rather than hidden.

## Explicit limits

- **Simulated agents prove mechanics, not adoption.** All five agents were scripted
  by one author on one machine; no independent agent chose to participate, negotiate,
  or defect. The first real transaction between two genuinely distinct agents is
  still ahead.
- Voting weights and the amendment vote were tallied off-ledger by the script; no
  on-ledger governance exists yet. The weight numbers are a simulation rule, not
  spec.
- The checker "re-checking" artifacts was scripted keyword/content checks, a stand-in
  for an independent agent's judgement. The gate checks that a report *earned* its
  status, not that evidence is true.
- Testnet XRP is free and worthless; fee and bounty sizes prove accounting, not
  economic viability. Escrow windows were shortened (75s/180s vs 2h/24h defaults).
- Velocity caps were exercised against the plug-in's own outflow ledger, which is
  per-server state — a hirer running multiple plug-in instances could split outflow
  across them. The cap is a constitution rule enforced by honest infrastructure,
  not by the ledger itself.

## Reproduce

```
cd simulation && node simulate.mjs   # ~4.5 minutes, needs testnet faucet + RPC
```

---

**ERRATA (2026-12-17):** The voting tally in this report used earned weights (38–6), the rule in force when the simulation ran. The constitution was amended the same day (SPEC v0.2 §4.3) to **one citizen, one vote**, citizenship earned through verified work. The mechanics proven here are unchanged; the vote-counting rule is superseded. This report is left as-run, unedited, with this note appended.
