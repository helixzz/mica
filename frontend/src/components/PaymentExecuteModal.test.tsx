import { act, fireEvent, screen, waitFor } from '@testing-library/react'
import dayjs from 'dayjs'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { api, type PaymentScheduleItem } from '@/api'
import {
  apiError,
  chooseFile,
  deferred,
  setupStaticPopups,
  type,
  typeDate,
} from '@/test/antd'
import { renderWithProviders } from '@/test/utils'

import { PaymentExecuteModal, type InvoiceTiming } from './PaymentExecuteModal'

const item = {
  id: 's-1',
  installment_no: 1,
  label: 'Down payment',
  planned_amount: '12500.50',
} as unknown as PaymentScheduleItem

setupStaticPopups()

beforeEach(() => {
  vi.restoreAllMocks()
  vi.spyOn(api, 'uploadDocument').mockResolvedValue({ id: 'doc-1' } as never)
  vi.spyOn(api, 'extractInvoice').mockResolvedValue({} as never)
})

function setup(defaultTiming: InvoiceTiming = 'postpaid', onSubmit = vi.fn(async () => {})) {
  const dialog = (instalment: PaymentScheduleItem | null) => (
    <PaymentExecuteModal
      open={instalment !== null}
      item={instalment}
      currency="CNY"
      defaultTiming={defaultTiming}
      onCancel={vi.fn()}
      onSubmit={onSubmit}
    />
  )
  const { rerender } = renderWithProviders(dialog(item))
  return Object.assign(onSubmit, {
    show: (next: PaymentScheduleItem | null) => rerender(dialog(next)),
  })
}

const pay = () => fireEvent.click(screen.getByRole('button', { name: /pay\.execute_ok/ }))
const choose = (file: File) => chooseFile(screen.getByText('pay.invoice_file'), file)
const field = (label: string) => screen.getByLabelText<HTMLInputElement>(label)
const amounts = () =>
  ['pay.invoice_subtotal', 'pay.invoice_tax', 'pay.invoice_total'].map((l) => field(l).value)

const READING = {
  invoice_number: 'INV-77',
  invoice_date: '2026-04-03',
  subtotal: '11,062.39',
  tax_amount: '1438.11',
  total_amount: '12500.50',
}

async function settle(run: () => void, readings = 1) {
  // act() renders whatever the reading changed before it returns.
  await act(async () => {
    run()
    await vi.waitFor(
      () => expect(vi.mocked(api.extractInvoice).mock.settledResults).toHaveLength(readings),
      { timeout: 5000 },
    )
  })
}

async function chooseAndRead(file: File) {
  await settle(() => choose(file))
  expect(api.uploadDocument).toHaveBeenCalledWith(file, 'invoice')
}

function typeInvoice([subtotal, tax, total]: string[], number = 'INV-9') {
  type(field('field.invoice_number'), number)
  if (subtotal) type(field('pay.invoice_subtotal'), subtotal)
  if (tax) type(field('pay.invoice_tax'), tax)
  if (total) type(field('pay.invoice_total'), total)
}

