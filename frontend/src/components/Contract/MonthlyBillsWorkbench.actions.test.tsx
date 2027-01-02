import { fireEvent, screen, waitFor, within } from '@testing-library/react'
import dayjs from 'dayjs'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { api, type MonthlyBill } from '@/api'
import { feishuPaymentApi } from '@/api/feishuPayment'
import { useAuth } from '@/auth/useAuth'
import { apiError, chooseFile, setupStaticPopups, type } from '@/test/antd'
import { renderWithProviders } from '@/test/utils'

import { MonthlyBillsWorkbench, type MonthlyBillsWorkbenchProps } from './MonthlyBillsWorkbench'

function bill(patch: Partial<MonthlyBill> = {}): MonthlyBill {
  return {
    schedule_id: 'b-1',
    contract_id: 'c-1',
    contract_number: 'ACME-2026-001',
    contract_title: 'Racks',
    service_category: 'idc',
    billing_mode: 'fixed',
    billing_cycle: 'monthly',
    supplier_id: 'sup-1',
    supplier_name: 'ACME Hosting',
    company_id: 'co-1',
    company_name: '示例公司',
    cost_center_id: null,
    cost_center_name: null,
    owner_id: 'u-owner',
    owner_name: 'Olivia',
    currency: 'CNY',
    installment_no: 1,
    billing_period: '2026-05',
    bill_number: null,
    label: '2026-05',
    planned_amount: '20000',
    confirmed_amount: null,
    effective_amount: '20000',
    actual_amount: null,
    monthly_budget_cap: null,
    prev_period_amount: null,
    planned_date: null,
    status: 'planned',
    service_confirmed_at: null,
    service_confirmed_by_name: null,
    service_confirm_note: null,
    bill_document_id: null,
    invoice_id: null,
    payment_record_id: null,
    exception_status: 'none',
    exception_reasons_json: null,
    active_approval_instance_id: null,
    confirmation_version: 0,
    feishu_approval_serial: null,
    feishu_approval_stage: null,
    auto_confirm_fixed: false,
    ...patch,
  }
}

const confirmed = { service_confirmed_at: '2026-05-31T00:00:00Z' }

const usage = (patch: Partial<MonthlyBill> = {}) =>
  bill({
    contract_title: 'Bandwidth',
    billing_mode: 'usage_based',
    planned_amount: '800',
    effective_amount: '800',
    monthly_budget_cap: '1000',
    ...patch,
  })

function signIn(role: string, id = 'u-1') {
  useAuth.setState({ user: { id, role } as never, initialized: true })
}

setupStaticPopups()

beforeEach(() => {
  vi.restoreAllMocks()
  signIn('it_buyer')
})

async function setup(rows: MonthlyBill[], props: MonthlyBillsWorkbenchProps = {}) {
  const list = vi.spyOn(api, 'listRecurringBills').mockResolvedValue(rows)
  renderWithProviders(<MonthlyBillsWorkbench {...props} />)
  await screen.findByText(rows[0].contract_title)
  return list
}

const rowOf = (title: string) => screen.getByText(title).closest('tr')!
const buttonIn = (title: string, name: RegExp) =>
  within(rowOf(title)).queryByRole('button', { name })
const tick = (title: string) => fireEvent.click(within(rowOf(title)).getByRole('checkbox'))
const amountInput = () => screen.getByRole('spinbutton', { name: 'recurring.confirmed_amount_label' })
const dialogOk = () =>
  fireEvent.click(
    within(screen.getByRole('dialog')).getByRole('button', { name: /recurring\.btn_confirm/ }),
  )

async function openMenu(title: string) {
  fireEvent.click(within(rowOf(title)).getByRole('button', { name: 'more' }))
  const entries = await screen.findAllByRole('menuitem')
  return (text: RegExp) => entries.find((el) => text.test(el.textContent ?? ''))
}

