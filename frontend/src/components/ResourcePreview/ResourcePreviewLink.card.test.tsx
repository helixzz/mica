import { act, fireEvent, screen, waitFor } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { client } from '@/api/client'
import { clearPreviewCache, type PreviewEntityType, type ResourcePreview } from '@/api/preview'
import { renderWithProviders } from '@/test/utils'

import { ResourcePreviewLink } from './ResourcePreviewLink'

function data(entity_type: PreviewEntityType, patch: Partial<ResourcePreview>): ResourcePreview {
  return {
    entity_type,
    id: 'x-1',
    code: 'CODE-1',
    title: 'ACME title',
    status: 'active',
    href: `/somewhere/x-1`,
    currency: 'CNY',
    ...patch,
  }
}

async function openCard(preview: ResourcePreview) {
  renderWithProviders(
    <ResourcePreviewLink type={preview.entity_type} id="x-1" label="LINK" initialData={preview} />,
  )
  fireEvent.mouseEnter(screen.getByRole('link', { name: /LINK/ }))
  await screen.findByText('ACME title')
}

/** The value printed beside a caption of the card. */
const valueOf = (caption: string) => screen.getByText(caption).parentElement!

beforeEach(() => {
  clearPreviewCache()
  vi.restoreAllMocks()
})

describe('ResourcePreviewLink card', () => {
  it('shows how much of an order is paid, invoiced and received', async () => {
    await openCard(
      data('po', {
        total_amount: '9000',
        amount_paid: '3000',
        amount_invoiced: '4500.5',
        qty_received: '2',
        qty_ordered: '4',
        pr_id: 'pr-1',
        pr_number: 'PR-2026-0001',
      }),
    )

    expect(valueOf('field.total_amount')).toHaveTextContent('¥9,000.00')
    expect(valueOf('preview.paid_amount')).toHaveTextContent('¥3,000.00')
    expect(screen.getByText('¥4,500.50')).toBeInTheDocument()
    expect(screen.getByRole('progressbar')).toHaveAttribute('aria-valuenow', '33')
    expect(valueOf('preview.receipt_progress')).toHaveTextContent('2 / 4')
    expect(screen.getByRole('link', { name: /preview\.open_pr/ })).toHaveAttribute(
      'href',
      '/purchase-requisitions/pr-1',
    )
  })

  it('stops the bar at 100% for an overpaid contract but keeps the real figure', async () => {
    await openCard(
      data('contract', { total_amount: '100', amount_paid: '150', po_id: 'po-1', po_number: 'PO-1' }),
    )

    expect(screen.getByRole('progressbar')).toHaveAttribute('aria-valuenow', '100')
    expect(valueOf('preview.paid_amount')).toHaveTextContent('¥150.00')
    expect(screen.getByRole('link', { name: /preview\.open_po/ })).toHaveAttribute(
      'href',
      '/purchase-orders/po-1',
    )
  })

  it('shows the tax on an invoice', async () => {
    await openCard(
      data('invoice', {
        total_amount: '113',
        tax_amount: '13',
        amount_paid: '113',
        invoice_date: '2026-04-03',
      }),
    )
    expect(valueOf('preview.tax_amount')).toHaveTextContent('¥13.00')
    expect(valueOf('preview.invoice_date')).toHaveTextContent('2026-04-03')
    // Paid progress belongs to orders and contracts only.
    expect(screen.queryByRole('progressbar')).not.toBeInTheDocument()
  })

  it('shows bank account and invoice habit of a supplier', async () => {
    await openCard(
      data('supplier', {
        payee_bank: 'Example Bank',
        payee_bank_account: '0000111122',
        default_invoice_timing: 'prepaid',
      }),
    )
    expect(valueOf('preview.bank')).toHaveTextContent('Example Bank')
    expect(valueOf('preview.bank_account')).toHaveTextContent('0000111122')
    expect(valueOf('preview.invoice_timing')).toHaveTextContent('preview.timing_prepaid')
  })

  it('lists what a shipment brought against what was sent, and leads to its order', async () => {
    await openCard(
      data('shipment', {
        po_id: 'po-1',
        contract_id: 'c-1',
        carrier: 'ACME Express',
        shipment_items: [{ item_name: 'Server', qty_shipped: '10', qty_received: '7' }],
      }),
    )

    expect(valueOf('Server')).toHaveTextContent('7 / 10')
    expect(screen.getByRole('link', { name: /preview\.open_po/ })).toHaveAttribute(
      'href',
      '/purchase-orders/po-1',
    )
    expect(screen.getByRole('link', { name: /preview\.open_contract/ })).toHaveAttribute(
      'href',
      '/contracts/c-1',
    )
    expect(screen.queryByRole('link', { name: /preview\.open_shipment/ })).not.toBeInTheDocument()
  })

  it('keeps a pinned card open until Escape', async () => {
    await openCard(data('po', {}))
    const link = screen.getByRole('link', { name: /LINK/ })
    const isOpen = () => link.classList.contains('ant-popover-open')

    fireEvent.click(screen.getByRole('button', { name: /固定对照|preview\.pin/ }))
    fireEvent.mouseLeave(link)
    // longer than the 150 ms after which an unpinned card closes
    await act(() => new Promise((resolve) => setTimeout(resolve, 250)))
    expect(isOpen()).toBe(true)

    fireEvent.keyDown(window, { key: 'Escape' })
    await waitFor(() => expect(isOpen()).toBe(false))
  })

  it('copies the code of the record', async () => {
    const writeText = vi.fn(async () => {})
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText } })
    await openCard(data('po', { code: 'PO-2026-0001' }))

    fireEvent.click(screen.getByRole('button', { name: /^(复制|common\.copy)$/ }))

    expect(writeText).toHaveBeenCalledWith('PO-2026-0001')
    expect(await screen.findByRole('img', { name: 'check' })).toBeInTheDocument()
  })

  it('loads again on request after a failure', async () => {
    const get = vi
      .spyOn(client, 'get')
      .mockRejectedValueOnce(new Error('502'))
      .mockResolvedValueOnce({ data: data('pr', { title: 'Loaded now' }) } as never)
    renderWithProviders(<ResourcePreviewLink type="pr" id="pr-1" label="LINK" />)

    fireEvent.mouseEnter(screen.getByRole('link', { name: /LINK/ }))
    fireEvent.click(await screen.findByRole('button', { name: /button\.refresh/ }))

    expect(await screen.findByText('Loaded now')).toBeInTheDocument()
    expect(get).toHaveBeenCalledTimes(2)
  })
})

