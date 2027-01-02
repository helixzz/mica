import { fireEvent, screen, waitFor } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { api, type Contract } from '@/api'
import { apiError, deferred, pickOption, setupStaticPopups, type, typeDate } from '@/test/antd'
import { renderWithProviders } from '@/test/utils'

import { RecurringContractModal } from './RecurringContractModal'

const created = { id: 'c-new' } as unknown as Contract

setupStaticPopups()

beforeEach(() => {
  vi.restoreAllMocks()
  vi.spyOn(api, 'suppliers').mockResolvedValue([{ id: 'sup-1', name: 'ACME Hosting' }] as never)
  vi.spyOn(api, 'companies').mockResolvedValue([{ id: 'co-1', name_zh: '示例公司' }] as never)
  vi.spyOn(api, 'departments').mockResolvedValue([{ id: 'd-1', name_zh: 'IT' }] as never)
  vi.spyOn(api, 'listCostCenters').mockResolvedValue([{ id: 'cc-1', label_zh: 'Ops' }] as never)
  vi.spyOn(api, 'listLookupValues').mockResolvedValue([{ id: 'ex-1', label_zh: 'Rent' }] as never)
  vi.spyOn(api, 'getCategoryTree').mockResolvedValue([])
  vi.spyOn(api, 'listProxyCandidates').mockResolvedValue([
    { id: 'u-1', display_name: 'Alice' },
    { id: 'u-2', display_name: 'Bob' },
  ] as never)
})

function setup() {
  const onClose = vi.fn()
  const onCreated = vi.fn()
  renderWithProviders(<RecurringContractModal open onClose={onClose} onCreated={onCreated} />)
  return { onClose, onCreated }
}

const save = () => fireEvent.click(screen.getByRole('button', { name: 'button.save' }))

async function fillRequired(amount = '20000.50') {
  type(screen.getByLabelText('field.title'), ' ACME rack rental ')
  await pickOption(screen.getByLabelText('field.supplier'), 'ACME Hosting')
  await pickOption(screen.getByLabelText('pr.company_label'), '示例公司')
  await pickOption(screen.getByLabelText('field.department'), 'IT')
  await pickOption(screen.getByLabelText('pr.cost_center_label'), 'Ops')
  await pickOption(screen.getByLabelText('recurring.owner_label'), 'Alice')
  type(screen.getByLabelText('recurring.fixed_period_amount'), amount)
}