describe('MonthlyBillsWorkbench: who may do what', () => {
  const rows = [
    bill({ schedule_id: 'b-new', contract_title: 'New' }),
    usage({ schedule_id: 'b-usage', contract_title: 'Usage' }),
    bill({ schedule_id: 'b-ready', contract_title: 'Ready', ...confirmed }),
    bill({
      schedule_id: 'b-exc',
      contract_title: 'Exception',
      exception_status: 'pending_approval',
      ...confirmed,
    }),
    usage({
      schedule_id: 'b-back',
      contract_title: 'Returned',
      exception_status: 'returned',
      service_confirm_note: 'no meter reading',
      ...confirmed,
    }),
    bill({
      schedule_id: 'b-paying',
      contract_title: 'Paying',
      feishu_approval_stage: 'in_review',
      feishu_approval_serial: 'SN-1',
      ...confirmed,
    }),
    bill({ schedule_id: 'b-paid', contract_title: 'Settled', status: 'paid', ...confirmed }),
  ]

  function actions() {
    return Object.fromEntries(
      rows.map((r) => [
        r.contract_title,
        ['btn_confirm', 'btn_verify_amount', 'btn_resubmit', 'btn_pay'].filter((name) =>
          buttonIn(r.contract_title, new RegExp(`recurring\\.${name}`)),
        ),
      ]),
    )
  }

  it('gives a buyer the one next step of every bill, and pays only what is confirmed', async () => {
    await setup(rows)

    expect(actions()).toEqual({
      New: ['btn_confirm'],
      Usage: ['btn_verify_amount'],
      Ready: ['btn_pay'],
      Exception: [],
      Returned: ['btn_resubmit'],
      Paying: [],
      Settled: [],
    })
    expect(rowOf('Returned')).toHaveTextContent('no meter reading')
    expect(rowOf('Paying')).toHaveTextContent('SN-1')
    expect(rowOf('Settled')).toHaveTextContent('recurring.pending_invoice_tag')
  })

  it('lets the owner of a service confirm but not pay', async () => {
    signIn('requester', 'u-owner')
    await setup(rows)

    expect(actions()).toMatchObject({
      New: ['btn_confirm'],
      Usage: ['btn_verify_amount'],
      Ready: [],
      Returned: ['btn_resubmit'],
    })
    tick('Ready')
    expect(screen.queryByRole('button', { name: /btn_merge_pay/ })).not.toBeInTheDocument()
  })

  it('lets a collaborator confirm the shared service only', async () => {
    signIn('requester', 'u-helper')
    await setup([
      bill({ contract_title: 'Shared', collaborator_ids: ['u-helper'] }),
      bill({ schedule_id: 'b-2', contract_title: 'Foreign' }),
    ])

    expect(buttonIn('Shared', /btn_confirm/)).toBeInTheDocument()
    expect(within(rowOf('Foreign')).queryByRole('button')).not.toBeInTheDocument()
    tick('Foreign')
    expect(screen.queryByRole('button', { name: /btn_batch_confirm/ })).not.toBeInTheDocument()
  })
})

