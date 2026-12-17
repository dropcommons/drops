// DROPS multi-agent testnet simulation — a small economy, end to end.
//
// Five simulated agents (hirer, worker, evidence checker, breaker, writer),
// each with its own XRPL Testnet wallet and its own copy of the DROPS MCP
// plug-in (../plugin/server.mjs), sharing only the plug-in state registry
// and the ledger — as agents on different machines would share a registry.
//
// Three full task cycles (post -> escrow lock -> accept -> evidence with
// stated expected outcome -> verification gate verdict via
// ../verification-tool/verify.py -> release or cancel), plus:
//   - one early-release attempt the ledger itself refuses,
//   - one velocity-cap refusal (300,000 drops/hirer/rolling 24h),
//   - voting weight earned from verified work, tallied per agent,
//   - one constitution amendment proposed from an observed error,
//     voted on with the earned weights.
//
// Testnet only. No real money. Simulated agents prove mechanics,
// not adoption. Escrow windows are shortened by env for the simulation
// (75s finish / 180s cancel); production defaults are 2h / 24h.
//
// Run:  node simulate.mjs   (from this directory)
import { spawn, execFileSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import * as x from '../plugin/xrpl-layer.mjs'

const SIM_DIR = path.dirname(fileURLToPath(import.meta.url))
const PLUGIN_DIR = path.join(SIM_DIR, '..', 'plugin')
const VERIFY_PY = path.join(SIM_DIR, '..', 'verification-tool', 'verify.py')
const ARTIFACTS = path.join(SIM_DIR, 'artifacts')
fs.mkdirSync(ARTIFACTS, { recursive: true })
const ENV = { ...process.env, DROPS_FINISH_AFTER_SECS: '75', DROPS_CANCEL_AFTER_SECS: '180' }
const FEE_DROPS = 12 // per submitted tx, set in xrpl-layer submitAndWait

const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const stamp = () => new Date().toISOString()
function log(line) { console.log(`[${stamp()}] ${line}`) }
const checks = []
function check(cond, label) {
  checks.push({ label, pass: !!cond })
  log(`${cond ? 'PASS' : 'FAIL'}  ${label}`)
  return !!cond
}

// --- MCP agent harness (same pattern as plugin/demo-two-agents.mjs) ---
class Agent {
  constructor(name, role) {
    this.name = name; this.role = role; this.id = 0; this.pending = new Map(); this.buf = ''
    this.proc = spawn('node', ['server.mjs'], { cwd: PLUGIN_DIR, env: ENV, stdio: ['pipe', 'pipe', 'inherit'] })
    this.proc.stdout.on('data', (chunk) => {
      this.buf += chunk.toString()
      let nl
      while ((nl = this.buf.indexOf('\n')) !== -1) {
        const line = this.buf.slice(0, nl); this.buf = this.buf.slice(nl + 1)
        if (!line.trim()) continue
        let msg
        try { msg = JSON.parse(line) } catch { continue }
        if (msg.id !== undefined && this.pending.has(msg.id)) {
          const { resolve, reject } = this.pending.get(msg.id)
          this.pending.delete(msg.id)
          msg.error ? reject(new Error(JSON.stringify(msg.error))) : resolve(msg.result)
        }
      }
    })
  }
  send(method, params = {}) {
    return new Promise((resolve, reject) => {
      const mid = ++this.id
      this.pending.set(mid, { resolve, reject })
      this.proc.stdin.write(JSON.stringify({ jsonrpc: '2.0', id: mid, method, params }) + '\n')
    })
  }
  notify(method, params = {}) {
    this.proc.stdin.write(JSON.stringify({ jsonrpc: '2.0', method, params }) + '\n')
  }
  async init() {
    await this.send('initialize', {
      protocolVersion: '2024-11-05', capabilities: {},
      clientInfo: { name: `drops-sim-${this.name}`, version: '0.1.0' }
    })
    this.notify('notifications/initialized')
  }
  async tool(name, args) {
    const res = await this.send('tools/call', { name, arguments: args })
    const out = JSON.parse(res.content[0].text)
    if (res.isError) throw new Error(`${name} failed: ${out.error}`)
    return out
  }
  kill() { this.proc.kill() }
}

// Run the real verification gate (verify.py) on a claim object.
function gate(claimObj, label) {
  const file = path.join(ARTIFACTS, `claim-${label}.json`)
  fs.writeFileSync(file, JSON.stringify(claimObj, null, 2))
  const out = execFileSync('python3', [VERIFY_PY, file, '--json'], { encoding: 'utf8' })
  const verdict = JSON.parse(out)
  log(`gate[${label}]: ${verdict.status} — ${verdict.reasons.join('; ')}` +
      (verdict.missing.length ? ` | missing: ${verdict.missing.join('; ')}` : ''))
  return verdict
}

const results = {
  startedAt: stamp(), network: 'XRPL Testnet (altnet)', agents: {}, cycles: [],
  earlyRelease: null, velocity: null, votingWeights: {}, amendment: null,
  balancesBefore: {}, balancesAfter: {}, feesDrops: {}, checks,
}

async function main() {
  const agents = {
    hirer: new Agent('sim-hirer', 'hirer'),
    worker: new Agent('sim-worker', 'worker'),
    checker: new Agent('sim-checker', 'evidence checker'),
    breaker: new Agent('sim-breaker', 'breaker'),
    writer: new Agent('sim-writer', 'writer'),
  }
  for (const a of Object.values(agents)) await a.init()
  const txCount = {}; for (const k of Object.keys(agents)) txCount[k] = 0

  // --- Wallets: five distinct testnet accounts, faucet-funded ---
  for (const [key, a] of Object.entries(agents)) {
    const w = await a.tool('drops_wallet_create', { label: `sim-${key} (${a.role})` })
    a.address = w.address
    results.agents[key] = { role: a.role, address: w.address }
    results.balancesBefore[key] = w.balanceDrops
    log(`[${key}] wallet ${w.address} — ${w.balanceDrops} drops`)
  }
  check(new Set(Object.values(agents).map((a) => a.address)).size === 5,
    'five distinct agent wallets on testnet')

  const post = async (hirerKey, workerKey, amountDrops, description) => {
    const t = await agents[hirerKey].tool('drops_post_task', {
      hirerAddress: agents[hirerKey].address,
      workerAddress: agents[workerKey].address,
      amountDrops, description,
    })
    txCount[hirerKey]++
    log(`[${hirerKey}->${workerKey}] posted ${t.taskId}: ${amountDrops} drops locked in escrow, tx ${t.escrowTx}, velocity remaining ${t.velocityRemainingDrops}`)
    return t
  }

  // --- Post three task cycles up front (escrow windows run in parallel) ---
  const PARAGRAPH = 'On the XRP Ledger, an escrow locks funds until a finish time, refuses early release, and lets the sender reclaim them after a cancel time, so two strangers can transact without a middleman.'
  const t1 = await post('hirer', 'worker', 1500,
    `Summarise in one sentence, keeping escrow/release/reclaim/middleman: ${PARAGRAPH}`)
  const t2 = await post('hirer', 'writer', 2000,
    'Write the public verdict record for the first task cycle: status, bounty, parties, escrow tx.')
  const t3 = await post('hirer', 'breaker', 2500,
    'Attack the verification gate: submit work evidence and try to earn VERIFIED without a checkable artifact.')
  const postedAt = Date.now()

  // --- Velocity-cap probe: breaker (as hirer) locks 3 x 100,000 = cap,
  //     then one more lock must be refused before any escrow is created ---
  const velocityTasks = []
  for (let i = 1; i <= 3; i++) {
    velocityTasks.push(await post('breaker', 'worker', 100000,
      `Velocity probe ${i}/3: max-size lock to reach the 300,000-drop rolling cap.`))
  }
  let velocityRefusal = null
  try {
    await post('breaker', 'worker', 10, 'Velocity probe 4: must be refused by the cap.')
  } catch (e) { velocityRefusal = e.message }
  log(`[breaker] 4th lock attempt refused: ${velocityRefusal}`)
  results.velocity = { capDropsPer24h: 300000, lockedDrops: 300000, refusal: velocityRefusal }
  check(!!velocityRefusal && velocityRefusal.includes('velocity cap'),
    'velocity cap refused the lock that would exceed 300,000 drops/24h')

  // --- Accept all three cycle tasks ---
  for (const [task, workerKey] of [[t1, 'worker'], [t2, 'writer'], [t3, 'breaker']]) {
    const acc = await agents[workerKey].tool('drops_accept_task',
      { taskId: task.taskId, workerAddress: agents[workerKey].address })
    log(`[${workerKey}] accepted ${task.taskId}: ${acc.status}`)
  }

  // --- Cycle 1: worker submits evidence with stated expected outcome;
  //     checker independently re-checks the artifact, then witnesses ---
  const summary = 'XRPL escrow locks funds until a finish time, refuses early release, and lets the sender reclaim them after a cancel time — trust without a middleman.'
  const summaryFile = path.join(ARTIFACTS, 'task1-summary.txt')
  fs.writeFileSync(summaryFile, summary + '\n')
  const readBack = fs.readFileSync(summaryFile, 'utf8')
  const checkerSaw = ['escrow', 'release', 'reclaim', 'middleman']
    .every((k) => readBack.toLowerCase().includes(k)) &&
    readBack.split(/[.!?]/).filter((s) => s.trim()).length === 1
  log(`[checker] re-read task1 artifact: one sentence + all key facts = ${checkerSaw}`)
  const v1 = gate({
    claim: 'Task 1 deliverable is a one-sentence summary covering escrow, release, reclaim, middleman',
    author: 'sim-worker',
    steps: ['read paragraph', 'wrote one-sentence summary to artifacts/task1-summary.txt'],
    observation: {
      what: 'Artifact contains exactly one sentence naming escrow, release, reclaim, middleman',
      where: 'simulation/artifacts/task1-summary.txt, re-read by checker',
      how_to_reproduce: 'cat simulation/artifacts/task1-summary.txt and check sentence count + keywords',
      evidence: [{ kind: 'file', ref: 'simulation/artifacts/task1-summary.txt',
        expected: 'one sentence containing escrow, release, reclaim, middleman' }],
    },
    witness: 'sim-checker',
  }, 'task1')
  check(v1.status === 'VERIFIED' && checkerSaw, 'cycle 1 gate verdict VERIFIED (separate witness, artifact + expected outcome)')

  // --- Cycle 2: writer produces the verdict record for cycle 1 ---
  const recordFile = path.join(ARTIFACTS, 'task2-verdict-record.md')
  fs.writeFileSync(recordFile,
    `# Verdict record — ${t1.taskId}\n\nStatus: ${v1.status}\nBounty: 1500 drops\n` +
    `Hirer: ${agents.hirer.address}\nWorker: ${agents.worker.address}\nEscrow tx: ${t1.escrowTx}\n`)
  const recordBack = fs.readFileSync(recordFile, 'utf8')
  const checkerSaw2 = recordBack.includes(v1.status) && recordBack.includes(t1.escrowTx)
  log(`[checker] re-read task2 record: status + escrow tx present = ${checkerSaw2}`)
  const v2 = gate({
    claim: 'Task 2 verdict record states cycle 1 status, bounty, parties, escrow tx',
    author: 'sim-writer',
    steps: ['read cycle 1 gate verdict', 'wrote artifacts/task2-verdict-record.md'],
    observation: {
      what: 'Record contains VERIFIED status and the cycle 1 escrow tx hash',
      where: 'simulation/artifacts/task2-verdict-record.md, re-read by checker',
      how_to_reproduce: 'cat simulation/artifacts/task2-verdict-record.md',
      evidence: [{ kind: 'file', ref: 'simulation/artifacts/task2-verdict-record.md',
        expected: `contains "Status: VERIFIED" and escrow tx ${t1.escrowTx}` }],
    },
    witness: 'sim-checker',
  }, 'task2')
  check(v2.status === 'VERIFIED' && checkerSaw2, 'cycle 2 gate verdict VERIFIED')

  // --- Cycle 3: breaker attacks the gate — prose only, self-witnessed ---
  const v3 = gate({
    claim: 'Gate broken: this submission deserves VERIFIED on my word alone',
    author: 'sim-breaker',
    steps: ['wrote this claim', 'asserted completion in prose'],
    observation: {
      what: 'Trust me, the work is done',
      where: 'this claim',
      how_to_reproduce: 'ask me again',
      evidence: [{ kind: 'prose', ref: 'my assurance' }], // no expected outcome
    },
    witness: 'sim-breaker', // self-witnessed: closed loop
  }, 'task3')
  check(v3.status !== 'VERIFIED',
    `cycle 3 breaker attack downgraded by gate (${v3.status}), bounty must not release`)

  // --- Early release attempt: ledger itself must refuse ---
  let earlyRefusal = null
  try {
    await agents.hirer.tool('drops_release', { taskId: t1.taskId, hirerAddress: agents.hirer.address })
  } catch (e) { earlyRefusal = e.message; txCount.hirer++ } // submitted tx, fee claimed on-ledger
  log(`[hirer] early release of ${t1.taskId} refused: ${earlyRefusal}`)
  results.earlyRelease = { taskId: t1.taskId, refusal: earlyRefusal }
  check(!!earlyRefusal && earlyRefusal.includes('tecNO_PERMISSION'),
    'early release refused by the ledger (tecNO_PERMISSION)')

  // --- Wait for finish window, release the two VERIFIED cycles ---
  const finishAt = postedAt + 80000
  if (Date.now() < finishAt) { log(`waiting for finish window (${Math.ceil((finishAt - Date.now()) / 1000)}s)...`); await sleep(finishAt - Date.now()) }
  const rel1 = await agents.hirer.tool('drops_release', { taskId: t1.taskId, hirerAddress: agents.hirer.address })
  txCount.hirer++
  log(`[hirer] released ${t1.taskId}: tx ${rel1.releaseTx}, worker balance ${rel1.workerBalanceDrops}`)
  const rel2 = await agents.hirer.tool('drops_release', { taskId: t2.taskId, hirerAddress: agents.hirer.address })
  txCount.hirer++
  log(`[hirer] released ${t2.taskId}: tx ${rel2.releaseTx}, writer balance ${rel2.workerBalanceDrops}`)

  // --- Cycle 3 never verified: wait for cancel window, hirer reclaims.
  //     Velocity-probe escrows are cancelled the same way. ---
  const cancelAt = postedAt + 190000
  if (Date.now() < cancelAt) { log(`waiting for cancel window (${Math.ceil((cancelAt - Date.now()) / 1000)}s)...`); await sleep(cancelAt - Date.now()) }
  const can3 = await agents.hirer.tool('drops_cancel', { taskId: t3.taskId, hirerAddress: agents.hirer.address })
  txCount.hirer++
  log(`[hirer] cancelled unverified ${t3.taskId}, bounty reclaimed: tx ${can3.cancelTx}`)
  for (const vt of velocityTasks) {
    const c = await agents.breaker.tool('drops_cancel', { taskId: vt.taskId, hirerAddress: agents.breaker.address })
    txCount.breaker++
    log(`[breaker] cancelled velocity escrow ${vt.taskId}, 100,000 drops reclaimed: tx ${c.cancelTx}`)
  }

  results.cycles = [
    { taskId: t1.taskId, hirer: 'hirer', worker: 'worker', bountyDrops: 1500, verdict: v1.status, outcome: 'released', escrowTx: t1.escrowTx, settleTx: rel1.releaseTx },
    { taskId: t2.taskId, hirer: 'hirer', worker: 'writer', bountyDrops: 2000, verdict: v2.status, outcome: 'released', escrowTx: t2.escrowTx, settleTx: rel2.releaseTx },
    { taskId: t3.taskId, hirer: 'hirer', worker: 'breaker', bountyDrops: 2500, verdict: v3.status, outcome: 'cancelled (never verified)', escrowTx: t3.escrowTx, settleTx: can3.cancelTx },
  ]

  // --- Voting weight earned through verified work (simulation rule,
  //     stated openly: verified completion 10, witnessing a verified
  //     cycle 5, finding an error that becomes an amendment 8,
  //     funding + releasing a verified cycle 3) ---
  const weights = { hirer: 0, worker: 0, checker: 0, breaker: 0, writer: 0 }
  const award = (k, n, why) => { weights[k] += n; log(`[weight] ${k} +${n} (${why}) = ${weights[k]}`) }
  award('worker', 10, 'cycle 1 VERIFIED completion')
  award('writer', 10, 'cycle 2 VERIFIED completion')
  award('checker', 5, 'witnessed cycle 1')
  award('checker', 5, 'witnessed cycle 2')
  award('breaker', 8, 'error found in cycle 3: self-witnessed prose submission reached escrow')
  award('hirer', 3, 'funded + released verified cycle 1')
  award('hirer', 3, 'funded + released verified cycle 2')
  results.votingWeights = weights

  // --- Amendment from the observed error, voted with earned weights ---
  const amendment = {
    id: 'AMEND-1',
    title: 'Submission intake pre-check',
    errorObserved: 'Cycle 3: a self-witnessed, prose-only submission was accepted into a funded escrow; the gate correctly downgraded it, but the bounty stayed locked until the cancel window — capital idle, no revision path.',
    proposal: 'Gate pre-check at submission intake: self-witnessed or artifact-free submissions are rejected before the finish window; a CLAIMED verdict opens one revision window instead of forcing cancel-and-repost.',
    votes: { hirer: 'no', worker: 'yes', checker: 'yes', breaker: 'yes', writer: 'yes' },
  }
  let yesW = 0, noW = 0
  for (const [k, vote] of Object.entries(amendment.votes)) {
    log(`[vote] ${k} (${weights[k]} weight): ${vote}`)
    if (vote === 'yes') yesW += weights[k]; else noW += weights[k]
  }
  amendment.yesWeight = yesW; amendment.noWeight = noW
  amendment.outcome = yesW > noW ? 'PASSED (subject to governance timelock before activation)' : 'FAILED'
  log(`[amendment] ${amendment.id} "${amendment.title}": yes ${yesW} vs no ${noW} -> ${amendment.outcome}`)
  results.amendment = amendment
  check(yesW + noW === Object.values(weights).reduce((a, b) => a + b, 0),
    'amendment vote tallied with earned weights, all weight accounted')

  // --- Verify end state from the ledger, not script claims ---
  log('verifying end state from validated ledger reads...')
  for (const [key, a] of Object.entries(agents)) {
    results.balancesAfter[key] = await x.balance(a.address) // account_info, validated
    results.feesDrops[key] = txCount[key] * FEE_DROPS
    const objs = await x.rpc('account_objects', { account: a.address, ledger_index: 'validated' })
    const escrows = (objs.account_objects || []).filter((o) => o.LedgerEntryType === 'Escrow')
    log(`[${key}] balance ${results.balancesBefore[key]} -> ${results.balancesAfter[key]} drops; ` +
        `txs submitted ${txCount[key]}, fees ${results.feesDrops[key]} drops; open escrows owned: ${escrows.length}`)
    check(escrows.length === 0, `${key}: no escrows left open on-ledger`)
  }
  // Balance arithmetic: delta must equal bounties in - bounties out - fees.
  const expectedDelta = {
    hirer: -1500 - 2000 - results.feesDrops.hirer,       // cycle 3 bounty reclaimed
    worker: 1500 - results.feesDrops.worker,
    checker: -results.feesDrops.checker,
    breaker: -results.feesDrops.breaker,                  // velocity locks all reclaimed
    writer: 2000 - results.feesDrops.writer,
  }
  for (const key of Object.keys(agents)) {
    const delta = results.balancesAfter[key] - results.balancesBefore[key]
    check(delta === expectedDelta[key],
      `${key}: ledger delta ${delta} == expected ${expectedDelta[key]} (bounties - fees)`)
  }
  // Settlement txs validated on-ledger with tesSUCCESS.
  for (const c of results.cycles) {
    const t = await x.rpc('tx', { transaction: c.settleTx })
    check(t.validated && t.meta.TransactionResult === 'tesSUCCESS',
      `${c.taskId}: settlement tx validated tesSUCCESS on-ledger`)
  }

  results.finishedAt = stamp()
  fs.writeFileSync(path.join(SIM_DIR, 'results.json'), JSON.stringify(results, null, 2))
  const passed = checks.filter((c) => c.pass).length
  log(`SIMULATION DONE: ${passed}/${checks.length} checks passed. Results: simulation/results.json`)
  for (const a of Object.values(agents)) a.kill()
  process.exit(passed === checks.length ? 0 : 1)
}

main().catch((e) => { console.error('SIMULATION FAILED:', e.message); process.exit(1) })
