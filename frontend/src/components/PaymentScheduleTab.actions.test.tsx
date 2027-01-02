import { fireEvent, screen, waitFor, within } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { api, type PaymentScheduleItem, type PaymentScheduleSummary } from '@/api'
import { feishuPaymentApi, type FeishuPaymentApproval } from '@/api/feishuPayment'
import { useAuth } from '@/auth/useAuth'
import {
  apiError,
  chooseFile,
  deferred,
  pickOption,
  setupStaticPopups,
  type,
  typeDate,
} from '@/test/antd'
import { approval } from '@/test/feishuFixtures'
import { renderWithProviders } from '@/test/utils'

import { PaymentScheduleTab, type PaymentScheduleTabProps } from './PaymentScheduleTab'

function instalment(patch: Partial<PaymentScheduleItem> = {}): PaymentScheduleItem {
  return {
    id: 's-1',
    po_id: null,
    contract_id: 'c-1',
    installment_no: 1,
    label: 'Down payment',
    planned_amount: '3000.00',
    planned_date: '2026-05-20',
    trigger_type: 'fixed_date',
    trigger_description: 'on signing',
    status: 'planned',
    actual_amount: null,
    actual_date: null,
    payment_record_id: null,
    invoice_id: null,
    notes: null,
    created_at: '2026-01-01T00:00:00Z',
    updated_at: '2026-01-01T00:00:00Z',
    ...patch,
  }
}

function summary(items: PaymentScheduleItem[] = [instalment()]): PaymentScheduleSummary {
  return {
    contract_total: '10000.00',
    planned_total: '9000.00',
    paid_total: '2000.00',
    remaining: '7000.00',
    total_mismatch: false,
    items,
  }
}

const approvalFor = (scheduleId: string, patch: Partial<FeishuPaymentApproval> = {}) =>
  approval({ items: [{ payment_schedule_id: scheduleId }] as never, ...patch })

setupStaticPopups()

beforeEach(() => {
  vi.restoreAllMocks()
  // No finance role: the "generate form" button has its own test file.
  useAuth.setState({ user: { id: 'u-1', role: 'dept_manager' } as never, initialized: true })
  vi.spyOn(api, 'getContract').mockResolvedValue({
    id: 'c-1',
    total_amount: '10000.00',
    currency: 'USD',
    supplier_id: 'sup-contract',
  } as never)
  vi.spyOn(api, 'getPO').mockResolvedValue({
    id: 'po-1',
    total_amount: '10000.00',
    supplier_id: 'sup-po',
    qty_received: '1',
    items: [{ qty: '4' }],
  } as never)
  vi.spyOn(feishuPaymentApi, 'listApprovals').mockResolvedValue([])
})

async function setup(
  items: PaymentScheduleItem[] = [instalment()],
  props: Partial<PaymentScheduleTabProps> = { contractId: 'c-1' },
) {
  const load = vi.spyOn(api, props.poId ? 'getPOPaymentSchedule' : 'getPaymentSchedule')
  load.mockResolvedValue(summary(items))
  renderWithProviders(<PaymentScheduleTab currency="CNY" canWrite {...props} />)
  if (items.length > 0) await screen.findByText(items[0].label)
  else await screen.findByText('contract.no_schedule_hint')
  return load
}

const rowOf = (label: string) => screen.getByText(label).closest('tr')!

/** Open the row's "more" menu and hand back its entries. */
async function openMenu(label: string) {
  fireEvent.click(within(rowOf(label)).getByRole('button', { name: 'field.actions' }))
  const entries = await screen.findAllByRole('menuitem')
  return (text: RegExp) => entries.find((el) => text.test(el.textContent ?? ''))
}

const save = () => fireEvent.click(screen.getByRole('button', { name: 'button.save' }))
const confirmPayment = () => fireEvent.click(screen.getByRole('button', { name: /pay\.execute_ok/ }))