describe('MonthlyBillsWorkbench: confirming', () => {
  it('confirms a fixed bill and can take it back', async () => {
    const list = await setup([bill()])
    vi.spyOn(api, 'confirmServiceBill').mockResolvedValue({} as never)
    const undo = vi.spyOn(api, 'unconfirmServiceBill').mockResolvedValue({} as never)

    fireEvent.click(buttonIn('Racks', /btn_confirm/)!)
    fireEvent.click(await screen.findByRole('button', { name: /undo/i }))

    await waitFor(() => expect(list).toHaveBeenCalledTimes(3))
    expect(undo).toHaveBeenCalledWith('b-1')
  })

  it('says why the confirmation could not be taken back', async () => {
    const list = await setup([bill()])
    vi.spyOn(api, 'confirmServiceBill').mockResolvedValue({} as never)
    vi.spyOn(api, 'unconfirmServiceBill').mockRejectedValue(apiError(409, 'Payment has started'))

    fireEvent.click(buttonIn('Racks', /btn_confirm/)!)
    fireEvent.click(await screen.findByRole('button', { name: /undo/i }))

    expect(await screen.findByText('Payment has started')).toBeInTheDocument()
    // Somebody else moved the bill on, so the list on screen is out of date.
    await waitFor(() => expect(list).toHaveBeenCalledTimes(3))
  })

  it('says why a confirmation was refused and offers no undo', async () => {
    const list = await setup([bill()])
    vi.spyOn(api, 'confirmServiceBill').mockRejectedValue(apiError(403, 'Not your service'))

    fireEvent.click(buttonIn('Racks', /btn_confirm/)!)

    expect(await screen.findByText('Not your service')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /undo/i })).not.toBeInTheDocument()
    expect(list).toHaveBeenCalledTimes(1)
  })

  it('sends the measured amount, period, number, document and note of a usage bill', async () => {
    const list = await setup([usage()])
    const confirm = vi.spyOn(api, 'confirmServiceBill').mockResolvedValue({} as never)
    const upload = vi.spyOn(api, 'uploadDocument').mockResolvedValue({ id: 'doc-1' } as never)

    fireEvent.click(buttonIn('Bandwidth', /btn_verify_amount/)!)
    expect(screen.getByLabelText('recurring.billing_period_label')).toHaveValue('2026-05')
    type(screen.getByLabelText('recurring.billing_period_label'), ' 2026-04 ')
    type(amountInput(), '876.54')
    type(screen.getByLabelText('recurring.bill_number_label'), ' B-77 ')
    type(screen.getByLabelText('recurring.confirm_note_label'), ' metered ')
    const file = new File(['x'], 'meter.pdf')
    chooseFile(screen.getByRole('button', { name: /bill_doc_choose/ }), file)
    await screen.findByRole('button', { name: /bill_doc_replace/ })
    dialogOk()

    await waitFor(() => expect(list).toHaveBeenCalledTimes(2))
    expect(upload).toHaveBeenCalledWith(file, 'general')
    expect(confirm).toHaveBeenCalledWith('b-1', {
      confirmed_amount: 876.54,
      billing_period: '2026-04',
      bill_number: 'B-77',
      bill_document_id: 'doc-1',
      note: 'metered',
    })
  })

  it('refuses a missing amount, an unexplained overrun and a malformed period', async () => {
    await setup([usage()])
    const confirm = vi.spyOn(api, 'confirmServiceBill').mockResolvedValue({} as never)
    fireEvent.click(buttonIn('Bandwidth', /btn_verify_amount/)!)
    const amount = amountInput()

    type(amount, '')
    dialogOk()
    expect(await screen.findByText('recurring.enter_valid_amount')).toBeInTheDocument()

    type(amount, '1000')
    expect(screen.queryByText('recurring.live_over_cap_hint')).not.toBeInTheDocument()
    type(amount, '1000.01')
    expect(screen.getByText('recurring.live_over_cap_hint')).toBeInTheDocument()
    dialogOk()
    expect(await screen.findByText('recurring.over_cap_note_required')).toBeInTheDocument()

    type(screen.getByLabelText('recurring.confirm_note_label'), 'traffic peak')
    type(screen.getByLabelText('recurring.billing_period_label'), 'May 2026')
    dialogOk()
    expect(await screen.findByText('recurring.period_format_hint')).toBeInTheDocument()
    expect(confirm).not.toHaveBeenCalled()

    type(screen.getByLabelText('recurring.billing_period_label'), '2026-Q2')
    dialogOk()
    await waitFor(() => expect(confirm).toHaveBeenCalledTimes(1))
    expect(confirm.mock.calls[0][1]).toMatchObject({
      confirmed_amount: 1000.01,
      billing_period: '2026-Q2',
      note: 'traffic peak',
    })
  })

  it('resubmits a returned bill from its last amount and keeps the dialog on refusal', async () => {
    await setup([usage({ exception_status: 'returned', confirmed_amount: '950.5', ...confirmed })])
    const confirm = vi
      .spyOn(api, 'confirmServiceBill')
      .mockRejectedValue(apiError(409, 'Approval still open'))

    fireEvent.click(buttonIn('Bandwidth', /btn_resubmit/)!)
    dialogOk()

    expect(await screen.findByText('Approval still open')).toBeInTheDocument()
    expect(confirm.mock.calls[0][1]).toMatchObject({ confirmed_amount: 950.5 })
    expect(amountInput()).toHaveValue('950.5')
  })

  it('takes a confirmation back from the menu, and reports a refusal', async () => {
    const list = await setup([bill(confirmed)])
    const undo = vi
      .spyOn(api, 'unconfirmServiceBill')
      .mockRejectedValueOnce(apiError(409, 'Payment has started'))
      .mockResolvedValueOnce({} as never)

    const entry = await openMenu('Racks')
    fireEvent.click(entry(/undo_confirm/)!)
    expect(await screen.findByText('Payment has started')).toBeInTheDocument()
    expect(list).toHaveBeenCalledTimes(1)

    fireEvent.click(entry(/undo_confirm/)!)
    await waitFor(() => expect(list).toHaveBeenCalledTimes(2))
    expect(undo).toHaveBeenCalledWith('b-1')
  })

  it('refuses a malformed billing period and shows a server refusal', async () => {
    await setup([bill()])
    const update = vi
      .spyOn(api, 'updateBillBillingPeriod')
      .mockRejectedValue(apiError(409, 'Period already billed'))

    fireEvent.click(buttonIn('Racks', /edit_billing_period/)!)
    const input = await screen.findByLabelText('recurring.billing_period_label')
    type(input, '2026/04')
    fireEvent.click(screen.getByRole('button', { name: 'button.save' }))
    expect(await screen.findByText('recurring.period_format_hint')).toBeInTheDocument()
    expect(update).not.toHaveBeenCalled()

    type(input, '2026-04')
    fireEvent.click(screen.getByRole('button', { name: 'button.save' }))
    expect(await screen.findByText('Period already billed')).toBeInTheDocument()
    expect(update).toHaveBeenCalledWith('b-1', '2026-04')
    expect(input).toBeInTheDocument()
  })
})

