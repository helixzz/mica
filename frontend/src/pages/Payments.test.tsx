import { act, fireEvent, screen, waitFor, within } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { api, type PaymentRecord } from '@/api'
import { feishuPaymentApi } from '@/api/feishuPayment'
import { useAuth } from '@/auth/useAuth'
import { apiError, chooseFile, deferred, pickOption, setupStaticPopups, type } from '@/test/antd'
import { renderWithProviders } from '@/test/utils'

import { PaymentsPage } from './Payments'

const payment = (patch: Partial<PaymentRecord> = {}): PaymentRecord => ({
  id: 'pay-1',
  payment_number: 'PAY-ACME-001',
  po_id: 'po-1',
  contract_id: 'c-1',
  schedule_item_id: 's-1',
  installment_no: 1,
  amount: '30000.00',
  currency: 'USD',
  due_date: null,
  payment_date: '2026-04-01',
  payment_method: 'bank_transfer',
  transaction_ref: null,
  invoice_timing: 'postpaid',
  invoice_id: null,
  invoice_due_date: null,
  status: 'confirmed',
  notes: null,
  created_at: '2026-04-01T00:00:00Z',
  ...patch,
})

const line = (id: string) => ({
  id,
  item_name: 'ACME server',
  qty: '10.0000',
  qty_invoiced: '0.5000',
  uom: 'EA',
})

const READING = {
  invoice_number: 'INV-77',
  invoice_date: '2026-04-03',
  subtotal: '100.00',
  tax_amount: '13.00',
  total_amount: '113.00',
  lines: [{ qty: '3', unit: 'ea', subtotal: '100.00' }],
  pages_read: 1,
  pages_total: 1,
}

setupStaticPopups()

beforeEach(() => {
  vi.restoreAllMocks()
  useAuth.setState({ user: { id: 'u-1', role: 'finance_auditor' } as never, initialized: true })
  vi.spyOn(feishuPaymentApi, 'listApprovals').mockResolvedValue([])
  vi.spyOn(api, 'getPO').mockResolvedValue({
    id: 'po-1',
    supplier_id: 'sup-1',
    items: [line('line-1')],
  } as never)
  vi.spyOn(api, 'getContract').mockResolvedValue({ id: 'c-1', supplier_id: 'sup-1' } as never)
  vi.spyOn(api, 'listInvoices').mockResolvedValue([])
  vi.spyOn(api, 'uploadDocument').mockResolvedValue({ id: 'doc-1' } as never)
  vi.spyOn(api, 'extractInvoice').mockResolvedValue(READING as never)
  vi.spyOn(api, 'createInvoice').mockResolvedValue({ invoice: { id: 'inv-1' } } as never)
  vi.spyOn(api, 'attachPaymentInvoice').mockResolvedValue({} as never)
})

async function open(record = payment()) {
  vi.spyOn(api, 'listPayments').mockResolvedValue([record])
  renderWithProviders(<PaymentsPage />)
  fireEvent.click(await screen.findByRole('button', { name: 'pay.attach_invoice' }))
}

const field = (label: string | RegExp) => screen.getByLabelText<HTMLInputElement>(label)
const qty = () => field(/pay\.invoice_qty/)
const confirm = () => {
  const buttons = screen.getAllByRole('button', { name: /pay\.attach_invoice$/ })
  fireEvent.click(buttons[buttons.length - 1])
}

async function chooseInvoice(number = 'INV-77') {
  chooseFile(await screen.findByText('pay.invoice_file'), new File(['x'], 'invoice.pdf'))
  await waitFor(() => expect(field('field.invoice_number')).toHaveValue(number))
}

const sentInvoice = () => vi.mocked(api.createInvoice).mock.calls[0][0]