describe('PaymentScheduleTab: planning', () => {
  async function openNew() {
    // The amount a template splits arrives separately from the schedule.
    fireEvent.click(await screen.findByRole('button', { name: /contract\.new_schedule/ }))
    await screen.findByText('contract.tpl_title')
  }

  it('saves the instalments of a contract as typed, and loads them again', async () => {
    const load = await setup([])
    const create = vi.spyOn(api, 'createPaymentSchedule').mockResolvedValue([])
    await openNew()

    type(screen.getByLabelText('contract.installment_label'), 'Deposit')
    type(screen.getByLabelText('contract.planned_amount'), '1234.56')
    typeDate(screen.getByLabelText('contract.planned_date'), '2026-06-30')
    await pickOption(screen.getByLabelText('contract.trigger_type'), 'contract.trigger_milestone')
    type(screen.getByLabelText('contract.trigger_desc'), 'kick-off')
    fireEvent.click(screen.getByRole('button', { name: /contract\.add_installment/ }))
    type(screen.getAllByLabelText('contract.installment_label')[1], 'Rest')
    type(screen.getAllByLabelText('contract.planned_amount')[1], '8765.44')
    save()

    await waitFor(() => expect(create).toHaveBeenCalledTimes(1))
    expect(create).toHaveBeenCalledWith('c-1', [
      {
        installment_no: 1,
        label: 'Deposit',
        planned_amount: 1234.56,
        planned_date: '2026-06-30',
        trigger_type: 'milestone',
        trigger_description: 'kick-off',
      },
      {
        installment_no: 2,
        label: 'Rest',
        planned_amount: 8765.44,
        planned_date: null,
        trigger_type: 'fixed_date',
        trigger_description: null,
      },
    ])
    await waitFor(() => expect(load).toHaveBeenCalledTimes(2))
  })

  it('splits the order total 30/70 with the matching triggers', async () => {
    await setup([], { poId: 'po-1' })
    const create = vi.spyOn(api, 'createPOPaymentSchedule').mockResolvedValue([])
    await screen.findByText('contract.receipt_progress')
    await openNew()

    fireEvent.click(screen.getByRole('button', { name: 'contract.tpl_prepay_30_70' }))
    save()

    await waitFor(() => expect(create).toHaveBeenCalledTimes(1))
    const [poId, items] = create.mock.calls[0]
    expect(poId).toBe('po-1')
    expect(items.map((it) => [it.label, it.planned_amount, it.trigger_type])).toEqual([
      ['contract.tpl_prepay', 3000, 'fixed_date'],
      ['contract.tpl_acceptance', 7000, 'acceptance'],
    ])
  })

  it('reports a failed load, and allows no new plan until it is repaired', async () => {
    const load = vi
      .spyOn(api, 'getPaymentSchedule')
      .mockRejectedValueOnce(apiError(500, 'Database is away'))
      .mockResolvedValue(summary([]))
    renderWithProviders(<PaymentScheduleTab contractId="c-1" currency="CNY" canWrite />)

    expect(await screen.findByText('pay.schedule_load_failed')).toBeInTheDocument()
    expect(screen.getByText('Database is away')).toBeInTheDocument()
    expect(screen.queryByText('contract.no_schedule_hint')).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: /contract\.new_schedule/ })).toBeDisabled()

    fireEvent.click(screen.getByRole('button', { name: 'error.retry' }))

    expect(await screen.findByText('contract.no_schedule_hint')).toBeInTheDocument()
    expect(screen.queryByText('pay.schedule_load_failed')).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: /contract\.new_schedule/ })).toBeEnabled()
    expect(load).toHaveBeenCalledTimes(2)
  })

  it('saves once on a double click', async () => {
    await setup([], { poId: 'po-1' })
    const pending = deferred<PaymentScheduleItem[]>()
    const create = vi.spyOn(api, 'createPOPaymentSchedule').mockReturnValue(pending.promise)
    await openNew()
    type(screen.getByLabelText('contract.installment_label'), 'Deposit')
    type(screen.getByLabelText('contract.planned_amount'), '1')

    const button = screen.getByRole('button', { name: 'button.save' })
    fireEvent.click(button)
    fireEvent.click(button)
    await waitFor(() => expect(create).toHaveBeenCalled())
    fireEvent.click(button)
    // Closing now would let the answer reset the next form.
    expect(screen.getByRole('button', { name: 'button.cancel' })).toBeDisabled()
    pending.resolve([])

    await waitFor(() => expect(api.getPOPaymentSchedule).toHaveBeenCalledTimes(2))
    expect(create).toHaveBeenCalledTimes(1)
  })

  it.each([
    ['prepay_100', [100.01]],
    ['acceptance_100', [100.01]],
    ['prepay_30_70', [30, 70.01]],
    ['prepay_50_50', [50.01, 50]],
  ])('splits 100.01 with template %s to the exact total', async (template, amounts) => {
    vi.mocked(api.getPO).mockResolvedValue({
      id: 'po-1',
      total_amount: '100.0100',
      qty_received: '0',
      items: [{ qty: '1' }],
    } as never)
    await setup([], { poId: 'po-1' })
    const create = vi.spyOn(api, 'createPOPaymentSchedule').mockResolvedValue([])
    await screen.findByText('contract.receipt_progress')
    await openNew()

    fireEvent.click(screen.getByRole('button', { name: `contract.tpl_${template}` }))
    save()

    await waitFor(() => expect(create).toHaveBeenCalledTimes(1))
    expect(create.mock.calls[0][1].map((it) => it.planned_amount)).toEqual(amounts)
  })

  it('does not save an instalment without a name and an amount', async () => {
    await setup([])
    const create = vi.spyOn(api, 'createPaymentSchedule').mockResolvedValue([])
    await openNew()

    save()

    await waitFor(() => expect(screen.getAllByText('validation.required')).toHaveLength(2))
    expect(create).not.toHaveBeenCalled()
  })

  it('changes one instalment without touching what was left alone', async () => {
    await setup([instalment(), instalment({ id: 's-2', installment_no: 2, label: 'Rest' })])
    const update = vi.spyOn(api, 'updateScheduleItem').mockResolvedValue({} as never)

    const entry = await openMenu('Rest')
    fireEvent.click(entry(/button\.edit/)!)
    const label = await screen.findByLabelText('contract.installment_label')
    expect(label).toHaveValue('Rest')
    // Templates and extra rows would replace the whole plan.
    expect(screen.queryByText('contract.tpl_title')).not.toBeInTheDocument()
    expect(
      screen.queryByRole('button', { name: /contract\.add_installment/ }),
    ).not.toBeInTheDocument()
    type(screen.getByLabelText('contract.planned_amount'), '2999.99')
    save()

    await waitFor(() => expect(update).toHaveBeenCalledTimes(1))
    expect(update).toHaveBeenCalledWith('c-1', 2, {
      label: 'Rest',
      planned_amount: 2999.99,
      planned_date: '2026-05-20',
      trigger_type: 'fixed_date',
      trigger_description: 'on signing',
    })
  })

  it('keeps the form open with its values when saving is refused', async () => {
    await setup([instalment({ contract_id: null, po_id: 'po-1' })], { poId: 'po-1' })
    const update = vi
      .spyOn(api, 'updatePOScheduleItem')
      .mockRejectedValue(apiError(409, 'Instalment is locked'))

    const entry = await openMenu('Down payment')
    fireEvent.click(entry(/button\.edit/)!)
    type(await screen.findByLabelText('contract.planned_amount'), '1')
    save()

    expect(await screen.findByText('Instalment is locked')).toBeInTheDocument()
    expect(update).toHaveBeenCalledWith('po-1', 1, expect.objectContaining({ planned_amount: 1 }))
    expect(screen.getByLabelText('contract.planned_amount')).toHaveValue('1.00')
  })

  it('deletes only after confirmation, and only that instalment', async () => {
    const load = await setup([instalment(), instalment({ id: 's-2', installment_no: 2, label: 'Rest' })])
    const remove = vi
      .spyOn(api, 'deleteScheduleItem')
      .mockRejectedValueOnce(apiError(409, 'Payment in progress'))
      .mockResolvedValueOnce(undefined as never)

    const entry = await openMenu('Rest')
    fireEvent.click(entry(/button\.delete/)!)
    expect(await screen.findByText('contract.confirm_delete_schedule')).toBeInTheDocument()
    expect(remove).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole('button', { name: 'button.delete' }))

    expect(await screen.findByText('Payment in progress')).toBeInTheDocument()
    expect(remove).toHaveBeenCalledWith('c-1', 2)
    expect(load).toHaveBeenCalledTimes(1)

    await waitFor(() =>
      expect(screen.queryByText('contract.confirm_delete_schedule')).not.toBeInTheDocument(),
    )
    fireEvent.click(entry(/button\.delete/)!)
    fireEvent.click(await screen.findByRole('button', { name: 'button.delete' }))
    await waitFor(() => expect(load).toHaveBeenCalledTimes(2))
  })
})

