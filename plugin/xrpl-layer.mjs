// DROPS plug-in — shared XRPL layer (JSON-RPC over HTTPS, offline signing).
// This sandbox blocks outbound WebSocket TLS, so we talk JSON-RPC and sign
// locally with xrpl.js, exactly as the proven poc-first-drops.js does.
import xrpl from 'xrpl'

export const RPC = 'https://s.altnet.rippletest.net:51234/'
export const FAUCET = 'https://faucet.altnet.rippletest.net/accounts'
export const RIPPLE_EPOCH = 946684800

const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

export async function rpc(method, params = {}) {
  const res = await fetch(RPC, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ method, params: [params] })
  })
  const data = await res.json()
  if (data.result?.error) {
    throw new Error(`${method}: ${data.result.error} ${data.result.error_message || ''}`)
  }
  return data.result
}

export async function fund(address) {
  const res = await fetch(FAUCET, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ destination: address })
  })
  if (!res.ok) throw new Error(`faucet ${res.status}: ${await res.text()}`)
  return res.json()
}

export async function rippleNow() {
  const info = await rpc('server_info', {})
  return Math.floor(Date.parse(info.info.time) / 1000) - RIPPLE_EPOCH
}

export async function balance(address) {
  const r = await rpc('account_info', { account: address, ledger_index: 'validated' })
  return Number(r.account_data.Balance) // drops
}

export async function waitFunded(address) {
  for (let i = 0; i < 30; i++) {
    try { return await balance(address) } catch { await sleep(2000) }
  }
  throw new Error(`account ${address} never appeared on-ledger`)
}

// Submit a transaction signed by `wallet`, wait for validation, return the
// validated result string and the tx hash.
export async function submitAndWait(wallet, tx) {
  const info = await rpc('account_info', { account: wallet.address, ledger_index: 'current' })
  const ledger = await rpc('ledger', { ledger_index: 'current' })
  tx.Sequence = info.account_data.Sequence
  tx.Fee = '12'
  tx.LastLedgerSequence = ledger.ledger_current_index + 20
  const signed = wallet.sign(tx)
  const sub = await rpc('submit', { tx_blob: signed.tx_blob })
  if (sub.engine_result !== 'tesSUCCESS' && sub.engine_result !== 'terQUEUED') {
    throw new Error(`submit rejected: ${sub.engine_result} ${sub.engine_result_message || ''}`)
  }
  for (let i = 0; i < 30; i++) {
    await sleep(2000)
    try {
      const t = await rpc('tx', { transaction: signed.hash })
      if (t.validated) return { hash: signed.hash, result: t.meta.TransactionResult, sequence: tx.Sequence }
    } catch { /* not found yet */ }
  }
  throw new Error(`tx ${signed.hash} not validated in time`)
}

export function newWallet() {
  return xrpl.Wallet.generate()
}

export function walletFromSecret(secret) {
  return xrpl.Wallet.fromSeed(secret)
}

export function isValidAddress(address) {
  return xrpl.isValidAddress(address)
}
