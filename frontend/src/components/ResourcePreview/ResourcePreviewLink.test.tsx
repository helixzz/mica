import { fireEvent, screen } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { client } from '@/api/client'
import { clearPreviewCache } from '@/api/preview'
import { renderWithProviders } from '@/test/utils'

import { ResourcePreviewLink } from './ResourcePreviewLink'

describe('ResourcePreviewLink', () => {
  beforeEach(() => {
    clearPreviewCache()
    vi.restoreAllMocks()
  })

  it('fetches preview on hover, caches it, and renders new-tab detail links', async () => {
    const getSpy = vi.spyOn(client, 'get').mockResolvedValueOnce({
      data: {
        entity_type: 'po',
        id: 'po-1',
        code: 'PO-2026-0088',
        title: 'Compute Cluster Expansion',
        status: 'confirmed',
        href: '/purchase-orders/po-1',
        currency: 'CNY',
        total_amount: '500000',
        amount_paid: '250000',
        qty_received: '2',
        qty_ordered: '4',
        supplier_name: 'Acme Supplier',
        company_name: 'Example Co.',
        contract_id: 'c-1',
        contract_number: 'ACME-2026-001',
        pr_id: 'pr-1',
        pr_number: 'PR-2026-0042',
      },
    } as never)

    renderWithProviders(<ResourcePreviewLink type="po" id="po-1" label="PO-2026-0088" />)

    const trigger = screen.getByRole('link', { name: /PO-2026-0088/ })
    expect(trigger).toHaveAttribute('href', '/purchase-orders/po-1')
    expect(trigger).toHaveAttribute('target', '_blank')
    expect(getSpy).not.toHaveBeenCalled()

    fireEvent.mouseEnter(trigger)
    expect(await screen.findByText('Compute Cluster Expansion')).toBeInTheDocument()
    expect(screen.getByText('Acme Supplier')).toBeInTheDocument()
    expect(getSpy).toHaveBeenCalledTimes(1)
    expect(getSpy).toHaveBeenCalledWith('/preview/po/po-1')

    const openPoBtn = screen.getByRole('link', { name: /preview\.open_po/ })
    expect(openPoBtn).toHaveAttribute('href', '/purchase-orders/po-1')
    expect(openPoBtn).toHaveAttribute('target', '_blank')

    const openContractBtn = screen.getByRole('link', { name: /preview\.open_contract/ })
    expect(openContractBtn).toHaveAttribute('href', '/contracts/c-1')
    expect(openContractBtn).toHaveAttribute('target', '_blank')
  })

  it('degrades gracefully when preview API fails', async () => {
    vi.spyOn(client, 'get').mockRejectedValueOnce(new Error('403'))

    renderWithProviders(<ResourcePreviewLink type="pr" id="pr-9" label="PR-2026-0009" />)

    fireEvent.mouseEnter(screen.getByRole('link', { name: /PR-2026-0009/ }))
    expect(await screen.findByText('preview.unavailable')).toBeInTheDocument()
    const fallbackBtn = screen.getByRole('link', { name: /preview\.open_pr/ })
    expect(fallbackBtn).toHaveAttribute('href', '/purchase-requisitions/pr-9')
  })
})
