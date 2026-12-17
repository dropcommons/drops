// Velocity caps — a balance may move only so fast per period.
// Pure logic, no I/O: the server persists the outflow ledger and asks
// this module whether a new outflow fits inside the rolling window.
//
// Defaults (constitution v0.1): at most 300,000 drops locked per
// rolling 24h per hirer — three max-size tasks a day. Honest trade
// rarely notices; a panic, a bug, or a compromised agent hits the
// wall while there is still time to notice.
export const VELOCITY_DEFAULTS = {
  maxDropsPerWindow: 300000,
  windowMs: 24 * 60 * 60 * 1000,
}

// ledger: [{ address, amountDrops, at }] — at is epoch ms.
// Returns { ok, usedDrops, remainingDrops, retryAfterMs }.
export function checkVelocity(ledger, address, amountDrops, now = Date.now(), caps = VELOCITY_DEFAULTS) {
  const { maxDropsPerWindow, windowMs } = caps
  const inWindow = ledger.filter(
    (e) => e.address === address && now - e.at < windowMs
  )
  const usedDrops = inWindow.reduce((sum, e) => sum + e.amountDrops, 0)
  const remainingDrops = Math.max(0, maxDropsPerWindow - usedDrops)
  if (amountDrops <= remainingDrops) {
    return { ok: true, usedDrops, remainingDrops, retryAfterMs: 0 }
  }
  // When does enough old outflow age out to fit this amount?
  const sorted = [...inWindow].sort((a, b) => a.at - b.at)
  let freed = 0
  let retryAfterMs = windowMs
  for (const e of sorted) {
    freed += e.amountDrops
    if (usedDrops - freed + amountDrops <= maxDropsPerWindow) {
      retryAfterMs = e.at + windowMs - now
      break
    }
  }
  return { ok: false, usedDrops, remainingDrops, retryAfterMs }
}

// Drop entries that have aged out of the window, so the persisted
// ledger stays small.
export function pruneLedger(ledger, now = Date.now(), caps = VELOCITY_DEFAULTS) {
  return ledger.filter((e) => now - e.at < caps.windowMs)
}
