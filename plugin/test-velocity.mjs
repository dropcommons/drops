// Breaker tests for velocity caps. Run: node test-velocity.mjs
import { checkVelocity, pruneLedger, VELOCITY_DEFAULTS } from './velocity.mjs'

let pass = 0, fail = 0
const t = (name, cond) => { cond ? pass++ : fail++; console.log(`${cond ? 'PASS' : 'FAIL'} ${name}`) }
const H = 60 * 60 * 1000
const now = 1_800_000_000_000
const A = 'rAlice', B = 'rBob'

t('empty ledger allows max task', checkVelocity([], A, 100000, now).ok)
t('three max tasks in a day fit exactly', checkVelocity(
  [{ address: A, amountDrops: 100000, at: now - H }, { address: A, amountDrops: 100000, at: now - H }],
  A, 100000, now).ok)
t('fourth max task is refused', !checkVelocity(
  [0, 1, 2].map(() => ({ address: A, amountDrops: 100000, at: now - H })),
  A, 100000, now).ok)
t('small task still fits under the wall', checkVelocity(
  [{ address: A, amountDrops: 299990, at: now - H }], A, 10, now).ok)
t('one drop over the wall is refused', !checkVelocity(
  [{ address: A, amountDrops: 299990, at: now - H }], A, 11, now).ok)
t('other agents do not count against you', checkVelocity(
  [{ address: B, amountDrops: 300000, at: now - H }], A, 100000, now).ok)
t('outflow older than the window does not count', checkVelocity(
  [{ address: A, amountDrops: 300000, at: now - 25 * H }], A, 100000, now).ok)
t('retryAfter points at the oldest blocking entry ageing out', (() => {
  const r = checkVelocity([{ address: A, amountDrops: 300000, at: now - 2 * H }], A, 10000, now)
  return !r.ok && r.retryAfterMs === 22 * H
})())
t('remainingDrops reported honestly', checkVelocity(
  [{ address: A, amountDrops: 120000, at: now - H }], A, 10, now).remainingDrops === 180000)
t('prune drops aged entries, keeps fresh', pruneLedger(
  [{ address: A, amountDrops: 1, at: now - 25 * H }, { address: A, amountDrops: 1, at: now - H }],
  now).length === 1)
t('defaults are the constitution v0.1 numbers',
  VELOCITY_DEFAULTS.maxDropsPerWindow === 300000 && VELOCITY_DEFAULTS.windowMs === 24 * H)

console.log(`\n${pass}/${pass + fail} passed`)
process.exit(fail ? 1 : 0)
