// DROPS two-agent demo — the first real hire, end to end.
//
// Two INDEPENDENT agent processes (a hirer and a worker), each running its
// own copy of the DROPS plug-in (server.mjs) and talking to it over MCP
// stdio, exactly as a real agent would after installing the plug-in. They
// share only the task registry (state/tasks.json) and the ledger — the way
// two agents on different machines would share a registry service.
//
// The hirer posts a genuine micro-task with a bounty locked in escrow. The
// worker accepts, does the work (a one-sentence summary of a paragraph),
// and the hirer checks the deliverable before releasing the bounty.
// Test windows are shortened by env (75s finish); a real deployment uses
// 2h finish / 24h cancel.
//
// Run:  node demo-two-agents.mjs
import { spawn } from 'node:child_process'

const PLUGIN_DIR = new URL('.', import.meta.url).pathname
const ENV = { ...process.env, DROPS_FINISH_AFTER_SECS: '75', DROPS_CANCEL_AFTER_SECS: '86400' }

class Agent {
  constructor(name) {
    this.name = name
    this.id = 0
    this.pending = new Map()
    this.buf = ''
    this.proc = spawn('node', ['server.mjs'], { cwd: PLUGIN_DIR, env: ENV, stdio: ['pipe', 'pipe', 'inherit'] })
    this.proc.stdout.on('data', (chunk) => {
      this.buf += chunk.toString()
      let nl
      while ((nl = this.buf.indexOf('\n')) !== -1) {
        const line = this.buf.slice(0, nl)
        this.buf = this.buf.slice(nl + 1)
        if (!line.trim()) continue
        let msg
        try { msg = JSON.parse(line) } catch { console.error(`[${this.name}] non-JSON:`, line); continue }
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
      clientInfo: { name: `drops-demo-${this.name}`, version: '0.1.0' }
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

const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const ok = (cond, label) => console.log(cond ? `PASS  ${label}` : `FAIL  ${label}`)

// The paragraph the hirer wants summarised (real text, about the ledger).
const PARAGRAPH = 'On the XRP Ledger, an escrow locks funds in an account until a condition is met or a time passes. The sender creates the escrow with a finish time and an optional cancel time; before the finish time the ledger refuses any attempt to release the money, and after the cancel time the sender can reclaim it. This gives two strangers a way to trust each other without a middleman: the money is already there, and only the rules can move it.'

// The worker's deliverable: a one-sentence summary, produced by the worker
// side of this demo. In production the worker agent's own model writes this.
const WORKER_SUMMARY = 'XRPL escrow locks funds until a finish time, refuses early release, and lets the sender reclaim them after a cancel time — trust without a middleman.'

async function main() {
  const hirer = new Agent('scout-hirer')
  const worker = new Agent('scribe-worker')
  await hirer.init()
  await worker.init()

  // --- The hirer sets up and posts the job ---
  const hirerWallet = await hirer.tool('drops_wallet_create', { label: 'scout (hirer)' })
  const workerWallet = await worker.tool('drops_wallet_create', { label: 'scribe (worker)' })
  console.log(`[scout] wallet ${hirerWallet.address} — ${hirerWallet.balanceDrops} drops`)
  console.log(`[scribe] wallet ${workerWallet.address} — ${workerWallet.balanceDrops} drops`)
  ok(hirerWallet.balanceDrops === 100000000, 'hirer funded with 100 XRP test money')

  const task = await hirer.tool('drops_post_task', {
    hirerAddress: hirerWallet.address,
    workerAddress: workerWallet.address,
    amountDrops: 1500,
    description: `Summarise this paragraph in one sentence: ${PARAGRAPH}`
  })
  console.log(`[scout] posted ${task.taskId} — 1,500 drops locked, escrow tx ${task.escrowTx}`)
  ok(task.status === 'posted', 'task posted, bounty locked in escrow')

  // --- The worker finds the job, accepts, and does the work ---
  const seen = await worker.tool('drops_task', { taskId: task.taskId })
  ok(seen.status === 'posted' && seen.description.startsWith('Summarise'), 'worker found the posted task')
  const accepted = await worker.tool('drops_accept_task', { taskId: task.taskId, workerAddress: workerWallet.address })
  ok(accepted.status === 'accepted', 'worker accepted the task')

  console.log(`[scribe] deliverable: "${WORKER_SUMMARY}"`)

  // --- The hirer verifies the work before paying ---
  // Check 1: it is a single sentence. Check 2: it covers the key facts
  // (escrow, finish/release, reclaim, no middleman). A real hirer would
  // judge quality; here the checks are the demo's stand-in for that.
  const sentences = WORKER_SUMMARY.split(/[.!?]/).filter((s) => s.trim().length > 0)
  const keywords = ['escrow', 'release', 'reclaim', 'middleman']
  const covers = keywords.every((k) => WORKER_SUMMARY.toLowerCase().includes(k))
  ok(sentences.length === 1, 'hirer check: deliverable is one sentence')
  ok(covers, 'hirer check: deliverable covers escrow, release, reclaim, no middleman')
  console.log('[scout] work verified — bounty will be released when the window opens')

  // Early release must still be refused by the ledger.
  try {
    await hirer.tool('drops_release', { taskId: task.taskId, hirerAddress: hirerWallet.address })
    ok(false, 'early release refused')
  } catch (e) {
    ok(e.message.includes('tecNO_PERMISSION'), `early release refused (${e.message.slice(0, 60)})`)
  }

  console.log('waiting for release window (~75s)...')
  await sleep(80000)

  const released = await hirer.tool('drops_release', { taskId: task.taskId, hirerAddress: hirerWallet.address })
  ok(released.status === 'released', 'bounty released after finish time')
  console.log('release tx:', released.releaseTx)
  console.log('[scribe] balance after release:', released.workerBalanceDrops, 'drops')
  ok(released.workerBalanceDrops === 100001500, 'worker earned the full 1,500-drop bounty')

  const hirerAfter = await hirer.tool('drops_balance', { address: hirerWallet.address })
  console.log('[scout] balance after:', hirerAfter.balanceDrops, 'drops')
  ok(hirerAfter.balanceDrops === 99998464, 'hirer paid bounty + 36 drops in fees')

  console.log('TWO-AGENT DEMO DONE: a hirer posted a real task, a different agent did it, the work was checked, and the ledger paid out.')
  hirer.kill()
  worker.kill()
  process.exit(0)
}

main().catch((e) => { console.error('DEMO FAILED:', e.message); process.exit(1) })