describe('RecurringContractModal', () => {
  it('creates the contract with exactly the terms that were entered', async () => {
    const create = vi.spyOn(api, 'createContract').mockResolvedValue(created)
    const { onClose, onCreated } = setup()

    await fillRequired()
    type(screen.getByLabelText('recurring.monthly_budget_cap'), '25000')
    type(screen.getByLabelText('recurring.contract_total_est'), '240006')
    type(screen.getByLabelText('recurring.billing_day'), '15')
    typeDate(screen.getByLabelText('field.effective_date'), '2026-03-01')
    typeDate(screen.getByLabelText('field.expiry_date'), '2027-02-28')
    await pickOption(screen.getByLabelText('recurring.billing_cycle'), 'recurring.cycle_quarterly')
    await pickOption(screen.getByLabelText('field.currency'), 'USD')
    await pickOption(screen.getByLabelText('recurring.collaborators_label'), 'Bob')
    type(screen.getByLabelText('recurring.mom_pct'), '20')
    type(screen.getByLabelText('recurring.mom_abs'), '2000')
    type(screen.getByLabelText('field.notes'), ' paid in arrears ')
    save()

    await waitFor(() => expect(onCreated).toHaveBeenCalledWith(created))
    expect(create).toHaveBeenCalledWith({
      contract_type: 'recurring_service',
      title: 'ACME rack rental',
      contract_number: null,
      supplier_id: 'sup-1',
      company_id: 'co-1',
      department_id: 'd-1',
      cost_center_id: 'cc-1',
      expense_type_id: null,
      procurement_category_id: null,
      owner_id: 'u-1',
      collaborator_ids: ['u-2'],
      service_category: 'idc',
      billing_mode: 'fixed',
      billing_cycle: 'quarterly',
      billing_day: 15,
      currency: 'USD',
      estimated_period_amount: 20000.5,
      monthly_budget_cap: 25000,
      total_amount: 240006,
      mom_increase_pct_threshold: 20,
      mom_increase_min_abs_cny: 2000,
      exception_approval_mode: 'auto_threshold',
      auto_confirm_fixed: false,
      is_uncapped: false,
      renewal_reminder_days: 60,
      signed_date: null,
      effective_date: '2026-03-01',
      expiry_date: '2027-02-28',
      notes: 'paid in arrears',
      auto_generate_schedules: true,
    })
    expect(onClose).toHaveBeenCalledTimes(1)
  })

  it('names what is missing and sends nothing', async () => {
    const create = vi.spyOn(api, 'createContract').mockResolvedValue(created)
    const { onClose } = setup()

    save()

    // title, supplier, company, department, cost centre, owner, period amount
    await waitFor(() => expect(screen.getAllByText('common.required')).toHaveLength(7))
    expect(create).not.toHaveBeenCalled()
    expect(onClose).not.toHaveBeenCalled()
  })

  it('turns automatic confirmation on only after the buyer accepts what it means', async () => {
    const create = vi.spyOn(api, 'createContract').mockRejectedValue(apiError(400, 'try again'))
    setup()
    await fillRequired()
    const toggle = screen.getByLabelText(/recurring\.auto_confirm_fixed/)

    fireEvent.click(toggle)
    expect(await screen.findByText('recurring.auto_confirm_modal_p1')).toBeInTheDocument()
    expect(toggle).not.toBeChecked()
    save()
    await waitFor(() => expect(create).toHaveBeenCalledTimes(1))
    expect(create.mock.calls[0][0]).toMatchObject({ auto_confirm_fixed: false })
    await screen.findByText('try again')

    fireEvent.click(screen.getByText('recurring.auto_confirm_modal_ok'))
    await waitFor(() => expect(toggle).toBeChecked())
    save()
    await waitFor(() => expect(create).toHaveBeenCalledTimes(2))
    expect(create.mock.calls[1][0]).toMatchObject({ auto_confirm_fixed: true })

    fireEvent.click(toggle)
    expect(toggle).not.toBeChecked()
  })

  it('never confirms usage-based bills automatically, even if it was switched on before', async () => {
    const create = vi.spyOn(api, 'createContract').mockResolvedValue(created)
    setup()
    await fillRequired('800')
    fireEvent.click(screen.getByLabelText(/recurring\.auto_confirm_fixed/))
    fireEvent.click(await screen.findByText('recurring.auto_confirm_modal_ok'))

    await pickOption(screen.getByLabelText('recurring.billing_mode'), 'recurring.mode_usage')
    await waitFor(() =>
      expect(screen.queryByLabelText(/recurring\.auto_confirm_fixed/)).not.toBeInTheDocument(),
    )
    expect(screen.getByLabelText('recurring.est_period_amount')).toHaveValue('800')
    save()

    await waitFor(() => expect(create).toHaveBeenCalledTimes(1))
    expect(create.mock.calls[0][0]).toMatchObject({
      billing_mode: 'usage_based',
      estimated_period_amount: 800,
      auto_confirm_fixed: false,
    })
  })

  it('creates one contract on a double click and reports a refusal without closing', async () => {
    const pending = deferred<Contract>()
    const create = vi.spyOn(api, 'createContract').mockReturnValue(pending.promise)
    const { onClose, onCreated } = setup()
    await fillRequired()

    save()
    await waitFor(() => expect(create).toHaveBeenCalledTimes(1))
    fireEvent.click(screen.getByRole('button', { name: /button\.save/ }))
    pending.reject(apiError(409, 'Contract number already used'))

    expect(await screen.findByText('Contract number already used')).toBeInTheDocument()
    expect(create).toHaveBeenCalledTimes(1)
    expect(onCreated).not.toHaveBeenCalled()
    expect(onClose).not.toHaveBeenCalled()
  })
})
