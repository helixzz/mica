import { fireEvent, screen, waitFor } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { api, type MonthlyBill } from '@/api'
import { useAuth } from '@/auth/useAuth'
import { MonthlyBillsWorkbench } from '@/components/Contract/MonthlyBillsWorkbench'
import { renderWithProviders } from '@/test/utils'

const sampleFixedBill: MonthlyBill = {
  schedule_id: 'sched-1',
  contract_id: 'c-1',
  contract_number: 'CON-2026-001',
  contract_title: '张江 IDC 机柜月租',
  service_category: 'idc',
  billing_mode: 'fixed',
  billing_cycle: 'monthly',
  supplier_id: 'sup-1',
  supplier_name: 'IDC 运营商',
  company_id: 'co-1',
  company_name: '北京公司',
  cost_center_id: 'cc-1',
  cost_center_name: '运维中心',
  owner_id: 'u-it',
  owner_name: '李运维',
  currency: 'CNY',
  installment_no: 1,
  billing_period: '2026-12',
  bill_number: 'ACMEIV20261209001',
  label: '2026-12',
  planned_amount: '20000',
  confirmed_amount: null,
  effective_amount: '20000',
  actual_amount: null,
  monthly_budget_cap: '25000',
  prev_period_amount: null,
  planned_date: '2026-12-15',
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
}

describe('MonthlyBillsWorkbench', () => {
  beforeEach(() => {
    vi.restoreAllMocks()
    useAuth.setState({
      user: {
        id: 'u-it',
        username: 'itops',
        email: 'it@mica.local',
        display_name: '李运维',
        role: 'it_specialist',
        company_id: 'co-1',
        department_id: 'd-1',
        preferred_locale: 'zh-CN',
        is_active: true,
      },
      initialized: true,
    })
  })

  it('renders recurring bill with bill_number and confirms fixed rent in one click', async () => {
    vi.spyOn(api, 'listRecurringBills').mockResolvedValue([sampleFixedBill])
    const confirmSpy = vi
      .spyOn(api, 'confirmServiceBill')
      .mockResolvedValue({} as never)

    renderWithProviders(<MonthlyBillsWorkbench />)

    expect(await screen.findByText('张江 IDC 机柜月租')).toBeInTheDocument()
    expect(screen.getByText('ACMEIV20261209001')).toBeInTheDocument()

    const confirmBtn = screen.getByRole('button', { name: /确认|Confirm/i })
    fireEvent.click(confirmBtn)

    await waitFor(() => {
      expect(confirmSpy).toHaveBeenCalledWith('sched-1', {})
    })
  })

  it('edits billing period for arrears billing', async () => {
    vi.spyOn(api, 'listRecurringBills').mockResolvedValue([sampleFixedBill])
    const periodSpy = vi
      .spyOn(api, 'updateBillBillingPeriod')
      .mockResolvedValue({} as never)

    renderWithProviders(<MonthlyBillsWorkbench />)
    expect(await screen.findByText('张江 IDC 机柜月租')).toBeInTheDocument()

    const editBtn = screen.getByRole('button', {
      name: /修改账期|Edit Billing Period|recurring\.edit_billing_period/i,
    })
    fireEvent.click(editBtn)

    const input = await screen.findByPlaceholderText('2026-11')
    fireEvent.change(input, { target: { value: '2026-11' } })

    const saveBtn = screen.getByRole('button', { name: /保\s*存|Save|button\.save/i })
    fireEvent.click(saveBtn)

    await waitFor(() => {
      expect(periodSpy).toHaveBeenCalledWith('sched-1', '2026-11')
    })
  })

  it('exposes Generate Finance Payment Form in the row menu for permitted roles', async () => {
    useAuth.setState({
      user: {
        id: 'u-buyer',
        username: 'buyer',
        email: 'buyer@mica.local',
        display_name: '采购',
        role: 'it_buyer',
        company_id: 'co-1',
        department_id: 'd-1',
        preferred_locale: 'zh-CN',
        is_active: true,
      },
      initialized: true,
    })
    vi.spyOn(api, 'listRecurringBills').mockResolvedValue([sampleFixedBill])
    const genSpy = vi.spyOn(api, 'generateScheduleDocument').mockResolvedValue({
      blob: new Blob(['xlsx']),
      filename: '财务付款表.xlsx',
    })
    Object.defineProperty(URL, 'createObjectURL', {
      writable: true,
      value: vi.fn(() => 'blob:mock-url'),
    })
    Object.defineProperty(URL, 'revokeObjectURL', {
      writable: true,
      value: vi.fn(),
    })
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {})

    renderWithProviders(<MonthlyBillsWorkbench />)
    expect(await screen.findByText('张江 IDC 机柜月租')).toBeInTheDocument()

    const moreButtons = screen.getAllByRole('button')
    const moreBtn = moreButtons.find((btn) => btn.querySelector('.anticon-more'))
    expect(moreBtn).toBeDefined()
    fireEvent.click(moreBtn!)

    const menuItem = await screen.findByText(
      /生成财务付款表|Generate Finance Payment Form|contract\.generate_payment_form/i,
    )
    fireEvent.click(menuItem)

    await waitFor(() => {
      expect(genSpy).toHaveBeenCalledWith('sched-1', 'finance_payment_form')
    })
  })
})