describe('PaymentsPage: attaching an invoice', () => {
  it('records tax, currency, contract and the real quantity', async () => {
    await open()
    await chooseInvoice()
    expect(qty()).toHaveValue('3')
    confirm()

    await waitFor(() => expect(api.attachPaymentInvoice).toHaveBeenCalledWith('pay-1', 'inv-1'))
    expect(sentInvoice()).toEqual({
      supplier_id: 'sup-1',
      contract_id: 'c-1',
      currency: 'USD',
      invoice_number: 'INV-77',
      invoice_date: '2026-04-03',
      attachment_document_ids: ['doc-1'],
      lines: [
        {
          line_type: 'product',
          po_item_id: 'line-1',
          item_name: 'ACME server',
          qty: '3',
          unit_price: '33.333333333333',
          tax_amount: '13.00',
        },
      ],
    })
    await waitFor(() => expect(api.listPayments).toHaveBeenCalledTimes(2))
  })

  it.each([
    ['another unit', { lines: [{ qty: '3', unit: 'box', subtotal: '100.00' }] }],
    ['no unit', { lines: [{ qty: '3', unit: null, subtotal: '100.00' }] }],
    ['several lines', { lines: [READING.lines[0], READING.lines[0]] }],
    ['a line for part of the amount', { lines: [{ qty: '3', unit: 'EA', subtotal: '90' }] }],
    ['unread pages', { pages_total: 2 }],
  ])('asks for the quantity when the invoice has %s', async (_, patch) => {
    vi.mocked(api.extractInvoice).mockResolvedValue({ ...READING, ...patch } as never)
    await open()
    await chooseInvoice()

    expect(qty()).toHaveValue('')
    confirm()
    expect(await screen.findByText('pay.invoice_qty_required')).toBeInTheDocument()
    expect(api.createInvoice).not.toHaveBeenCalled()

    type(qty(), '0.3')
    confirm()
    await waitFor(() => expect(api.createInvoice).toHaveBeenCalledTimes(1))
    expect(sentInvoice().lines[0]).toMatchObject({ qty: '0.3', unit_price: '333.333333333333' })
  })

  it.each([
    ['an order with several lines', payment({ contract_id: null }), 'note', null],
    ['a contract without an order', payment({ po_id: null }), 'service', 'c-1'],
  ])('asks for no quantity on %s', async (_, record, lineType, contractId) => {
    vi.mocked(api.getPO).mockResolvedValue({
      id: 'po-1',
      supplier_id: 'sup-1',
      items: [line('line-1'), line('line-2')],
    } as never)
    await open(record)
    await chooseInvoice()
    expect(screen.queryByLabelText(/pay\.invoice_qty/)).not.toBeInTheDocument()
    confirm()

    await waitFor(() => expect(api.attachPaymentInvoice).toHaveBeenCalled())
    expect(sentInvoice()).toMatchObject({
      contract_id: contractId,
      lines: [{ line_type: lineType, qty: 1, unit_price: '100.00', tax_amount: '13.00' }],
    })
  })

  it('does not offer the payment as the invoice amount', async () => {
    vi.mocked(api.extractInvoice).mockRejectedValue(apiError(503, 'no model'))
    await open()
    chooseFile(await screen.findByText('pay.invoice_file'), new File(['x'], 'invoice.pdf'))
    await waitFor(() => expect(api.extractInvoice).toHaveBeenCalled())
    type(field('field.invoice_number'), 'INV-9')
    confirm()

    expect(await screen.findByText('pay.invoice_tax_required')).toBeInTheDocument()
    expect(field('pay.invoice_total')).toHaveValue('')
    expect(api.createInvoice).not.toHaveBeenCalled()
  })

  it('attaches the recorded invoice on a retry', async () => {
    vi.mocked(api.attachPaymentInvoice).mockRejectedValueOnce(apiError(500, 'Not attached'))
    await open()
    await chooseInvoice()
    confirm()
    expect(await screen.findByText('Not attached')).toBeInTheDocument()
    expect(await screen.findByText('pay.invoice_already_filed')).toBeInTheDocument()
    expect(qty()).toBeDisabled()
    await waitFor(() => expect(screen.getByRole('button', { name: 'button.cancel' })).toBeEnabled())
    confirm()

    await waitFor(() => expect(api.attachPaymentInvoice).toHaveBeenCalledTimes(2))
    expect(api.attachPaymentInvoice).toHaveBeenLastCalledWith('pay-1', 'inv-1')
    expect(api.createInvoice).toHaveBeenCalledTimes(1)
  })

  it('does not delete a recorded invoice that is attached after all', async () => {
    const remove = vi.spyOn(api, 'deleteInvoice').mockResolvedValue(undefined)
    vi.mocked(api.attachPaymentInvoice).mockRejectedValueOnce(apiError(504, 'Timeout'))
    await open()
    await chooseInvoice()
    confirm()
    const discard = await screen.findByRole('button', { name: 'pay.invoice_discard' })
    await waitFor(() => expect(discard).toBeEnabled())
    vi.mocked(api.listPayments).mockResolvedValue([payment({ invoice_id: 'inv-1' })])
    fireEvent.click(discard)
    expect(await screen.findByText(/pay\.invoice_in_use/)).toBeInTheDocument()
    expect(remove).not.toHaveBeenCalled()

    vi.mocked(api.listPayments).mockResolvedValue([payment()])
    await waitFor(() => expect(discard).toBeEnabled())
    fireEvent.click(discard)
    await waitFor(() => expect(field('field.invoice_number')).toBeEnabled())
    expect(remove).toHaveBeenCalledWith('inv-1')
  })

  it('links an invoice of the same supplier that is already recorded', async () => {
    const invoice = { internal_number: 'I-1', status: 'matched', currency: 'USD', total_amount: '1' }
    vi.mocked(api.listInvoices).mockResolvedValue([
      { ...invoice, id: 'inv-a', invoice_number: 'OWN', supplier_id: 'sup-1' },
      { ...invoice, id: 'inv-b', invoice_number: 'OTHER', supplier_id: 'sup-2' },
    ] as never)
    await open()
    await screen.findByText('feishu.payment.attach_mode_existing')
    const select = within(screen.getByRole('dialog')).getByRole('combobox')
    confirm()
    expect(
      await screen.findAllByText('feishu.payment.select_existing_invoice'),
    ).not.toHaveLength(0)
    expect(api.attachPaymentInvoice).not.toHaveBeenCalled()

    await pickOption(select, 'OWN (I-1) · USD 1')
    expect(screen.queryByText(/OTHER/)).not.toBeInTheDocument()
    confirm()
    await waitFor(() => expect(api.attachPaymentInvoice).toHaveBeenCalledWith('pay-1', 'inv-a'))
  })

  it('waits for the order, and offers a retry when it cannot be loaded', async () => {
    vi.mocked(api.getPO).mockRejectedValueOnce(apiError(500, 'Order is away'))
    await open()

    expect(await screen.findByText('Order is away')).toBeInTheDocument()
    const ok = screen.getAllByRole('button', { name: 'pay.attach_invoice' }).pop()
    expect(ok).toBeDisabled()
    fireEvent.click(screen.getByText('error.retry'))

    expect(await screen.findByText('pay.invoice_file')).toBeInTheDocument()
  })

  it('does not put the reading of one payment into the next', async () => {
    const slow = deferred<never>()
    vi.mocked(api.extractInvoice).mockReturnValue(slow.promise)
    await open()
    chooseFile(await screen.findByText('pay.invoice_file'), new File(['x'], 'invoice.pdf'))
    await waitFor(() => expect(api.extractInvoice).toHaveBeenCalled())
    fireEvent.click(screen.getByRole('button', { name: 'button.cancel' }))
    fireEvent.click(screen.getAllByRole('button', { name: 'pay.attach_invoice' })[0])
    await screen.findByText('pay.invoice_file')

    await act(async () => {
      slow.resolve(READING as never)
      await slow.promise
    })

    expect(field('field.invoice_number')).toHaveValue('')
    expect(qty()).toHaveValue('')
  })
})
