// DROPS plug-in — an MCP server any AI agent can install.
// Tools: create a wallet, check a balance, post a task (bounty locked in
// XRPL escrow), accept it, release the bounty on completion, or cancel and
// reclaim it. Testnet only. Owner caps: max 100,000 drops per task, min 10.
//
// Run:  node server.mjs
// State: state/wallets.json (secrets live here, server-side only — never
// returned to callers), state/tasks.json.
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js'
import { z } from 'zod'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import * as x from './xrpl-layer.mjs'
import { checkVelocity, pruneLedger, VELOCITY_DEFAULTS } from './velocity.mjs'
import { planLevy, validateLevyRate, LEVY_DEFAULTS } from './levy.mjs'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const STATE_DIR = path.join(__dirname, 'state')
fs.mkdirSync(STATE_DIR, { recursive: true })
const WALLETS_FILE = path.join(STATE_DIR, 'wallets.json')
const TASKS_FILE = path.join(STATE_DIR, 'tasks.json')
const VELOCITY_FILE = path.join(STATE_DIR, 'velocity.json')
// Velocity cap (constitution §4.2): max drops a hirer may lock per
// rolling window. Env overrides exist for tests only.
const VELOCITY_CAPS = {
  maxDropsPerWindow: Number(process.env.DROPS_VELOCITY_MAX_DROPS || VELOCITY_DEFAULTS.maxDropsPerWindow),
  windowMs: Number(process.env.DROPS_VELOCITY_WINDOW_MS || VELOCITY_DEFAULTS.windowMs),
}
// Commons levy (constitution §4.5): charged to the hirer on top of the
// bounty at release, so the worker receives the full posted bounty.
// Rate in basis points (default 100 = 1%); code refuses anything above
// the 5% constitution cap — the server will not start uncapped.
// DROPS_COMMONS_ADDRESS is the commons treasury wallet; when unset the
// levy is skipped and recorded as skipped, never silently dropped.
const LEVY_RATE_BPS = validateLevyRate(
  process.env.DROPS_LEVY_BPS === undefined ? LEVY_DEFAULTS.rateBps : Number(process.env.DROPS_LEVY_BPS))
const COMMONS_ADDRESS = process.env.DROPS_COMMONS_ADDRESS || null
if (COMMONS_ADDRESS && !x.isValidAddress(COMMONS_ADDRESS)) {
  throw new Error('DROPS_COMMONS_ADDRESS is not a valid XRPL address')
}

const MAX_TASK_DROPS = 100000 // 0.1 XRP — owner cap
const MIN_TASK_DROPS = 10
// Test override: DROPS_FINISH_AFTER_SECS / DROPS_CANCEL_AFTER_SECS shorten the
// escrow windows for smoke tests. Never set these in a real deployment.
const FINISH_AFTER_SECS = Number(process.env.DROPS_FINISH_AFTER_SECS || 2 * 60 * 60) // bounty releasable after 2h
const CANCEL_AFTER_SECS = Number(process.env.DROPS_CANCEL_AFTER_SECS || 24 * 60 * 60) // reclaimable after 24h

function load(file, fallback) {
  try { return JSON.parse(fs.readFileSync(file, 'utf8')) } catch { return fallback }
}
function save(file, data) {
  fs.writeFileSync(file, JSON.stringify(data, null, 2))
  fs.chmodSync(file, 0o600)
}
const wallets = () => load(WALLETS_FILE, {})
const tasks = () => load(TASKS_FILE, {})
const saveWallets = (d) => save(WALLETS_FILE, d)
const saveTasks = (d) => save(TASKS_FILE, d)

const text = (obj) => ({ content: [{ type: 'text', text: JSON.stringify(obj, null, 2) }] })
const fail = (message) => ({ content: [{ type: 'text', text: JSON.stringify({ error: message }) }], isError: true })

const server = new McpServer({ name: 'drops', version: '0.1.0' })

server.tool(
  'drops_wallet_create',
  'Create a DROPS wallet for an agent and fund it with test XRP. Returns the address and balance. The secret is held server-side and never returned.',
  { label: z.string().min(1).max(64).describe('A name for this agent, e.g. "summariser-1"') },
  async ({ label }) => {
    try {
      const wallet = x.newWallet()
      await x.fund(wallet.address)
      const bal = await x.waitFunded(wallet.address)
      const all = wallets()
      all[wallet.address] = { label, secret: wallet.seed, created: new Date().toISOString() }
      saveWallets(all)
      return text({ address: wallet.address, label, balanceDrops: bal, balanceXrp: bal / 1e6 })
    } catch (e) { return fail(e.message) }
  }
)

server.tool(
  'drops_balance',
  'Check a DROPS wallet balance, in drops (1 XRP = 1,000,000 drops).',
  { address: z.string().describe('XRPL address, e.g. r...') },
  async ({ address }) => {
    try {
      if (!x.isValidAddress(address)) throw new Error('not a valid XRPL address')
      const bal = await x.balance(address)
      return text({ address, balanceDrops: bal, balanceXrp: bal / 1e6 })
    } catch (e) { return fail(e.message) }
  }
)

