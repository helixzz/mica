import { screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'

import { api } from '@/api'
import { renderWithProviders } from '@/test/utils'

import SupplierScorecardPanel from './SupplierScorecardPanel'

describe('SupplierScorecardPanel', () => {
  it('renders cleanly when avg_delivery_days, on_time_rate, or score are null', async () => {
    vi.spyOn(api, 'getInsightsSupplierScorecard').mockResolvedValueOnce([
      {
        supplier_id: 'sup-1',
        supplier_name: 'ACME Cloud Co',
        total_orders: 3,
        total_amount: 120000,
        on_time_rate: null as unknown as number,
        avg_delivery_days: null as unknown as number,
        price_stability: 0,
        score: null as unknown as number,
      },
      {
        supplier_id: 'sup-2',
        supplier_name: 'ACME Hardware Co',
        total_orders: 5,
        total_amount: 500000,
        on_time_rate: 88.6,
        avg_delivery_days: 4.25,
        price_stability: 0,
        score: 82.4,
      },
    ])

    renderWithProviders(<SupplierScorecardPanel />)

    expect(await screen.findByText('ACME Cloud Co')).toBeInTheDocument()
    expect(screen.getByText('ACME Hardware Co')).toBeInTheDocument()
    expect(screen.getByText('4.3d')).toBeInTheDocument()
  })
})
