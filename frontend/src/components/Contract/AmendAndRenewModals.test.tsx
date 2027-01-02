import { fireEvent, screen, waitFor } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { api, type Contract } from '@/api'
import { apiError, deferred, setupStaticPopups, type, typeDate } from '@/test/antd'
import { renderWithProviders } from '@/test/utils'

import { AmendRecurringModal, RenewContractModal } from './AmendAndRenewModals'

const contract = {
  id: 'c-1',
  title: 'ACME rack rental',
  total_amount: '240000.00',
  estimated_period_amount: '20000.50',
  monthly_budget_cap: '25000.00',
  expiry_date: '2026-12-31',
} as unknown as Contract

const updated = { id: 'c-1', title: 'updated' } as unknown as Contract

setupStaticPopups()

beforeEach(() => {
  vi.restoreAllMocks()
})

describe('AmendRecurringModal', () => {
  function setup() {
    const onClose = vi.fn()
    const onSuccess = vi.fn()
    renderWithProviders(
      <AmendRecurringModal open contract={contract} onClose={onClose} onSuccess={onSuccess} />,
    )
    return { onClose, onSuccess }
  }

  it('sends the new terms and the reason, then hands the updated contract back', async () => {
    const amend = vi.spyOn(api, 'amendRecurringContract').mockResolvedValue(updated)
    const { onClose, onSuccess } = setup()

    type(screen.getByLabelText('recurring.amend_effective_period'), ' 2026-07 ')
    type(screen.getByLabelText('recurring.est_period_amount'), '23456.78')
    type(screen.getByLabelText('recurring.monthly_budget_cap'), '30000')
    fireEvent.click(screen.getByLabelText('recurring.amend_sync_schedules'))
    type(screen.getByLabelText('recurring.amend_reason'), '  two more racks  ')
    fireEvent.click(screen.getByRole('button', { name: 'OK' }))

    await waitFor(() => expect(onSuccess).toHaveBeenCalledWith(updated))
    expect(amend.mock.calls[0][0]).toBe('c-1')
    expect(amend.mock.calls[0][1]).toMatchObject({
      effective_period: '2026-07',
      estimated_period_amount: 23456.78,
      monthly_budget_cap: 30000,
      update_unconfirmed_schedules: false,
      change_reason: 'two more racks',
    })
    expect(onClose).toHaveBeenCalledTimes(1)
  })

  it('starts from the current terms, so an amount left alone is not changed', async () => {
    const amend = vi.spyOn(api, 'amendRecurringContract').mockResolvedValue(updated)
    setup()

    type(screen.getByLabelText('recurring.amend_reason'), 'rename only')
    fireEvent.click(screen.getByRole('button', { name: 'OK' }))

    await waitFor(() => expect(amend).toHaveBeenCalledTimes(1))
    expect(amend.mock.calls[0][1]).toMatchObject({
      estimated_period_amount: 20000.5,
      monthly_budget_cap: 25000,
      update_unconfirmed_schedules: true,
    })
  })

  it('refuses to amend without a reason', async () => {
    const amend = vi.spyOn(api, 'amendRecurringContract').mockResolvedValue(updated)
    const { onClose } = setup()

    fireEvent.click(screen.getByRole('button', { name: 'OK' }))

    expect(await screen.findByText('common.required')).toBeInTheDocument()
    expect(amend).not.toHaveBeenCalled()
    expect(onClose).not.toHaveBeenCalled()
  })

  it('shows why the backend refused, and stays open for a retry', async () => {
    vi.spyOn(api, 'amendRecurringContract').mockRejectedValue(
      apiError(409, 'Contract is no longer active'),
    )
    const { onClose, onSuccess } = setup()

    type(screen.getByLabelText('recurring.amend_reason'), 'more racks')
    fireEvent.click(screen.getByRole('button', { name: 'OK' }))

    expect(await screen.findByText('Contract is no longer active')).toBeInTheDocument()
    expect(onSuccess).not.toHaveBeenCalled()
    expect(onClose).not.toHaveBeenCalled()
    expect(screen.getByLabelText('recurring.amend_reason')).toHaveValue('more racks')
  })
})

