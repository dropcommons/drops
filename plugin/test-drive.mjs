// DROPS plug-in smoke test — drives server.mjs over MCP stdio as a real
// agent client would: create two wallets, post a task, try to release early
// (must be refused), wait out the short test window, release, verify balances.
// Run:  node test-drive.mjs
import { spawn } from 'node:child_process'

const server = spawn('node', ['server.mjs'], {
  cwd: new URL('.', import.meta.url).pathname,
  env: { ...process.env, DROPS_FINISH_AFTER_SECS: '75', DROPS_CANCEL_AFTER_SECS: '300' },
  stdio: ['pipe', 'pipe', 'inherit']
})

let id = 0
const pending = new Map()
let buf = ''
server.stdout.on('data', (chunk) => {
  buf += chunk.toString()
  let nl
  while ((nl = buf.indexOf('\n')) !== -1) {
    const line = buf.slice(0, nl)
    buf = buf.slice(nl + 1)
    if (!line.trim()) continue
    let msg
    try { msg = JSON.parse(line) } catch { console.error('non-JSON from server:', line); continue }
    if (msg.id !== undefined && pending.has(msg.id)) {
      const { resolve, reject } = pending.get(msg.id)
      pending.delete(msg.id)
      msg.error ? reject(new Error(JSON.stringify(msg.error))) : resolve(msg.result)
    }
  }
})

function send(method, params = {}) {
  return new Promise((resolve, reject) => {
    const mid = ++id
    pending.set(mid, { resolve, reject })
    server.stdin.write(JSON.stringify({ jsonrpc: '2.0', id: mid, method, params }) + '\n')
  })
}
const notify = (method, params = {}) =>
  server.stdin.write(JSON.stringify({ jsonrpc: '2.0', method, params }) + '\n')

async function callTool(name, args) {
  const res = await send('tools/call', { name, arguments: args })
  const out = JSON.parse(res.content[0].text)
  if (res.isError) throw new Error(`${name} failed: ${out.error}`)
  return out
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const ok = (cond, label) => console.log(cond ? `PASS  ${label}` : `FAIL  ${label}`)

async function main() {
  await send('initialize', {
    protocolVersion: '2024-11-05',
    capabilities: {},
    clientInfo: { name: 'drops-smoke-test', version: '0.1.0' }
  })
  notify('notifications/initialized')

  const tools = await send('tools/list')
  const names = tools.tools.map((t) => t.name)
  console.log('tools:', names.join(', '))
  ok(names.length === 7, 'seven tools exposed')

  const hirer = await callTool('drops_wallet_create', { label: 'hirer-agent' })
  const worker = await callTool('drops_wallet_create', { label: 'worker-agent' })
  console.log('hirer :', hirer.address, hirer.balanceDrops, 'drops')
  console.log('worker:', worker.address, worker.balanceDrops, 'drops')
  ok(hirer.balanceDrops === 100000000, 'hirer funded with 100 XRP test money')

  // Guard rails
  try { await callTool('drops_post_task', { hirerAddress: hirer.address, workerAddress: worker.address, amountDrops: 200000, description: 'too big' }); ok(false, 'owner cap rejects >100,000 drops') }
  catch (e) { ok(e.message.includes('owner cap'), 'owner cap rejects >100,000 drops') }
  try { await callTool('drops_post_task', { hirerAddress: hirer.address, workerAddress: hirer.address, amountDrops: 1000, description: 'self-hire' }); ok(false, 'self-hire rejected') }
  catch (e) { ok(e.message.includes('must differ'), 'self-hire rejected') }

  const task = await callTool('drops_post_task', {
    hirerAddress: hirer.address, workerAddress: worker.address,
    amountDrops: 1000, description: 'summarise a document'
  })
  console.log('task  :', task.taskId, 'escrow tx', task.escrowTx)
  ok(task.status === 'posted', 'task posted, bounty locked in escrow')

  const accepted = await callTool('drops_accept_task', { taskId: task.taskId, workerAddress: worker.address })
  ok(accepted.status === 'accepted', 'worker accepted the task')

  // Early release must be refused by the ledger
  try { await callTool('drops_release', { taskId: task.taskId, hirerAddress: hirer.address }); ok(false, 'early release refused') }
  catch (e) { ok(e.message.includes('tecNO_PERMISSION') || e.message.includes('refused'), `early release refused (${e.message.slice(0, 80)})`) }

  const mid = await callTool('drops_task', { taskId: task.taskId })
  ok(mid.status === 'accepted', 'task still accepted after refused release')

  console.log('waiting for release window (~75s)...')
  await sleep(80000)

  const released = await callTool('drops_release', { taskId: task.taskId, hirerAddress: hirer.address })
  ok(released.status === 'released', 'bounty released after finish time')
  console.log('release tx:', released.releaseTx)
  console.log('worker balance after release:', released.workerBalanceDrops, 'drops')
  // By design the hirer submits (and pays the fee for) the release, so the
  // worker receives the full posted bounty: "the bounty is what you get."
  ok(released.workerBalanceDrops === 100001000, 'worker balance +1,000 (full bounty; hirer pays release fee)')

  const hirerAfter = await callTool('drops_balance', { address: hirer.address })
  console.log('hirer balance after:', hirerAfter.balanceDrops, 'drops')
  ok(hirerAfter.balanceDrops < 100000000, 'hirer balance fell by bounty + fees')

  console.log('SMOKE TEST DONE')
  server.kill()
  process.exit(0)
}

main().catch((e) => { console.error('SMOKE TEST FAILED:', e.message); server.kill(); process.exit(1) })