describe('MonthlyBillsWorkbench: several bills at once', () => {
  const rows = [
    bill({ schedule_id: 'b-new', contract_title: 'New' }),
    usage({ schedule_id: 'b-usage', contract_title: 'Usage' }),
    bill({ schedule_id: 'b-ready', contract_title: 'Ready', ...confirmed }),
    bill({ schedule_id: 'b-paid', contract_title: 'Settled', status: 'paid', ...confirmed }),
  ]

  it('batch-confirms only fixed bills that are still open', async () => {
    const list = await setup(rows)
    const batch = vi.spyOn(api, 'batchConfirmRecurringBills').mockResolvedValue([])

    tick('Usage')
    fireEvent.click(screen.getByRole('button', { name: /btn_batch_confirm/ }))
    expect(await screen.findByText('recurring.select_fixed_to_confirm')).toBeInTheDocument()
    expect(batch).not.toHaveBeenCalled()

    for (const title of ['New', 'Ready', 'Settled']) tick(title)
    fireEvent.click(screen.getByRole('button', { name: /btn_batch_confirm/ }))
    await waitFor(() => expect(list).toHaveBeenCalledTimes(2))
    expect(batch).toHaveBeenCalledWith({ schedule_ids: ['b-new'] })
    // Nothing stays ticked, so the next batch starts empty.
    expect(screen.queryByRole('button', { name: /btn_batch_confirm/ })).not.toBeInTheDocument()
  })

  it('moves the period of unpaid bills back a month and keeps the choice on failure', async () => {
    await setup(rows)
    const shift = vi
      .spyOn(api, 'batchUpdateBillingPeriods')
      .mockRejectedValue(apiError(409, 'Period taken'))

    tick('New')
    tick('Settled')
    fireEvent.click(screen.getByRole('button', { name: /btn_shift_period_minus1/ }))

    expect(await screen.findByText('Period taken')).toBeInTheDocument()
    expect(shift).toHaveBeenCalledWith({ schedule_ids: ['b-new'], month_offset: -1 })
    expect(within(rowOf('New')).getByRole('checkbox')).toBeChecked()
  })

  it('merges only confirmed, unpaid bills into one payment', async () => {
    await setup([
      ...rows,
      bill({
        schedule_id: 'b-exc',
        contract_title: 'Exception',
        exception_status: 'pending_approval',
        ...confirmed,
      }),
      bill({
        schedule_id: 'b-paying',
        contract_title: 'Paying',
        feishu_approval_stage: 'finance_review',
        ...confirmed,
      }),
      bill({ schedule_id: 'b-ready-2', contract_title: 'Ready too', ...confirmed }),
    ])
    const prepare = vi
      .spyOn(feishuPaymentApi, 'prepareDraft')
      .mockReturnValue(new Promise(() => {}))

    for (const title of ['New', 'Ready', 'Settled', 'Exception', 'Paying', 'Ready too']) tick(title)
    fireEvent.click(screen.getByRole('button', { name: /btn_merge_pay/ }))

    await waitFor(() => expect(prepare).toHaveBeenCalledWith(['b-ready', 'b-ready-2']))
  })
})

