import { describe, expect, it } from 'vitest'

import { fromUnits, splitByPercent, toUnits, unitPriceFor } from './money'

describe('money', () => {
  it('reads and writes amounts exactly', () => {
    for (const [input, output] of [
      ['1,234.5', '1234.50'],
      ['¥ 0.07', '0.07'],
      [100.01, '100.01'],
      ['99999999999999.9999', '99999999999999.9999'],
      ['12.3450', '12.345'],
      ['-3', '-3.00'],
      ['5.', '5.00'],
      ['1.00000', '1.00'],
    ] as const) {
      expect(fromUnits(toUnits(input)!)).toBe(output)
    }
  })

  it('refuses what is not a plain amount', () => {
    for (const input of [null, undefined, '', '***', '1e3', '1.2.3', '0.00001', NaN]) {
      expect(toUnits(input)).toBeNull()
    }
  })

  it.each([
    ['100.01', [50, 50], ['50.01', '50.00']],
    ['100.01', [30, 70], ['30.00', '70.01']],
    ['0.01', [50, 50], ['0.01', '0.00']],
    ['33.33', [100], ['33.33']],
    ['100.005', [50, 50], ['50.00', '50.005']],
  ])('splits %s by %j without losing a cent', (total, percents, parts) => {
    const result = splitByPercent(toUnits(total)!, percents)

    expect(result.map(fromUnits)).toEqual(parts)
    expect(result.reduce((sum, part) => sum + part, 0n)).toBe(toUnits(total))
  })

  it('finds a unit price that gives the subtotal back exactly', () => {
    expect(unitPriceFor(toUnits('100')!, toUnits('3')!)).toBe('33.333333333333')
    expect(unitPriceFor(toUnits('600')!, toUnits('0.3')!)).toBe('2000')

    for (const subtotal of ['100', '0.01', '10000000.01', '88495.58']) {
      for (const qty of ['3', '0.3', '7', '1.5', '999999.9999', '0.0001']) {
        // What the backend stores: (qty * unit_price) rounded to 4 decimals.
        const [whole, fraction = ''] = unitPriceFor(toUnits(subtotal)!, toUnits(qty)!).split('.')
        const price = BigInt(whole + fraction.padEnd(12, '0'))
        const stored = (price * toUnits(qty)! + 5n * 10n ** 11n) / 10n ** 12n
        expect(fromUnits(stored)).toBe(fromUnits(toUnits(subtotal)!))
      }
    }
  })
})
