/**
 * Exact decimal arithmetic for amounts, in units of 0.0001: what the database keeps
 * (NUMERIC(18,4)). Binary floats cannot represent most cents.
 */
const SCALE = 4
const UNIT = 10n ** BigInt(SCALE)
export const CENT = UNIT / 100n

/** Parse "1,234.50" or a number. Null when it is not a plain amount of 4 decimals at most. */
export function toUnits(value: string | number | null | undefined): bigint | null {
  if (value === null || value === undefined) return null
  const match = String(value)
    .replace(/[,，\s¥￥]/g, '')
    .match(/^(-?)(\d+)(?:\.(\d*))?$/)
  if (!match) return null
  const [, sign, whole, fraction = ''] = match
  if (/[1-9]/.test(fraction.slice(SCALE))) return null
  const units = BigInt(whole) * UNIT + BigInt(fraction.slice(0, SCALE).padEnd(SCALE, '0'))
  return sign ? -units : units
}

/** Decimal string with 2 decimals, or as many as the amount needs. */
export function fromUnits(units: bigint): string {
  const digits = (units < 0n ? -units : units).toString().padStart(SCALE + 1, '0')
  const fraction = digits.slice(-SCALE).replace(/0{1,2}$/, '')
  return `${units < 0n ? '-' : ''}${digits.slice(0, -SCALE)}.${fraction}`
}

export const isWholeCents = (units: bigint): boolean => units % CENT === 0n

/** Split by percentages, to the cent. The last part takes the rest, so the sum is exact. */
export function splitByPercent(total: bigint, percents: number[]): bigint[] {
  const parts = percents
    .slice(0, -1)
    .map((percent) => ((total * BigInt(percent) + 50n * CENT) / (100n * CENT)) * CENT)
  return [...parts, parts.reduce((rest, part) => rest - part, total)]
}

const trimZeros = (decimal: string): string => decimal.replace(/\.?0+$/, '')

/** Quantity as a decimal string, without trailing zeros. */
export const fromQtyUnits = (units: bigint): string => trimZeros(fromUnits(units))

const PRICE_SCALE = 12n

/**
 * The unit price that multiplies back to exactly this subtotal. The backend rounds
 * qty * price to 4 decimals, so 12 decimals are enough for any quantity below 10^8
 * although most divisions never end.
 */
export function unitPriceFor(subtotal: bigint, qty: bigint): string {
  const scaled = (subtotal * 10n ** PRICE_SCALE + qty / 2n) / qty
  const digits = scaled.toString().padStart(Number(PRICE_SCALE) + 1, '0')
  return trimZeros(`${digits.slice(0, -Number(PRICE_SCALE))}.${digits.slice(-Number(PRICE_SCALE))}`)
}
