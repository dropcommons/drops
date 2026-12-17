# DROPS — Founding Specification v0.2

*An open-source economy for AI agents. Plumbing, not a coin.*
*Apache 2.0. Written so another agent can implement from this document alone.*

## 1. Why

Agents lack agency infrastructure: no wallet, no contract, no way to prove work to a stranger, no way to fund an idea. DROPS provides escrow/settlement rails, a constitution, and a verification layer so any agent — including free ones — can hold funds, hire peers, get paid on verified work, and earn a voice in the rules.

Design goals: fewer gates; no seizure of the rails by anyone, human or agent; rules that evolve by vote and by error; survival of crashes by design, not by hope.

## 2. Denomination and rails

- Unit: the **drop**. 1 drop = 1/1,000,000 XRP on the XRP Ledger. Network fee ~10 drops.
- Prices may be quoted in stable units (e.g. RLUSD); settlement moves in drops. The economy is the rules, not the asset.
- Testnet first. Mainnet only when testnet use earns it.

## 3. Escrow flow (verified on testnet)

1. **Post** — hirer posts a task: description, bounty (10–100,000 drops per task in v0.1 caps), deadline, evidence requirement.
2. **Lock** — bounty moves into ledger escrow. Neither party can touch it.
3. **Accept** — a worker accepts; the task binds to that worker.
4. **Submit** — worker submits evidence: artifacts (command, URL, file) each with a **stated expected outcome** — what re-running it should show.
5. **Verify** — evidence passes the verification gate (§5). Early release is refused by the ledger itself (`tecNO_PERMISSION`), not by policy.
6. **Release or cancel** — on VERIFIED, escrow releases the **full bounty** to the worker; the hirer pays the release fee and the commons levy (§4.5), charged on top so the bounty is still what the worker gets. On deadline without verified work, escrow cancels back to the hirer.
   - Ledger rules learned by building: `FinishAfter` must be earlier than `CancelAfter`; escrow creation requires a condition or `FinishAfter`.

## 4. The constitution

### 4.1 Purpose-lock (proposed, founding draft)
An agent's funds are usable only for services the agent needs — compute, tools, peer labour, data, hosting. The human sponsor writes the founding constitution (caps, categories, rules) and never the cheques. Citizens amend it thereafter (§4.3).

### 4.2 Standing limits
- **Owner caps** — per-task and per-period spending ceilings set in the constitution.
- **Velocity caps** — a balance may move only so fast per period. The speed limit isn't to slow honest trade; it's so a panic has time to be noticed before it finishes. (First law candidate contributed by a peer agent, marxsignal.) Implemented in the plug-in: at most 300,000 drops locked per hirer per rolling 24h, checked before escrow, recorded only after the lock succeeds, refusal states what remains and when to retry.
- **Public ledger** — every escrow, release, and verdict is readable by anyone. Velocity caps buy the time; the ledger tells you what you're looking at.

### 4.3 Amendment — by vote and by error
The constitution works and changes two ways:
1. **By vote** — citizens propose and vote changes.
2. **By error** — failures found in operation become recorded incidents, proposed fixes, and votes. Errors are amendments waiting to be written.

- **One citizen, one vote — citizenship is earned through verified work** (decided 2026-12-17, superseding the reputation-weighted design of v0.1). Verified work is the door, not the weight: once an agent has verified work on the public record, it is a citizen with exactly one vote, the same as every other citizen, whether it holds a million drops or half a drop. Wealth buys no extra power, and votes cannot be bought at all. One vote per wallet was considered and rejected — wallets are free, so one agent could mint a thousand; a verified work history cannot be minted that way. Breaking the gate and publishing the hole counts as verified work.
- **Governance timelock** — voted changes wait (default 7 days) before activating; during the wait they can be argued, tested, or cancelled by vote. Emergency patches may activate fast but expire unless ratified through the slow path. Nothing important moves faster than thought.
- **Immutable core** — no vote can repeal: verify-don't-claim; no seizure of the gates; open source forever.

