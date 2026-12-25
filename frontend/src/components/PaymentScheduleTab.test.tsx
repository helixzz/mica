import { fireEvent, screen, waitFor } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { api, type PaymentScheduleItem, type PaymentScheduleSummary } from '@/api'
import { feishuPaymentApi, type FeishuPaymentApproval } from '@/api/feishuPayment'
import { useAuth } from '@/auth/useAuth'
import { PaymentScheduleTab } from '@/components/PaymentScheduleTab'
import { renderWithProviders } from '@/test/utils'

const sampleItem: PaymentScheduleItem = {
  id: 'sched-1',
  po_id: null,
  contract_id: 'c-1',
  installment_no: 1,
  label: '首付款',
  planned_amount: '10000.00',
  planned_date: '2026-12-30',
  trigger_type: 'fixed_date',
  trigger_description: null,
  status: 'planned',
  actual_amount: null,
  actual_date: null,
  payment_record_id: null,
  invoice_id: null,
  notes: null,
  created_at: '2026-12-01T00:00:00Z',
  updated_at: '2026-12-01T00:00:00Z',
}

const sampleSummary: PaymentScheduleSummary = {
  contract_total: '10000.00',
  planned_total: '10000.00',
  paid_total: '0.00',
  remaining: '10000.00',
  total_mismatch: false,
  items: [sampleItem],
}

const activeApproval = {
  id: 'appr-1',
  instance_code: 'inst-1234567890',
  serial_number: '202612250001',
  business_stage: 'pending_approval',
  items: [{ payment_schedule_id: 'sched-1' }],
} as unknown as FeishuPaymentApproval

function setRole(role: string) {
  useAuth.setState({
    user: {
      id: 'u-1',
      username: 'tester',
      email: 'tester@mica.local',
      display_name: 'Tester',
      role,
      company_id: 'co-1',
      department_id: 'd-1',
      preferred_locale: 'zh-CN',
      is_active: true,
    },
    initialized: true,
  })
}

describe('PaymentScheduleTab payment form entry', () => {
  beforeEach(() => {
    vi.restoreAllMocks()
    vi.spyOn(api, 'getContract').mockResolvedValue({
      id: 'c-1',
      total_amount: '10000.00',
    } as never)
    vi.spyOn(api, 'getPaymentSchedule').mockResolvedValue(sampleSummary)
    vi.spyOn(feishuPaymentApi, 'listApprovals').mockResolvedValue([])
    Object.defineProperty(URL, 'createObjectURL', {
      writable: true,
      value: vi.fn(() => 'blob:mock-url'),
    })
    Object.defineProperty(URL, 'revokeObjectURL', {
      writable: true,
      value: vi.fn(),
    })
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {})
  })

  it('shows Generate Form directly beside Launch Feishu Approval when no approval is active', async () => {
    setRole('it_buyer')
    const genSpy = vi.spyOn(api, 'generateScheduleDocument').mockResolvedValue({
      blob: new Blob(['xlsx']),
      filename: '财务付款表_CON-001.xlsx',
    })

    renderWithProviders(<PaymentScheduleTab contractId="c-1" currency="CNY" canWrite={true} />)

    const formBtn = await screen.findByRole('button', {
      name: /生成付款表|Generate Form|contract\.generate_payment_form_short/i,
    })
    expect(formBtn).toBeInTheDocument()
    expect(
      screen.getByRole('button', {
        name: /发起飞书审批|Launch Feishu|feishu\.payment\.launch_single/i,
      }),
    ).toBeInTheDocument()

    fireEvent.click(formBtn)
    await waitFor(() => {
      expect(genSpy).toHaveBeenCalledWith('sched-1', 'finance_payment_form')
    })
  })

  it('keeps Generate Form directly visible while an approval is in progress', async () => {
    setRole('procurement_mgr')
    vi.spyOn(feishuPaymentApi, 'listApprovals').mockResolvedValue([activeApproval])

    renderWithProviders(<PaymentScheduleTab contractId="c-1" currency="CNY" canWrite={true} />)

    expect(
      await screen.findByRole('button', {
        name: /生成付款表|Generate Form|contract\.generate_payment_form_short/i,
      }),
    ).toBeInTheDocument()
    expect(
      screen.queryByRole('button', {
        name: /发起飞书审批|Launch Feishu|feishu\.payment\.launch_single/i,
      }),
    ).not.toBeInTheDocument()
  })

  it('shows Generate Form for finance_auditor', async () => {
    setRole('finance_auditor')

    renderWithProviders(<PaymentScheduleTab contractId="c-1" currency="CNY" canWrite={true} />)

    expect(
      await screen.findByRole('button', {
        name: /生成付款表|Generate Form|contract\.generate_payment_form_short/i,
      }),
    ).toBeInTheDocument()
  })

  it('hides Generate Form for roles without backend permission (requester)', async () => {
    setRole('requester')

    renderWithProviders(<PaymentScheduleTab contractId="c-1" currency="CNY" canWrite={false} />)

    expect(await screen.findByText('首付款')).toBeInTheDocument()
    expect(
      screen.queryByRole('button', {
        name: /生成付款表|Generate Form|contract\.generate_payment_form_short/i,
      }),
    ).not.toBeInTheDocument()
  })
})