describe('PaymentScheduleTab: on the order page', () => {
  const contractPart = instalment({
    id: 's-c',
    contract_id: 'c-9',
    installment_no: 3,
    label: 'Contract part',
  })
  const orderPart = instalment({
    id: 's-p',
    contract_id: null,
    po_id: 'po-1',
    installment_no: 3,
    label: 'Order part',
  })

  it.each([
    ['Contract part', 'updateScheduleItem', 'updatePOScheduleItem', 'c-9'],
    ['Order part', 'updatePOScheduleItem', 'updateScheduleItem', 'po-1'],
  ] as const)('edits "%s" through its own parent', async (label, used, other, parentId) => {
    await setup([contractPart, orderPart], { poId: 'po-1' })
    const right = vi.spyOn(api, used).mockResolvedValue({} as never)
    const wrong = vi.spyOn(api, other).mockResolvedValue({} as never)

    fireEvent.click((await openMenu(label))(/button\.edit/)!)
    await screen.findByLabelText('contract.installment_label')
    save()

    await waitFor(() =>
      expect(right).toHaveBeenCalledWith(parentId, 3, expect.objectContaining({ label })),
    )
    expect(wrong).not.toHaveBeenCalled()
  })

  it.each([
    ['Contract part', 'deleteScheduleItem', 'deletePOScheduleItem', 'c-9'],
    ['Order part', 'deletePOScheduleItem', 'deleteScheduleItem', 'po-1'],
  ] as const)('deletes "%s" through its own parent', async (label, used, other, parentId) => {
    await setup([contractPart, orderPart], { poId: 'po-1' })
    const right = vi.spyOn(api, used).mockResolvedValue(undefined)
    const wrong = vi.spyOn(api, other).mockResolvedValue(undefined)

    fireEvent.click((await openMenu(label))(/button\.delete/)!)
    fireEvent.click(await screen.findByRole('button', { name: 'button.delete' }))

    await waitFor(() => expect(right).toHaveBeenCalledWith(parentId, 3))
    expect(wrong).not.toHaveBeenCalled()
  })
})

