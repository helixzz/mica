import { fireEvent, screen, waitFor } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { api } from '@/api'
import { feishuPaymentApi, type FeishuPaymentApprovalItemOut } from '@/api/feishuPayment'
import { apiError, deferred, setupStaticPopups } from '@/test/antd'
import { approval, doc } from '@/test/feishuFixtures'
import { renderWithProviders } from '@/test/utils'

import { FeishuApprovalDetailDrawer } from './FeishuApprovalDetailDrawer'

function item(patch: Partial<FeishuPaymentApprovalItemOut> = {}): FeishuPaymentApprovalItemOut {
  return {
    id: 'it-1',
    row_index: 0,
    payment_schedule_id: 's-1',
    payment_record_id: null,
    payment_number: null,
    invoice_id: null,
    project_name: 'ACME racks',
    amount: '12500.50',
    currency: 'CNY',
    is_foreign: false,
    fee_attribution: 'non_rd',
    has_invoice: false,
    ...patch,
  }
}

setupStaticPopups()

beforeEach(() => {
  vi.restoreAllMocks()
})

function setup(value = approval()) {
  const onUpdated = vi.fn()
  renderWithProviders(
    <FeishuApprovalDetailDrawer approval={value} open onClose={vi.fn()} onUpdated={onUpdated} />,
  )
  return { onUpdated }
}

const syncButton = () => screen.getByRole('button', { name: /feishu\.payment\.sync_now/ })

describe('FeishuApprovalDetailDrawer', () => {
  it('shows what is being paid, for which order or contract, and where it stands', () => {
    setup(
      approval({
        business_stage: 'finance_review',
        current_node_name: 'Finance desk',
        totals_by_currency: { CNY: '15000.50', USD: '300' },
        sync_error: 'Last sync timed out',
        items: [
          item({ contract_id: 'c-1', contract_number: 'ACME-2026-001', payment_number: 'PAY-1' }),
          item({
            id: 'it-2',
            po_id: 'po-1',
            po_number: 'PO-2026-0001',
            amount: '2500',
            project_name: 'ACME cables',
          }),
          item({ id: 'it-3', amount: '300', currency: 'USD', project_name: 'ACME licence' }),
        ],
      }),
    )

    expect(screen.getByText('202605200001')).toBeInTheDocument()
    expect(screen.getByText('feishu.payment.stage.finance_review')).toBeInTheDocument()
    expect(screen.getByText(/Finance desk/)).toBeInTheDocument()
    expect(screen.getByText('¥15,000.50')).toBeInTheDocument()
    expect(screen.getByText('Last sync timed out')).toBeInTheDocument()

    const contractRow = screen.getByText('ACME racks').closest('tr')!
    expect(contractRow).toHaveTextContent('¥12,500.50')
    expect(contractRow).toHaveTextContent('PAY-1')
    expect(screen.getByRole('link', { name: /ACME-2026-001/ })).toHaveAttribute(
      'href',
      '/contracts/c-1',
    )
    expect(screen.getByRole('link', { name: /PO-2026-0001/ })).toHaveAttribute(
      'href',
      '/purchase-orders/po-1',
    )
    expect(screen.getByText('ACME licence').closest('tr')).toHaveTextContent('$300.00')
  })

  it('syncs once per click and passes the new state up', async () => {
    const updated = approval({ business_stage: 'completed' })
    const pending = deferred<typeof updated>()
    const sync = vi.spyOn(feishuPaymentApi, 'syncApproval').mockReturnValue(pending.promise)
    const { onUpdated } = setup()

    fireEvent.click(syncButton())
    fireEvent.click(syncButton())
    pending.resolve(updated)

    await waitFor(() => expect(onUpdated).toHaveBeenCalledWith(updated))
    expect(sync).toHaveBeenCalledTimes(1)
    expect(sync).toHaveBeenCalledWith('appr-1')
  })

  it('says why a sync failed and changes nothing', async () => {
    vi.spyOn(feishuPaymentApi, 'syncApproval').mockRejectedValue(apiError(502, 'Feishu is down'))
    const { onUpdated } = setup()

    fireEvent.click(syncButton())

    expect(await screen.findByText('Feishu is down')).toBeInTheDocument()
    expect(onUpdated).not.toHaveBeenCalled()
  })

  it('leads from "paid, invoice owed" to the payment that still needs one', () => {
    setup(
      approval({
        business_stage: 'paid_pending_invoice',
        items: [
          item({ id: 'it-1', payment_record_id: 'pay-1', invoice_id: 'inv-1' }),
          item({ id: 'it-2', payment_record_id: 'pay-2' }),
        ],
      }),
    )

    expect(screen.getByRole('link', { name: /pay\.attach_invoice/ })).toHaveAttribute(
      'href',
      '/payments?attach_payment_id=pay-2',
    )
  })

  it('does not ask for an invoice while the payment is still under review', () => {
    setup(approval({ items: [item({ payment_record_id: 'pay-1' })] }))

    expect(screen.queryByRole('link', { name: /pay\.attach_invoice/ })).not.toBeInTheDocument()
    expect(screen.getByText('feishu.payment.no_receipts')).toBeInTheDocument()
  })

  it('downloads and previews the document that was clicked', async () => {
    const open = vi
      .spyOn(feishuPaymentApi, 'openDocument')
      .mockResolvedValueOnce(undefined)
      .mockRejectedValueOnce(apiError(404, 'Document is gone'))
    const token = vi
      .spyOn(api, 'getDocumentDownloadUrl')
      .mockRejectedValue(apiError(403, 'Not your document'))
    setup(
      approval({
        receipt_documents: [doc('doc-r1', 'receipt.pdf')],
        supplement_invoice_documents: [doc('doc-i1', 'late-invoice.pdf')],
      }),
    )

    const [receipt, invoice] = screen.getAllByRole('button', { name: 'common.download' })
    fireEvent.click(receipt)
    expect(open).toHaveBeenLastCalledWith('doc-r1')
    fireEvent.click(invoice)
    expect(open).toHaveBeenLastCalledWith('doc-i1')
    expect(await screen.findByText('Document is gone')).toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: /late-invoice\.pdf/ }))
    expect(await screen.findByText('Not your document')).toBeInTheDocument()
    expect(token).toHaveBeenCalledWith('doc-i1')
  })

  it('shows who decided what, with their comments and files', () => {
    setup(
      approval({
        timeline: [
          {
            type: 'PASS',
            time: '2026-05-18T02:00:00Z',
            user: 'Alice',
            node_key: 'n1',
            comment: 'fine by me',
            files: [],
          },
          {
            type: 'REJECT',
            time: null,
            user: 'Bob',
            node_key: 'n2',
            comment: 'wrong account',
            files: [{ title: 'note.png', type: 'image' }],
          },
        ],
      }),
    )

    const [passed, rejected] = screen.getAllByRole('listitem')
    expect(passed).toHaveTextContent(/PASS.*Alice.*fine by me/)
    expect(rejected).toHaveTextContent(/REJECT.*Bob.*wrong account.*note\.png/)
  })
})