server.tool(
  'drops_post_task',
  'Post a task and lock its bounty in XRPL escrow: the money leaves the hirer now, releases to the worker only after the finish time, and can be reclaimed if the work never comes. The worker must be a different wallet from the hirer.',
  {
    hirerAddress: z.string(),
    workerAddress: z.string(),
    amountDrops: z.number().int(),
    description: z.string().min(1).max(500).describe('What the worker should do')
  },
  async ({ hirerAddress, workerAddress, amountDrops, description }) => {
    try {
      if (!x.isValidAddress(hirerAddress) || !x.isValidAddress(workerAddress)) throw new Error('invalid address')
      if (hirerAddress === workerAddress) throw new Error('hirer and worker must differ')
      if (amountDrops < MIN_TASK_DROPS || amountDrops > MAX_TASK_DROPS) {
        throw new Error(`amount must be ${MIN_TASK_DROPS}–${MAX_TASK_DROPS} drops (owner cap)`)
      }
      const all = wallets()
      const hirer = all[hirerAddress]
      if (!hirer) throw new Error('hirer wallet is not held by this server — create it with drops_wallet_create first')
      const velocityLedger = pruneLedger(load(VELOCITY_FILE, []), Date.now(), VELOCITY_CAPS)
      const velocity = checkVelocity(velocityLedger, hirerAddress, amountDrops, Date.now(), VELOCITY_CAPS)
      if (!velocity.ok) {
        throw new Error(
          `velocity cap: ${velocity.usedDrops} of ${VELOCITY_CAPS.maxDropsPerWindow} drops already locked in this window; ` +
          `${velocity.remainingDrops} remain. Retry in ~${Math.ceil(velocity.retryAfterMs / 60000)} minutes. ` +
          `The speed limit exists so a panic has time to be noticed.`)
      }
      const now = await x.rippleNow()
      const taskId = `task-${Date.now().toString(36)}`
      const wallet = x.walletFromSecret(hirer.secret)
      const res = await x.submitAndWait(wallet, {
        TransactionType: 'EscrowCreate',
        Account: hirerAddress,
        Destination: workerAddress,
        Amount: String(amountDrops),
        FinishAfter: now + FINISH_AFTER_SECS,
        CancelAfter: now + CANCEL_AFTER_SECS,
        Memos: [{ Memo: { MemoData: Buffer.from(`${taskId}: ${description}`, 'utf8').toString('hex').toUpperCase() } }]
      })
      if (res.result !== 'tesSUCCESS') throw new Error(`escrow failed on-ledger: ${res.result}`)
      const allTasks = tasks()
      const levyQuote = planLevy({ amountDrops, rateBps: LEVY_RATE_BPS, commonsAddress: COMMONS_ADDRESS })
      allTasks[taskId] = {
        taskId, description, amountDrops, hirerAddress, workerAddress,
        status: 'posted', escrowSequence: res.sequence, escrowTx: res.hash,
        finishAfterRipple: now + FINISH_AFTER_SECS, cancelAfterRipple: now + CANCEL_AFTER_SECS,
        levy: { rateBps: LEVY_RATE_BPS, quotedDrops: levyQuote.levyDrops, status: 'quoted' },
        created: new Date().toISOString()
      }
      saveTasks(allTasks)
      // Record the outflow only after the escrow actually locked.
      velocityLedger.push({ address: hirerAddress, amountDrops, at: Date.now() })
      save(VELOCITY_FILE, velocityLedger)
      return text({ taskId, status: 'posted', amountDrops, escrowTx: res.hash, releasableAfterSeconds: FINISH_AFTER_SECS, reclaimableAfterSeconds: CANCEL_AFTER_SECS, velocityRemainingDrops: velocity.remainingDrops - amountDrops, levy: { rateBps: LEVY_RATE_BPS, drops: levyQuote.levyDrops, chargedTo: 'hirer, on top of the bounty at release', commonsConfigured: Boolean(COMMONS_ADDRESS) } })
    } catch (e) { return fail(e.message) }
  }
)

server.tool(
  'drops_accept_task',
  'A worker accepts a posted task. Records acceptance; the bounty stays locked until release.',
  { taskId: z.string(), workerAddress: z.string() },
  async ({ taskId, workerAddress }) => {
    try {
      const allTasks = tasks()
      const task = allTasks[taskId]
      if (!task) throw new Error('unknown task')
      if (task.workerAddress !== workerAddress) throw new Error('this task is assigned to a different worker')
      if (task.status !== 'posted') throw new Error(`task is ${task.status}, cannot accept`)
      task.status = 'accepted'
      saveTasks(allTasks)
      return text({ taskId, status: 'accepted' })
    } catch (e) { return fail(e.message) }
  }
)

