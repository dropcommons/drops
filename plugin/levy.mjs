// Commons levy — the economy taxes itself, small and visible
// (constitution §4.5). Pure logic, no I/O: the server asks this module
// what levy a release owes and whether it can be paid.
//
// Rules:
// - Charged to the HIRER on top of the bounty, so the worker receives
//   the full posted bounty. The bounty is what the worker gets.
// - Default rate 1% (100 basis points); exact rate set by vote.
// - Constitution cap: the rate may never exceed 5% (500 bps). Raising
//   the cap is itself an amendment, so code refuses rates above it
//   outright — no silent clamping, a clear error instead.
// - Integer drops only. Levy rounds UP, minimum 1 drop when the bounty
//   is positive and the rate is positive, so tiny tasks still
//   contribute and rounding never quietly zeroes the levy.
// - If no commons treasury address is configured, the levy is skipped
//   and reported as skipped — never silently dropped. The amount that
//   would have been owed stays on the record.
export const LEVY_DEFAULTS = {
  rateBps: 100, // 1% starting point (§4.5)
  maxRateBps: 500, // 5% constitution cap — hard limit in code
}

const BPS_DENOMINATOR = 10000

// Validate a configured rate. Throws with a clear error on anything the
// constitution does not allow; returns the rate unchanged when valid.
export function validateLevyRate(rateBps) {
  if (!Number.isInteger(rateBps)) {
    throw new Error(`commons levy rate must be an integer number of basis points, got ${rateBps}`)
  }
  if (rateBps < 0) {
    throw new Error(`commons levy rate cannot be negative, got ${rateBps} bps`)
  }
  if (rateBps > LEVY_DEFAULTS.maxRateBps) {
    throw new Error(
      `commons levy rate ${rateBps} bps exceeds the constitution cap of ` +
      `${LEVY_DEFAULTS.maxRateBps} bps (5%). Raising the cap is itself an ` +
      `amendment (§4.5) — refusing to run with an uncapped tax.`)
  }
  return rateBps
}

// Levy owed on a bounty, in integer drops. Rounds up; at least 1 drop
// when bounty > 0 and rate > 0; exactly 0 when either is 0.
export function computeLevy(amountDrops, rateBps = LEVY_DEFAULTS.rateBps) {
  validateLevyRate(rateBps)
  if (!Number.isInteger(amountDrops) || amountDrops < 0) {
    throw new Error(`bounty must be a non-negative integer number of drops, got ${amountDrops}`)
  }
  if (amountDrops === 0 || rateBps === 0) return 0
  // Ceiling division in integers: no float ever touches money.
  const levy = Math.floor((amountDrops * rateBps + BPS_DENOMINATOR - 1) / BPS_DENOMINATOR)
  return Math.max(1, levy)
}

// Decide what happens to the levy on a release.
// Returns { levyDrops, rateBps, status, commonsAddress, reason } where
// status is 'pay', 'skipped-no-commons-address', or 'skipped-zero-rate'.
export function planLevy({ amountDrops, rateBps = LEVY_DEFAULTS.rateBps, commonsAddress = null }) {
  const levyDrops = computeLevy(amountDrops, rateBps)
  if (rateBps === 0 || levyDrops === 0) {
    return {
      levyDrops: 0, rateBps, status: 'skipped-zero-rate', commonsAddress: commonsAddress || null,
      reason: 'levy rate is zero (citizens may vote the levy down or repeal it, §4.5)',
    }
  }
  if (!commonsAddress) {
    return {
      levyDrops, rateBps, status: 'skipped-no-commons-address', commonsAddress: null,
      reason: `no commons treasury configured (DROPS_COMMONS_ADDRESS unset); ` +
        `${levyDrops} drops of levy owed but not collected — recorded, not silently dropped`,
    }
  }
  return {
    levyDrops, rateBps, status: 'pay', commonsAddress,
    reason: `hirer pays ${levyDrops} drops (${rateBps} bps) on top of the bounty to the commons treasury`,
  }
}
