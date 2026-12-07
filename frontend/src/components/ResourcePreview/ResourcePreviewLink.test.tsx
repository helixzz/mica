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
    // PO confirmed (awaiting shipment) must render warning state, not green success.
    const poStatusEl = screen.getByText('confirmed')
    expect(poStatusEl.className).toContain('tag-state--warning')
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

  it('renders primary list links as in-tab SPA links while still supporting hover preview', async () => {
    const getSpy = vi.spyOn(client, 'get').mockResolvedValueOnce({
      data: {
        entity_type: 'contract',
        id: 'c-99',
        code: 'ACME-2026-099',
        title: 'Primary List Hover Contract',
        status: 'active',
        href: '/contracts/c-99',
        currency: 'CNY',
        total_amount: '88000',
      },
    } as never)

    renderWithProviders(
      <ResourcePreviewLink type="contract" variant="primary" id="c-99" label="ACME-2026-099" />,
    )

    const link = screen.getByRole('link', { name: /ACME-2026-099/ })
    expect(link).toHaveAttribute('href', '/contracts/c-99')
    expect(link).not.toHaveAttribute('target', '_blank')

    fireEvent.mouseEnter(link)
    expect(await screen.findByText('Primary List Hover Contract')).toBeInTheDocument()
    expect(getSpy).toHaveBeenCalledWith('/preview/contract/c-99')
  })

  it('uses initialData without issuing any API request', async () => {
    const getSpy = vi.spyOn(client, 'get')
    renderWithProviders(
      <ResourcePreviewLink
        type="contract"
        id="c-1"
        label="ACME-2026-001"
        initialData={{
          entity_type: 'contract',
          id: 'c-1',
          code: 'ACME-2026-001',
          title: 'Preloaded Contract Title',
          status: 'active',
          href: '/contracts/c-1',
          currency: 'CNY',
          total_amount: '100000',
        }}
      />,
    )

    fireEvent.mouseEnter(screen.getByRole('link', { name: /ACME-2026-001/ }))
    expect(await screen.findByText('Preloaded Contract Title')).toBeInTheDocument()
    expect(getSpy).not.toHaveBeenCalled()
  })
})