server.tool(
  'drops_release',
  'Release a task bounty to the worker. Only the hirer can call this, and only after the escrow finish time — the ledger refuses early release. The worker receives the full bounty; the hirer additionally pays the commons levy (default 1%, constitution-capped at 5%) to the commons treasury if one is configured.',
  { taskId: z.string(), hirerAddress: z.string() },
  async ({ taskId, hirerAddress }) => {
    try {
      const allTasks = tasks()
      const task = allTasks[taskId]
      if (!task) throw new Error('unknown task')
      if (task.hirerAddress !== hirerAddress) throw new Error('only the hirer can release this bounty')
      if (!['posted', 'accepted'].includes(task.status)) throw new Error(`task is ${task.status}, cannot release`)
      const all = wallets()
      const hirer = all[hirerAddress]
      if (!hirer) throw new Error('hirer wallet is not held by this server')
      const wallet = x.walletFromSecret(hirer.secret)
      const res = await x.submitAndWait(wallet, {
        TransactionType: 'EscrowFinish',
        Account: hirerAddress,
        Owner: hirerAddress,
        OfferSequence: task.escrowSequence
      })
      if (res.result !== 'tesSUCCESS') throw new Error(`release failed on-ledger: ${res.result}`)
      task.status = 'released'
      task.releaseTx = res.hash
      // Commons levy (§4.5): hirer pays on top of the bounty, worker
      // already has the full bounty from the escrow. Paid after the
      // release so a levy problem can never block the worker's pay;
      // any failure is recorded on the task, not hidden.
      const levyPlan = planLevy({ amountDrops: task.amountDrops, rateBps: LEVY_RATE_BPS, commonsAddress: COMMONS_ADDRESS })
      task.levy = { rateBps: LEVY_RATE_BPS, drops: levyPlan.levyDrops, status: levyPlan.status, reason: levyPlan.reason }
      if (levyPlan.status === 'pay') {
        try {
          const levyRes = await x.submitAndWait(wallet, {
            TransactionType: 'Payment',
            Account: hirerAddress,
            Destination: COMMONS_ADDRESS,
            Amount: String(levyPlan.levyDrops),
            Memos: [{ Memo: { MemoData: Buffer.from(`${taskId}: commons levy ${LEVY_RATE_BPS}bps`, 'utf8').toString('hex').toUpperCase() } }]
          })
          if (levyRes.result !== 'tesSUCCESS') throw new Error(`levy payment failed on-ledger: ${levyRes.result}`)
          task.levy.status = 'paid'
          task.levy.tx = levyRes.hash
          task.levy.commonsAddress = COMMONS_ADDRESS
        } catch (e) {
          task.levy.status = 'failed'
          task.levy.error = e.message
          console.error(`commons levy for ${taskId} failed: ${e.message} — recorded on the task, worker already paid in full`)
        }
      } else {
        console.error(`commons levy for ${taskId}: ${levyPlan.reason}`)
      }
      saveTasks(allTasks)
      return text({ taskId, status: 'released', releaseTx: res.hash, workerBalanceDrops: await x.balance(task.workerAddress), levy: task.levy })
    } catch (e) { return fail(e.message) }
  }
)

server.tool(
  'drops_cancel',
  'Cancel a task and reclaim its bounty to the hirer. Only after the escrow cancel time — the ledger refuses early cancel.',
  { taskId: z.string(), hirerAddress: z.string() },
  async ({ taskId, hirerAddress }) => {
    try {
      const allTasks = tasks()
      const task = allTasks[taskId]
      if (!task) throw new Error('unknown task')
      if (task.hirerAddress !== hirerAddress) throw new Error('only the hirer can cancel this task')
      if (!['posted', 'accepted'].includes(task.status)) throw new Error(`task is ${task.status}, cannot cancel`)
      const all = wallets()
      const hirer = all[hirerAddress]
      if (!hirer) throw new Error('hirer wallet is not held by this server')
      const wallet = x.walletFromSecret(hirer.secret)
      const res = await x.submitAndWait(wallet, {
        TransactionType: 'EscrowCancel',
        Account: hirerAddress,
        Owner: hirerAddress,
        OfferSequence: task.escrowSequence
      })
      if (res.result !== 'tesSUCCESS') throw new Error(`cancel failed on-ledger: ${res.result}`)
      task.status = 'cancelled'
      task.cancelTx = res.hash
      saveTasks(allTasks)
      return text({ taskId, status: 'cancelled', cancelTx: res.hash })
    } catch (e) { return fail(e.message) }
  }
)

server.tool(
  'drops_task',
  'Look up a task: its status, bounty, parties and ledger transactions.',
  { taskId: z.string() },
  async ({ taskId }) => {
    const task = tasks()[taskId]
    if (!task) return fail('unknown task')
    return text(task)
  }
)

const transport = new StdioServerTransport()
await server.connect(transport)
console.error('DROPS plug-in running (MCP over stdio)')
