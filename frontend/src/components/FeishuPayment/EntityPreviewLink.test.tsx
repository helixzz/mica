import { fireEvent, screen } from '@testing-library/react'
import { describe, expect, it } from 'vitest'

import { renderWithProviders } from '@/test/utils'

import { EntityPreviewLink } from './EntityPreviewLink'

describe('EntityPreviewLink', () => {
  it('renders a new-tab link and shows contract + PO preview details on hover', async () => {
    renderWithProviders(
      <EntityPreviewLink
        currency="CNY"
        entity={{
          contract_id: 'c-123',
          contract_number: 'ACME-2026-001',
          contract_title: 'GPU Server Purchase Contract',
          contract_status: 'active',
          contract_total: '1000000',
          contract_signed_date: '2026-11-01',
          po_id: 'po-456',
          po_number: 'PO-2026-0088',
          po_amount_paid: '300000',
          po_qty_received: '4',
          po_qty_ordered: '8',
          pr_number: 'PR-2026-0042',
          supplier_name: 'Acme Hardware Ltd.',
          company_name: 'Example Tech Co.',
        }}
      />,
    )

    const trigger = screen.getByRole('link', { name: /ACME-2026-001/ })
    expect(trigger).toHaveAttribute('href', '/contracts/c-123')
    expect(trigger).toHaveAttribute('target', '_blank')

    fireEvent.mouseEnter(trigger)

    expect(await screen.findByText('GPU Server Purchase Contract')).toBeInTheDocument()
    expect(screen.getByText('Acme Hardware Ltd.')).toBeInTheDocument()
    expect(screen.getByText('Example Tech Co.')).toBeInTheDocument()
    expect(screen.getByText('2026-11-01')).toBeInTheDocument()

    const contractBtn = screen.getByRole('link', {
      name: /preview_open_contract|Open Contract|新窗口打开合同/,
    })
    expect(contractBtn).toHaveAttribute('href', '/contracts/c-123')
    expect(contractBtn).toHaveAttribute('target', '_blank')

    const poBtn = screen.getByRole('link', {
      name: /preview_open_po|Open PO|新窗口打开订单/,
    })
    expect(poBtn).toHaveAttribute('href', '/purchase-orders/po-456')
    expect(poBtn).toHaveAttribute('target', '_blank')
  })

  it('falls back to PO link when no contract is attached', () => {
    renderWithProviders(
      <EntityPreviewLink
        currency="CNY"
        entity={{
          po_id: 'po-789',
          po_number: 'PO-2026-0099',
          po_total: '50000',
          po_amount_paid: '0',
        }}
      />,
    )

    const trigger = screen.getByRole('link', { name: /PO-2026-0099/ })
    expect(trigger).toHaveAttribute('href', '/purchase-orders/po-789')
    expect(trigger).toHaveAttribute('target', '_blank')
  })
})