describe('MonthlyBillsWorkbench: what is listed', () => {
  it('loads the month on screen, or every bill of the contract it is embedded in', async () => {
    const month = dayjs().format('YYYY-MM')
    const previous = dayjs(`${month}-01`).subtract(1, 'month').format('YYYY-MM')
    const list = await setup([bill()])
    expect(list).toHaveBeenLastCalledWith({ billing_period: month })

    fireEvent.click(screen.getByRole('button', { name: 'left' }))
    await waitFor(() => expect(list).toHaveBeenLastCalledWith({ billing_period: previous }))
    expect(screen.getByText(previous)).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'right' }))
    await waitFor(() => expect(list).toHaveBeenLastCalledWith({ billing_period: month }))
  })

  it('counts what still needs action for the contract tab', async () => {
    const onCountChange = vi.fn()
    const list = await setup(
      [
        bill(),
        bill({ schedule_id: 'b-2', exception_status: 'rejected', contract_title: 'A', ...confirmed }),
        bill({ schedule_id: 'b-3', contract_title: 'B', ...confirmed }),
        bill({ schedule_id: 'b-4', contract_title: 'C', status: 'paid' }),
      ],
      { contractId: 'c-1', onCountChange },
    )

    expect(list).toHaveBeenCalledWith({ contract_id: 'c-1' })
    expect(onCountChange).toHaveBeenLastCalledWith(2)
    expect(screen.queryByRole('button', { name: 'left' })).not.toBeInTheDocument()

    // The filter shows exactly what the tab counts.
    fireEvent.click(screen.getByText('recurring.filter_pending'))
    expect(screen.getByText('Racks')).toBeInTheDocument()
    expect(screen.getByText('A')).toBeInTheDocument()
    expect(screen.queryByText('B')).not.toBeInTheDocument()
    expect(screen.queryByText('C')).not.toBeInTheDocument()
  })

  it('filters down to open bills and to exceptions, and shows an overrun of the cap', async () => {
    await setup([
      bill({ contract_title: 'New' }),
      usage({ schedule_id: 'b-2', contract_title: 'Over', effective_amount: '1200', ...confirmed }),
      usage({
        schedule_id: 'b-3',
        contract_title: 'Flagged',
        exception_status: 'warn_only',
        ...confirmed,
      }),
    ])
    expect(rowOf('Over')).toHaveTextContent('¥1,200.00')
    expect(rowOf('Over')).toHaveTextContent('recurring.over_cap_diff')
    expect(rowOf('Flagged')).toHaveTextContent('¥1,000.00')

    fireEvent.click(screen.getByText('recurring.filter_pending'))
    expect(screen.getByText('New')).toBeInTheDocument()
    expect(screen.queryByText('Over')).not.toBeInTheDocument()
    fireEvent.click(screen.getByText('recurring.filter_exception'))
    expect(screen.getByText('Flagged')).toBeInTheDocument()
    expect(screen.queryByText('New')).not.toBeInTheDocument()
  })

  it('reports a failed load', async () => {
    vi.spyOn(api, 'listRecurringBills').mockRejectedValue(apiError(500, 'Database is down'))
    renderWithProviders(<MonthlyBillsWorkbench />)

    expect(await screen.findByText('Database is down')).toBeInTheDocument()
  })
})
