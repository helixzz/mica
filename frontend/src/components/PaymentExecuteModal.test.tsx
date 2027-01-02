import { act, fireEvent, screen, waitFor } from '@testing-library/react'
import dayjs from 'dayjs'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { api, type PaymentScheduleItem } from '@/api'
import {
  apiError,
  chooseFile,
  deferred,
  ignoreUnhandledFormValidation,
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
  renderWithProviders(
    <PaymentExecuteModal
      open
      item={item}
      currency="CNY"
      defaultTiming={defaultTiming}
      onCancel={vi.fn()}
      onSubmit={onSubmit}
    />,
  )
  return onSubmit
}

const pay = () => fireEvent.click(screen.getByRole('button', { name: /pay\.execute_ok/ }))
const choose = (file: File) => chooseFile(screen.getByText('pay.invoice_file'), file)

async function chooseAndRead(file: File) {
  // act() renders whatever the reading changed before it returns.
  await act(async () => {
    choose(file)
    await vi.waitFor(
      () => expect(vi.mocked(api.extractInvoice).mock.settledResults).toHaveLength(1),
      { timeout: 5000 },
    )
  })
  expect(api.uploadDocument).toHaveBeenCalledWith(file, 'invoice')
}

describe('PaymentExecuteModal', () => {
  it('pays invoice-later without asking for an invoice', async () => {
    const onSubmit = setup()

    expect(screen.getByText('pay.postpaid_help')).toBeInTheDocument()
    pay()

    await waitFor(() =>
      expect(onSubmit).toHaveBeenCalledWith({
        invoice_timing: 'postpaid',
        file: null,
        invoice_number: undefined,
        invoice_date: undefined,
        amount: undefined,
      }),
    )
  })

  it('does not pay invoice-first without the invoice file', async () => {
    const onSubmit = setup('prepaid')

    pay()

    expect(await screen.findByText('pay.invoice_file_required')).toBeInTheDocument()
    expect(onSubmit).not.toHaveBeenCalled()
  })

  it('does not pay invoice-first without an invoice number', async () => {
    const restore = ignoreUnhandledFormValidation()
    try {
      const onSubmit = setup('prepaid')
      await chooseAndRead(new File(['x'], 'invoice.pdf'))

      pay()

      expect(await screen.findByText('error.required')).toBeInTheDocument()
      expect(onSubmit).not.toHaveBeenCalled()
    } finally {
      restore()
    }
  })

  it('fills the form from the invoice, and passes on what the buyer corrected', async () => {
    vi.mocked(api.extractInvoice).mockResolvedValue({
      invoice_number: 'INV-77',
      total_amount: '12500.50',
      invoice_date: '2026-04-03',
    } as never)
    const onSubmit = setup('prepaid')
    const file = new File(['x'], 'invoice.pdf')
    await chooseAndRead(file)

    expect(api.extractInvoice).toHaveBeenCalledWith('doc-1')
    expect(screen.getByLabelText('field.invoice_number')).toHaveValue('INV-77')
    expect(screen.getByLabelText('field.invoice_amount')).toHaveValue('12500.5')
    expect(screen.getByLabelText('field.invoice_date')).toHaveValue('2026-04-03')
    type(screen.getByLabelText('field.invoice_amount'), '12000.25')
    typeDate(screen.getByLabelText('field.invoice_date'), '2026-04-05')
    pay()

    await waitFor(() =>
      expect(onSubmit).toHaveBeenCalledWith({
        invoice_timing: 'prepaid',
        file,
        invoice_number: 'INV-77',
        invoice_date: '2026-04-05',
        amount: 12000.25,
      }),
    )
  })

  it('prefers the full 20-digit number in the file name over a truncated reading', async () => {
    vi.mocked(api.extractInvoice).mockResolvedValue({ invoice_number: '26000000' } as never)
    setup('prepaid')

    await chooseAndRead(new File(['x'], 'ACME_26000000000000000001.pdf'))

    expect(screen.getByLabelText('field.invoice_number')).toHaveValue('26000000000000000001')
  })

  it('still allows typing the invoice in when it cannot be read', async () => {
    vi.mocked(api.extractInvoice).mockRejectedValue(apiError(503, 'no model'))
    const onSubmit = setup('prepaid')
    const file = new File(['x'], 'invoice.pdf')
    await chooseAndRead(file)

    // Planned amount and today are the starting point.
    expect(screen.getByLabelText('field.invoice_amount')).toHaveValue('12500.5')
    type(screen.getByLabelText('field.invoice_number'), 'INV-9')
    pay()

    await waitFor(() => expect(onSubmit).toHaveBeenCalledTimes(1))
    expect(onSubmit).toHaveBeenCalledWith({
      invoice_timing: 'prepaid',
      file,
      invoice_number: 'INV-9',
      invoice_date: dayjs().format('YYYY-MM-DD'),
      amount: 12500.5,
    })
  })

  it('drops the invoice when the buyer switches back to invoice-later', async () => {
    const onSubmit = setup('prepaid')
    await chooseAndRead(new File(['x'], 'invoice.pdf'))

    fireEvent.click(screen.getByText('pay.timing_postpaid'))
    pay()

    await waitFor(() => expect(onSubmit).toHaveBeenCalledTimes(1))
    expect(onSubmit).toHaveBeenCalledWith(
      expect.objectContaining({ invoice_timing: 'postpaid', file: null, amount: undefined }),
    )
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
    pending.reject(apiError(409, 'Already paid'))

    expect(await screen.findByText('Already paid')).toBeInTheDocument()
    expect(onSubmit).toHaveBeenCalledTimes(1)
  })
})