describe('PaymentExecuteModal', () => {
  it('pays invoice-later without asking for an invoice', async () => {
    const onSubmit = setup()

    expect(screen.getByText('pay.postpaid_help')).toBeInTheDocument()
    pay()

    await waitFor(() =>
      expect(onSubmit).toHaveBeenCalledWith({ invoice_timing: 'postpaid', invoice: null }),
    )
  })

  it('does not pay invoice-first without the invoice file', async () => {
    const onSubmit = setup('prepaid')

    pay()

    expect(await screen.findByText('pay.invoice_file_required')).toBeInTheDocument()
    expect(onSubmit).not.toHaveBeenCalled()
  })

  it('does not pay invoice-first without an invoice number', async () => {
    const onSubmit = setup('prepaid')
    await chooseAndRead(new File(['x'], 'invoice.pdf'))
    typeInvoice(['100', '13', '113'], '')

    pay()

    expect(await screen.findByText('error.required')).toBeInTheDocument()
    expect(onSubmit).not.toHaveBeenCalled()
  })

  it('fills the form from the invoice, and passes on what the buyer corrected', async () => {
    vi.mocked(api.extractInvoice).mockResolvedValue(READING as never)
    const onSubmit = setup('prepaid')
    await chooseAndRead(new File(['x'], 'invoice.pdf'))

    expect(api.extractInvoice).toHaveBeenCalledWith('doc-1')
    expect(field('field.invoice_number')).toHaveValue('INV-77')
    expect(amounts()).toEqual(['11062.39', '1438.11', '12500.50'])
    expect(field('field.invoice_date')).toHaveValue('2026-04-03')
    type(field('pay.invoice_subtotal'), '11062.40')
    type(field('pay.invoice_tax'), '1438.10')
    typeDate(field('field.invoice_date'), '2026-04-05')
    pay()

    await waitFor(() =>
      expect(onSubmit).toHaveBeenCalledWith({
        invoice_timing: 'prepaid',
        invoice: {
          document_id: 'doc-1',
          invoice_number: 'INV-77',
          invoice_date: '2026-04-05',
          subtotal: '11062.40',
          tax_amount: '1438.10',
        },
      }),
    )
    // The file that was read is the one that is filed.
    expect(api.uploadDocument).toHaveBeenCalledTimes(1)
  })

  it('prefers the full 20-digit number in the file name over a truncated reading', async () => {
    vi.mocked(api.extractInvoice).mockResolvedValue({ invoice_number: '26000000' } as never)
    setup('prepaid')

    await chooseAndRead(new File(['x'], 'ACME_26000000000000000001.pdf'))

    expect(field('field.invoice_number')).toHaveValue('26000000000000000001')
  })

  it('offers no amount of its own when the invoice cannot be read', async () => {
    vi.mocked(api.extractInvoice).mockRejectedValue(apiError(503, 'no model'))
    const onSubmit = setup('prepaid')
    await chooseAndRead(new File(['x'], 'invoice.pdf'))

    // Not the planned amount: the invoice may cover more or less than this instalment.
    expect(amounts()).toEqual(['', '', ''])
    typeInvoice(['20000', '2600', '22600'])
    pay()

    await waitFor(() => expect(onSubmit).toHaveBeenCalledTimes(1))
    expect(onSubmit).toHaveBeenCalledWith({
      invoice_timing: 'prepaid',
      invoice: {
        document_id: 'doc-1',
        invoice_number: 'INV-9',
        invoice_date: dayjs().format('YYYY-MM-DD'),
        subtotal: '20000.00',
        tax_amount: '2600.00',
      },
    })
  })

  it('asks for the tax when only a total or a zero tax was read', async () => {
    vi.mocked(api.extractInvoice).mockResolvedValue({
      invoice_number: 'INV-77',
      subtotal: '100',
      tax_amount: '0',
      total_amount: '100.00',
    } as never)
    const onSubmit = setup('prepaid')
    await chooseAndRead(new File(['x'], 'invoice.pdf'))

    expect(amounts()).toEqual(['100.00', '', '100.00'])
    pay()
    expect(await screen.findByText('pay.invoice_tax_required')).toBeInTheDocument()
    expect(onSubmit).not.toHaveBeenCalled()

    type(field('pay.invoice_tax'), '0')
    pay()
    await waitFor(() =>
      expect(onSubmit).toHaveBeenCalledWith({
        invoice_timing: 'prepaid',
        invoice: expect.objectContaining({ subtotal: '100.00', tax_amount: '0.00' }),
      }),
    )
  })

  it('blocks amounts that disagree, and says what is recorded when they are a cent off', async () => {
    const onSubmit = setup('prepaid')
    await chooseAndRead(new File(['x'], 'invoice.pdf'))
    typeInvoice(['100.00', '13.00', '113.02'])

    pay()
    expect(await screen.findByText('pay.invoice_amounts_disagree')).toBeInTheDocument()
    expect(onSubmit).not.toHaveBeenCalled()

    type(field('pay.invoice_total'), '113.01')
    expect(await screen.findByText('pay.invoice_total_rounded')).toBeInTheDocument()
    pay()
    await waitFor(() => expect(onSubmit).toHaveBeenCalledTimes(1))
  })

  it('refuses an invoice of nothing', async () => {
    const onSubmit = setup('prepaid')
    await chooseAndRead(new File(['x'], 'invoice.pdf'))
    typeInvoice(['0', '0', '0'])

    pay()

    await waitFor(() =>
      expect(screen.getAllByText('pay.invoice_amount_invalid')).toHaveLength(2),
    )
    expect(onSubmit).not.toHaveBeenCalled()
  })

  it('keeps what the buyer typed while the invoice was being read', async () => {
    const slow = deferred<never>()
    vi.mocked(api.extractInvoice).mockReturnValue(slow.promise)
    setup('prepaid')
    choose(new File(['x'], 'invoice.pdf'))
    await waitFor(() => expect(api.extractInvoice).toHaveBeenCalled())
    type(field('field.invoice_number'), 'TYPED')
    type(field('pay.invoice_subtotal'), '1')

    await settle(() => slow.resolve(READING as never))

    expect(field('field.invoice_number')).toHaveValue('TYPED')
    expect(amounts()).toEqual(['1.00', '1438.11', '12500.50'])
  })

  it('ignores the reading of a file that was replaced', async () => {
    const slow = deferred<never>()
    vi.mocked(api.extractInvoice).mockReturnValueOnce(slow.promise)
    vi.mocked(api.extractInvoice).mockResolvedValueOnce({ invoice_number: 'SECOND' } as never)
    setup('prepaid')
    choose(new File(['x'], 'first.pdf'))
    await waitFor(() => expect(api.extractInvoice).toHaveBeenCalledTimes(1))
    choose(new File(['y'], 'second.pdf'))
    await waitFor(() => expect(field('field.invoice_number')).toHaveValue('SECOND'))

    await settle(() => slow.resolve(READING as never), 2)

    expect(field('field.invoice_number')).toHaveValue('SECOND')
    expect(amounts()).toEqual(['', '', ''])
  })

  it('does not put the reading of one instalment into the next', async () => {
    const slow = deferred<never>()
    vi.mocked(api.extractInvoice).mockReturnValue(slow.promise)
    const { show } = setup('prepaid')
    choose(new File(['x'], 'first.pdf'))
    await waitFor(() => expect(api.extractInvoice).toHaveBeenCalled())
    show(null)
    show({ ...item, id: 's-2', label: 'Final payment' })

    await settle(() => slow.resolve(READING as never))

    expect(field('field.invoice_number')).toHaveValue('')
    expect(amounts()).toEqual(['', '', ''])
  })

  it('drops the invoice when the buyer switches back to invoice-later', async () => {
    const onSubmit = setup('prepaid')
    await chooseAndRead(new File(['x'], 'invoice.pdf'))

    fireEvent.click(screen.getByText('pay.timing_postpaid'))
    pay()

    await waitFor(() => expect(onSubmit).toHaveBeenCalledTimes(1))
    expect(onSubmit).toHaveBeenCalledWith({ invoice_timing: 'postpaid', invoice: null })
  })

  it('pays once on a double click and shows a refusal', async () => {
    const pending = deferred<void>()
    const onSubmit = setup(
      'postpaid',
      vi.fn(() => pending.promise),
    )

    pay()
    await waitFor(() => expect(onSubmit).toHaveBeenCalledTimes(1))
    pay()
    // Its answer would close the dialog of the next instalment.
    expect(screen.getByRole('button', { name: 'button.cancel' })).toBeDisabled()
    pending.reject(apiError(409, 'Already paid'))

    expect(await screen.findByText('Already paid')).toBeInTheDocument()
    expect(onSubmit).toHaveBeenCalledTimes(1)
  })
})
