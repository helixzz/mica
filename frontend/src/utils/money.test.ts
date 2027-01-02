import { describe, expect, it } from 'vitest'

import { fromUnits, splitByPercent, toUnits } from './money'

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
})