describe('PaymentScheduleTab: paying', () => {
  async function openExecute(label = 'Down payment') {
    const entry = await openMenu(label)
    fireEvent.click(entry(/manual_execute/)!)
    await screen.findByText('pay.execute_title')
  }

  it('pays an instalment of a contract through the contract, also from the order page', async () => {
    const load = await setup(
      [
        instalment({ id: 's-c', contract_id: 'c-9', installment_no: 3, label: 'Contract part' }),
        instalment({
          id: 's-p',
          contract_id: null,
          po_id: 'po-1',
          installment_no: 3,
          label: 'Order part',
        }),
      ],
      { poId: 'po-1' },
    )
    const viaContract = vi.spyOn(api, 'executeScheduleItem').mockResolvedValue({} as never)
    const viaOrder = vi.spyOn(api, 'executePOScheduleItem').mockResolvedValue({} as never)

    await openExecute('Contract part')
    confirmPayment()

    await waitFor(() => expect(load).toHaveBeenCalledTimes(2))
    expect(viaContract).toHaveBeenCalledTimes(1)
    expect(viaContract).toHaveBeenCalledWith('c-9', 3, {
      payment_method: 'bank_transfer',
      invoice_timing: 'postpaid',
      invoice_id: undefined,
    })
    expect(viaOrder).not.toHaveBeenCalled()
  })

  it('pays an instalment of an order through the order', async () => {
    const load = await setup([instalment({ contract_id: null, po_id: 'po-1', installment_no: 3 })], {
      poId: 'po-1',
    })
    const viaOrder = vi.spyOn(api, 'executePOScheduleItem').mockResolvedValue({} as never)

    await openExecute()
    confirmPayment()

    await waitFor(() => expect(load).toHaveBeenCalledTimes(2))
    expect(viaOrder).toHaveBeenCalledWith(
      'po-1',
      3,
      expect.objectContaining({ invoice_timing: 'postpaid' }),
    )
  })

  it('says why a payment was refused and leaves the dialog open', async () => {
    const load = await setup()
    vi.spyOn(api, 'executeScheduleItem').mockRejectedValue(apiError(409, 'Bill not confirmed'))

    await openExecute()
    confirmPayment()

    expect(await screen.findByText('Bill not confirmed')).toBeInTheDocument()
    expect(screen.getByText('pay.execute_title')).toBeInTheDocument()
    expect(load).toHaveBeenCalledTimes(1)
  })

  async function fillPrepaid() {
    vi.spyOn(api, 'uploadDocument').mockResolvedValue({ id: 'doc-1' } as never)
    vi.spyOn(api, 'extractInvoice').mockResolvedValue({
      invoice_number: 'INV-77',
      invoice_date: '2026-04-03',
      subtotal: '2654.87',
      tax_amount: '345.13',
      total_amount: '3000.00',
    } as never)
    await openExecute()
    fireEvent.click(screen.getByText('pay.timing_prepaid'))
    chooseFile(screen.getByText('pay.invoice_file'), new File(['x'], 'invoice.pdf'))
    await waitFor(() =>
      expect(screen.getByLabelText('field.invoice_number')).toHaveValue('INV-77'),
    )
  }

  it('files the invoice under the supplier of the contract before it pays', async () => {
    await setup([instalment()])
    const invoice = vi
      .spyOn(api, 'createInvoice')
      .mockResolvedValue({ invoice: { id: 'inv-1' } } as never)
    const execute = vi.spyOn(api, 'executeScheduleItem').mockResolvedValue({} as never)

    await fillPrepaid()
    confirmPayment()

    await waitFor(() => expect(execute).toHaveBeenCalledTimes(1))
    expect(invoice).toHaveBeenCalledWith(
      expect.objectContaining({
        supplier_id: 'sup-contract',
        contract_id: 'c-1',
        currency: 'USD',
        invoice_number: 'INV-77',
        invoice_date: '2026-04-03',
        attachment_document_ids: ['doc-1'],
        lines: [
          {
            line_type: 'note',
            item_name: 'Down payment',
            qty: 1,
            unit_price: '2654.87',
            tax_amount: '345.13',
          },
        ],
      }),
    )
    expect(execute).toHaveBeenCalledWith('c-1', 1, {
      payment_method: 'bank_transfer',
      invoice_timing: 'prepaid',
      invoice_id: 'inv-1',
    })
  })

  it('does not pay when the invoice is refused', async () => {
    await setup([instalment()])
    vi.spyOn(api, 'createInvoice').mockRejectedValue(apiError(409, 'Invoice number exists'))
    const execute = vi.spyOn(api, 'executeScheduleItem').mockResolvedValue({} as never)

    await fillPrepaid()
    confirmPayment()

    expect(await screen.findByText('Invoice number exists')).toBeInTheDocument()
    expect(execute).not.toHaveBeenCalled()
  })

  describe('when the invoice was recorded but the payment failed', () => {
    async function failFirstPayment() {
      await setup([instalment()])
      const invoice = vi
        .spyOn(api, 'createInvoice')
        .mockResolvedValueOnce({ invoice: { id: 'inv-1' } } as never)
        .mockResolvedValueOnce({ invoice: { id: 'inv-2' } } as never)
      const execute = vi
        .spyOn(api, 'executeScheduleItem')
        .mockRejectedValueOnce(apiError(500, 'Payment failed'))
        .mockResolvedValue({} as never)
      const remove = vi.spyOn(api, 'deleteInvoice').mockResolvedValue(undefined)
      await fillPrepaid()
      confirmPayment()
      await screen.findByText('pay.invoice_already_filed')
      return { invoice, execute, remove }
    }

    it('pays with the same invoice on a retry, which cannot be changed silently', async () => {
      const { invoice, execute } = await failFirstPayment()

      expect(screen.getByLabelText('field.invoice_number')).toBeDisabled()
      expect(screen.getByLabelText('pay.invoice_subtotal')).toBeDisabled()
      await waitFor(() =>
        expect(screen.getByRole('button', { name: 'button.cancel' })).toBeEnabled(),
      )
      confirmPayment()

      await waitFor(() => expect(execute).toHaveBeenCalledTimes(2))
      expect(execute.mock.calls[1]).toEqual(execute.mock.calls[0])
      expect(invoice).toHaveBeenCalledTimes(1)
    })

    it('still knows the invoice after the dialog was closed', async () => {
      const { invoice, execute } = await failFirstPayment()
      const cancel = screen.getByRole('button', { name: 'button.cancel' })
      await waitFor(() => expect(cancel).toBeEnabled())
      fireEvent.click(cancel)
      await openExecute()

      expect(await screen.findByLabelText('field.invoice_number')).toHaveValue('INV-77')
      expect(screen.getByLabelText('pay.invoice_total')).toHaveValue('3000.00')
      confirmPayment()

      await waitFor(() => expect(execute).toHaveBeenCalledTimes(2))
      expect(execute.mock.calls[1][2]).toMatchObject({ invoice_id: 'inv-1' })
      expect(invoice).toHaveBeenCalledTimes(1)
    })

    it('replaces the invoice only after deleting it on request', async () => {
      const { invoice, execute, remove } = await failFirstPayment()
      fireEvent.click(screen.getByRole('button', { name: 'pay.invoice_discard' }))
      await waitFor(() => expect(screen.getByLabelText('field.invoice_number')).toBeEnabled())
      expect(remove).toHaveBeenCalledWith('inv-1')

      type(screen.getByLabelText('field.invoice_number'), 'INV-78')
      confirmPayment()

      await waitFor(() => expect(execute).toHaveBeenCalledTimes(2))
      expect(invoice.mock.calls[1][0]).toMatchObject({ invoice_number: 'INV-78' })
      expect(execute.mock.calls[1][2]).toMatchObject({ invoice_id: 'inv-2' })
    })

    it('keeps the invoice when the payment turns out to be recorded', async () => {
      const { remove } = await failFirstPayment()
      vi.mocked(api.getPaymentSchedule).mockResolvedValue(
        summary([instalment({ status: 'paid', invoice_id: 'inv-1' })]),
      )

      fireEvent.click(screen.getByRole('button', { name: 'pay.invoice_discard' }))

      expect(await screen.findByText(/pay\.invoice_in_use/)).toBeInTheDocument()
      expect(remove).not.toHaveBeenCalled()
    })
  })

  it('does not pay invoice-first when the order has no supplier', async () => {
    await setup([instalment({ contract_id: null, po_id: 'po-1' })], { poId: 'po-1' })
    vi.mocked(api.getPO).mockResolvedValue({ id: 'po-1', supplier_id: null } as never)
    const invoice = vi.spyOn(api, 'createInvoice')
    const execute = vi.spyOn(api, 'executePOScheduleItem')

    await fillPrepaid()
    confirmPayment()

    expect(await screen.findByText(/pay\.supplier_missing/)).toBeInTheDocument()
    expect(invoice).not.toHaveBeenCalled()
    expect(execute).not.toHaveBeenCalled()
  })
})

