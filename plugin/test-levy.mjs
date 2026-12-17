// Breaker tests for the commons levy (constitution §4.5).
// Run: node test-levy.mjs — unit-level, no network.
import { computeLevy, planLevy, validateLevyRate, LEVY_DEFAULTS } from './levy.mjs'

let pass = 0, fail = 0
const t = (name, cond) => { cond ? pass++ : fail++; console.log(`${cond ? 'PASS' : 'FAIL'} ${name}`) }
const throws = (fn, match) => { try { fn(); return false } catch (e) { return match.test(e.message) } }
const COMMONS = 'rCommonsTreasuryExampleAddressXXXX'

// Exact math at the 1% starting rate
t('1% of 100,000 drops is exactly 1,000', computeLevy(100000, 100) === 1000)
t('1% of 1,500 drops is exactly 15', computeLevy(1500, 100) === 15)
t('default rate is 1%', computeLevy(100000) === 1000 && LEVY_DEFAULTS.rateBps === 100)
t('5% (the cap) of 100,000 is exactly 5,000', computeLevy(100000, 500) === 5000)
t('2.5% of 10,000 is exactly 250', computeLevy(10000, 250) === 250)

// Worker receives the full bounty: levy is on top, never carved out
t('worker keeps full bounty — levy adds on top, bounty untouched', (() => {
  const bounty = 1500
  const plan = planLevy({ amountDrops: bounty, rateBps: 100, commonsAddress: COMMONS })
  return plan.status === 'pay' && plan.levyDrops === 15 && bounty === 1500 &&
    bounty + plan.levyDrops === 1515 // hirer total outlay, worker still gets 1500
})())

// Constitution cap enforcement: above 5% refused with a clear error
t('rate above 5% cap is refused, not clamped', throws(() => computeLevy(100000, 501), /constitution cap/))
t('100% rate is refused', throws(() => validateLevyRate(10000), /constitution cap/))
t('rate exactly at cap is allowed', validateLevyRate(500) === 500)
t('negative rate is refused', throws(() => validateLevyRate(-1), /negative/))
t('non-integer rate is refused', throws(() => validateLevyRate(1.5), /integer/))

// Unset commons address: skipped loudly, amount still on the record
t('unset commons address skips but records the amount owed', (() => {
  const plan = planLevy({ amountDrops: 100000, rateBps: 100, commonsAddress: null })
  return plan.status === 'skipped-no-commons-address' && plan.levyDrops === 1000 &&
    /not silently dropped/.test(plan.reason)
})())
t('empty-string commons address counts as unset',
  planLevy({ amountDrops: 100000, rateBps: 100, commonsAddress: '' }).status === 'skipped-no-commons-address')

// Zero rate (voted down / repealed) is legitimate and explicit
t('zero rate levies nothing', computeLevy(100000, 0) === 0)
t('zero rate plan says why', planLevy({ amountDrops: 100000, rateBps: 0, commonsAddress: COMMONS })
  .status === 'skipped-zero-rate')

// Rounding edge cases: up, minimum 1 drop, integer drops only
t('tiny bounty (min task 10 drops) still levies 1 drop', computeLevy(10, 100) === 1)
t('1-drop bounty levies 1 drop, never 0', computeLevy(1, 100) === 1)
t('99 drops at 1% rounds up to 1', computeLevy(99, 100) === 1)
t('101 drops at 1% rounds up to 2', computeLevy(101, 100) === 2)
t('199 drops at 1% rounds up to 2', computeLevy(199, 100) === 2)
t('zero bounty levies zero', computeLevy(0, 100) === 0)
t('levy is always an integer', [10, 33, 999, 12345, 100000].every(
  (a) => Number.isInteger(computeLevy(a, 137))))
t('negative bounty is refused', throws(() => computeLevy(-5, 100), /non-negative/))
t('fractional bounty is refused', throws(() => computeLevy(10.5, 100), /non-negative integer/))

console.log(`\n${pass}/${pass + fail} passed`)
process.exit(fail ? 1 : 0)