describe('ResourcePreviewLink without a card', () => {
  it('is plain text when there is nothing to open', () => {
    renderWithProviders(
      <>
        <ResourcePreviewLink type="po" id={null} label="PO-OLD" />
        <ResourcePreviewLink type="po" id={null} />
      </>,
    )

    expect(screen.getByText('PO-OLD')).toBeInTheDocument()
    expect(screen.getByText('—')).toBeInTheDocument()
    expect(screen.queryByRole('link')).not.toBeInTheDocument()
  })

  it('does not load anything on a touch screen, where hover would swallow the tap', async () => {
    const get = vi.spyOn(client, 'get')
    vi.spyOn(window, 'matchMedia').mockImplementation(
      (query) =>
        ({
          matches: query === '(hover: none)',
          media: query,
          addListener: vi.fn(),
          removeListener: vi.fn(),
          addEventListener: vi.fn(),
          removeEventListener: vi.fn(),
        }) as unknown as MediaQueryList,
    )
    renderWithProviders(<ResourcePreviewLink type="supplier" id="sup-1" label="ACME Hosting" />)

    const link = screen.getByRole('link', { name: /ACME Hosting/ })
    fireEvent.mouseEnter(link)
    await act(() => new Promise((resolve) => setTimeout(resolve, 350)))

    expect(link).toHaveAttribute('href', '/suppliers/sup-1')
    expect(get).not.toHaveBeenCalled()
  })
})