describe('PaymentScheduleTab: what each instalment allows', () => {
  const items = [
    instalment({ id: 's-open', label: 'Open' }),
    instalment({ id: 's-paid', installment_no: 2, label: 'Paid', status: 'paid' }),
    instalment({ id: 's-partly', installment_no: 3, label: 'Partly', status: 'partially_paid' }),
    instalment({ id: 's-busy', installment_no: 4, label: 'Busy' }),
    instalment({ id: 's-refused', installment_no: 5, label: 'Refused' }),
  ]
  const approvals = [
    approvalFor('s-busy', { id: 'a-busy', serial_number: 'SN-BUSY' }),
    approvalFor('s-refused', {
      id: 'a-refused',
      serial_number: 'SN-REFUSED',
      business_stage: 'rejected',
    }),
  ]
  const launchIn = (label: string) =>
    within(rowOf(label)).queryByRole('button', { name: /launch_single/ })

  it('locks what is paid or under approval, and reopens what was rejected', async () => {
    vi.mocked(feishuPaymentApi.listApprovals).mockResolvedValue(approvals)
    await setup(items)

    expect(feishuPaymentApi.listApprovals).toHaveBeenCalledWith({ contract_id: 'c-1' })
    for (const label of ['Open', 'Partly', 'Refused']) {
      expect(launchIn(label)).toBeInTheDocument()
      expect(within(rowOf(label)).getByRole('checkbox')).toBeEnabled()
    }
    for (const label of ['Paid', 'Busy']) {
      expect(launchIn(label)).not.toBeInTheDocument()
      expect(within(rowOf(label)).getByRole('checkbox')).toBeDisabled()
    }
    expect(
      within(rowOf('Paid')).queryByRole('button', { name: 'field.actions' }),
    ).not.toBeInTheDocument()

    const entry = await openMenu('Busy')
    expect(entry(/link_existing/)).toBeUndefined()
    for (const text of [/manual_execute/, /button\.edit/, /button\.delete/]) {
      expect(entry(text)).toHaveAttribute('aria-disabled', 'true')
    }
  })

  it('locks everything while the approvals are unknown, and unlocks after a retry', async () => {
    vi.mocked(feishuPaymentApi.listApprovals)
      .mockRejectedValueOnce(apiError(502, 'Gateway down'))
      .mockResolvedValue([])
    await setup([items[0]])

    expect(screen.getByText('pay.approvals_load_failed')).toBeInTheDocument()
    expect(screen.getByText('Gateway down')).toBeInTheDocument()
    expect(within(rowOf('Open')).getByText('pay.approval_unknown')).toBeInTheDocument()
    expect(launchIn('Open')).not.toBeInTheDocument()
    expect(within(rowOf('Open')).getByRole('checkbox')).toBeDisabled()
    expect(screen.getByRole('button', { name: /new_schedule/ })).toBeDisabled()
    const entry = await openMenu('Open')
    expect(entry(/link_existing/)).toBeUndefined()
    for (const text of [/manual_execute/, /button\.edit/, /button\.delete/]) {
      expect(entry(text)).toHaveAttribute('aria-disabled', 'true')
    }

    fireEvent.click(screen.getByRole('button', { name: 'error.retry' }))

    await waitFor(() => expect(launchIn('Open')).toBeInTheDocument())
    expect(screen.queryByText('pay.approvals_load_failed')).not.toBeInTheDocument()
    expect(within(rowOf('Open')).getByRole('checkbox')).toBeEnabled()
  })

  it('does not alarm a reader who may not see approvals', async () => {
    vi.mocked(feishuPaymentApi.listApprovals).mockRejectedValue(apiError(403, 'Forbidden'))
    await setup([items[0]], { contractId: 'c-1', canWrite: false })

    expect(screen.queryByText('pay.approvals_load_failed')).not.toBeInTheDocument()
    expect(within(rowOf('Open')).getByText('pay.approval_unknown')).toBeInTheDocument()
  })

  it('does not offer to delete an instalment that is partly paid', async () => {
    await setup([items[2]])

    const entry = await openMenu('Partly')
    expect(entry(/manual_execute/)).not.toHaveAttribute('aria-disabled', 'true')
    expect(entry(/button\.delete/)).toBeUndefined()
  })

  it('offers nothing that writes to a reader', async () => {
    vi.mocked(feishuPaymentApi.listApprovals).mockResolvedValue(approvals)
    await setup(items, { contractId: 'c-1', canWrite: false })

    expect(screen.queryByRole('checkbox')).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /new_schedule/ })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /launch_single/ })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'field.actions' })).not.toBeInTheDocument()
    // Reading the approval is still possible.
    fireEvent.click(screen.getByRole('button', { name: /SN-BUSY/ }))
    expect(await screen.findByText('feishu.payment.detail_drawer_title')).toBeInTheDocument()
  })

  it('launches one approval for exactly the instalments that were ticked', async () => {
    const prepare = vi
      .spyOn(feishuPaymentApi, 'prepareDraft')
      .mockReturnValue(new Promise(() => {}))
    await setup(items)

    fireEvent.click(within(rowOf('Open')).getByRole('checkbox'))
    fireEvent.click(within(rowOf('Partly')).getByRole('checkbox'))
    fireEvent.click(screen.getByRole('button', { name: /launch_merged/ }))

    await waitFor(() => expect(prepare).toHaveBeenCalledWith(['s-open', 's-partly']))
  })

  it('links an existing approval to the row and then shows it', async () => {
    vi.spyOn(feishuPaymentApi, 'listUnlinkedRemote').mockResolvedValue([])
    const link = vi
      .spyOn(feishuPaymentApi, 'linkExisting')
      .mockResolvedValue(approvalFor('s-open', { serial_number: 'SN-LINKED' }))
    const load = await setup(items)

    const entry = await openMenu('Open')
    fireEvent.click(entry(/link_existing/)!)
    type(await screen.findByPlaceholderText('feishu.payment.link_manual_code'), 'INST-1')
    fireEvent.click(screen.getByRole('button', { name: /feishu\.payment\.link_btn/ }))

    expect(await screen.findByText('SN-LINKED')).toBeInTheDocument()
    expect(link).toHaveBeenCalledWith('INST-1', ['s-open'])
    await waitFor(() => expect(load).toHaveBeenCalledTimes(2))
  })

  it('shows the totals and warns when the plan does not add up', async () => {
    vi.spyOn(api, 'getPaymentSchedule').mockResolvedValue({ ...summary(), total_mismatch: true })
    renderWithProviders(<PaymentScheduleTab contractId="c-1" currency="USD" canWrite />)

    expect(await screen.findByText('contract.mismatch_warning')).toBeInTheDocument()
    const total = (caption: string) => screen.getByText(caption).parentElement
    expect(total('contract.contract_total')).toHaveTextContent('$10,000.00')
    expect(total('contract.planned_total')).toHaveTextContent('$9,000.00')
    expect(total('contract.paid_total')).toHaveTextContent('$2,000.00')
    expect(total('contract.remaining')).toHaveTextContent('$7,000.00')
  })
})