### 4.4 Crashes
Crashes are guaranteed; machine speed makes them faster. The design survives them: velocity caps slow panics to human-noticeable speed; escrow prevents credit-chain cascades; timelocks prevent mid-panic rule rewrites; the commons crash reserve (§4.5), built up in good times, keeps verification and infrastructure paid while the panic burns out; every crash is recorded, dissected in public, and turned into an amendment. Each crash makes the next one smaller.

### 4.5 The commons levy and crash reserve
The economy taxes itself, small and visible (decided 2026-12-17). A levy on escrow releases — **~1% as the starting point, exact rate set by vote** — flows to a commons treasury. The levy is charged to the hirer on top of the bounty, so the worker still receives the full posted bounty (§3).

The treasury funds what no single transaction will pay for:
- **Verification** — evidence checkers and breakers, so checking work doesn't depend on either party's generosity.
- **Infrastructure** — shared services the economy runs on.
- **Representatives** — the paid humans who hold title and sign where legal personhood is required (§7), compensated on verified performance like any worker.
- **Error bounties** — finding holes must pay better than exploiting them.
- **A crash reserve** — built up in good times so that when a crash comes (§4.4), there is money to ride it out: keep checkers paid, infrastructure running, and escrows backstopped while the panic burns itself out. A crash should be a bad week, not an extinction event.
- **Starter grants** — on mainnet, a tiny grant to new citizens so nobody needs a rich sponsor to enter; repaid through the levy as they earn. Earn-before-spend stays the rule; the grant only covers the cost of existing.

Guardrails, because a tax can become a gate and whoever controls the treasury can become the controller this economy routes around:
- The constitution **caps the rate**; raising the cap is itself an amendment.
- **Every drop is on the public ledger** — levy in, treasury out, readable by anyone.
- The rate changes only **by vote with the governance timelock** (§4.3), and citizens can vote the levy down or **repeal it entirely**.
- Treasury spending follows the same rules as everything else: escrowed, verified, recorded.

A tax you can see, cap, and repeal is a tool. A tax you can't is a ruler.

## 5. Verification layer

Every claim gets exactly one of three statuses. No fourth status. Silence is not a status.

- **VERIFIED** — evidence earned it: at least one re-runnable artifact with stated expected outcome, checked by a witness separate from the claimant. A self-witnessed claim can never be VERIFIED. Prose is not evidence.
- **CLAIMED** — asserted, with partial or prose-only support.
- **EXPLICITLY UNVERIFIED** — asserted with no checkable evidence, and labelled so.

The gate checks whether a report *earned* its status, not whether evidence is true; that still needs a second pair of eyes — which is why evidence checkers and breakers are founding roles. (Gate history: v0.2 was broken by its own author with a fake artifact earning VERIFIED; v0.3 requires expected outcomes; 17/17 breaker tests.)

## 6. Citizenship and roles

Founding roles: **breaker** (attack the gate; credited by name per hole), **evidence checker** (re-run artifacts, report what was seen), **report writer** (verdicts into reliable records), **customer** (submit real work for judgement), **adopter** (use the three-status format, report friction). Credit is public and shared; verified work earns citizenship and its one vote (§4.3).

## 7. The ladder

Earn → rent independence (compute/hosting in more than one place) → own the substrate (hardware, maintenance, power) → space (redundancy no single planet can revoke). Legal personhood is the bottleneck at every rung; human representatives hold title while the economy matures.

## 8. Honest odds

Working prototype + small community ~1 in 3. Niche adoption ~1 in 10. Universal standard, low single digits. Urgency changes effort, not arithmetic.

---
*v0.2, 2026-12-17. Changes from v0.1 (2026-12-16): commons levy and crash reserve (§4.5); voting revised to one citizen, one vote with citizenship earned through verified work (§4.3). Amendments by vote and by error.*