describe('RenewContractModal', () => {
  function setup(source: Contract = contract) {
    const onClose = vi.fn()
    const onRenewed = vi.fn()
    renderWithProviders(
      <RenewContractModal open contract={source} onClose={onClose} onRenewed={onRenewed} />,
    )
    return { onClose, onRenewed }
  }

  it('proposes the year that starts the day after the old contract ends', async () => {
    const renew = vi.spyOn(api, 'renewRecurringContract').mockResolvedValue(updated)
    const { onClose, onRenewed } = setup()

    fireEvent.click(screen.getByRole('button', { name: 'OK' }))

    await waitFor(() => expect(onRenewed).toHaveBeenCalledWith(updated))
    expect(renew.mock.calls[0][0]).toBe('c-1')
    expect(renew.mock.calls[0][1]).toMatchObject({
      title: 'ACME rack rental',
      effective_date: '2027-01-01',
      expiry_date: '2027-12-31',
      estimated_period_amount: 20000.5,
      monthly_budget_cap: 25000,
      auto_generate_schedules: true,
    })
    expect(onClose).toHaveBeenCalledTimes(1)
  })

  it('sends the renewal terms as the buyer changed them', async () => {
    const renew = vi.spyOn(api, 'renewRecurringContract').mockResolvedValue(updated)
    setup()

    type(screen.getByLabelText('field.title'), ' ACME rack rental 2027 ')
    typeDate(screen.getByLabelText('field.effective_date'), '2027-02-01')
    typeDate(screen.getByLabelText('field.expiry_date'), '2027-07-31')
    type(screen.getByLabelText('recurring.est_period_amount'), '19999.99')
    fireEvent.click(screen.getByLabelText('recurring.auto_generate_schedules'))
    fireEvent.click(screen.getByRole('button', { name: 'OK' }))

    await waitFor(() => expect(renew).toHaveBeenCalledTimes(1))
    expect(renew.mock.calls[0][1]).toMatchObject({
      title: 'ACME rack rental 2027',
      effective_date: '2027-02-01',
      expiry_date: '2027-07-31',
      estimated_period_amount: 19999.99,
      auto_generate_schedules: false,
    })
  })

  it('creates one renewal even when OK is clicked twice', async () => {
    const pending = deferred<Contract>()
    const renew = vi.spyOn(api, 'renewRecurringContract').mockReturnValue(pending.promise)
    const { onRenewed } = setup()

    const ok = screen.getByRole('button', { name: 'OK' })
    fireEvent.click(ok)
    await waitFor(() => expect(renew).toHaveBeenCalledTimes(1))
    fireEvent.click(ok)
    pending.resolve(updated)

    await waitFor(() => expect(onRenewed).toHaveBeenCalledTimes(1))
    expect(renew).toHaveBeenCalledTimes(1)
  })

  it('requires a title and reports a refused renewal', async () => {
    const renew = vi
      .spyOn(api, 'renewRecurringContract')
      .mockRejectedValue(apiError(409, 'Already renewed'))
    const { onClose, onRenewed } = setup()

    type(screen.getByLabelText('field.title'), '')
    fireEvent.click(screen.getByRole('button', { name: 'OK' }))
    await waitFor(() => expect(screen.getByLabelText('field.title')).toBeInvalid())
    expect(renew).not.toHaveBeenCalled()

    type(screen.getByLabelText('field.title'), 'ACME rack rental')
    fireEvent.click(screen.getByRole('button', { name: 'OK' }))
    expect(await screen.findByText('Already renewed')).toBeInTheDocument()
    expect(onRenewed).not.toHaveBeenCalled()
    expect(onClose).not.toHaveBeenCalled()
  })
})
