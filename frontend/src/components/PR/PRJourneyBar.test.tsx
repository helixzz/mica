import { fireEvent, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'

import { type PREmployeeFulfillment, type PurchaseRequisition } from '@/api'
import { PRJourneyBar } from '@/components/PR/PRJourneyBar'
import { renderWithProviders } from '@/test/utils'

function makePR(overrides: Partial<PurchaseRequisition> = {}): PurchaseRequisition {
  return {
    id: 'pr-1',
    pr_number: 'PR-2026-0001',
    title: '研发笔记本电脑',
    business_reason: '入职配发',
    status: 'pending_procurement_review',
    requester_id: 'u-1',
    requester_name: '张三',
    company_id: 'c-1',
    company_name: '北京公司',
    department_id: 'd-1',
    department_name: '研发部',
    cost_center_id: null,
    cost_center_name: '',
    expense_type_id: null,
    procurement_category_id: null,
    request_category: 'general',
    intake_track: 'employee',
    currency: 'CNY',
    total_amount: '5000',
    required_date: null,
    delivery_address: null,
    delivery_contact_name: null,
    delivery_contact_phone: null,
    delivery_address_id: null,
    expected_delivery_date: '2026-12-31',
    submitted_at: '2026-12-09T10:00:00Z',
    decided_at: null,
    decided_by_id: null,
    decision_comment: null,
    preferred_first_approver_id: null,
    created_at: '2026-12-09T09:00:00Z',
    updated_at: '2026-12-09T10:00:00Z',
    items: [],
    collaborators: [],
    ...overrides,
  }
}

describe('PRJourneyBar', () => {
  it('does not render IT review step for general employee requests', () => {
    renderWithProviders(<PRJourneyBar pr={makePR({ request_category: 'general' })} />)
    expect(screen.queryByText(/IT 预审|IT Review/i)).not.toBeInTheDocument()
  })

  it('collapses cleanly for fulfilled_internally and shows IT pickup note', () => {
    renderWithProviders(
      <PRJourneyBar
        pr={makePR({
          status: 'fulfilled_internally',
          internal_fulfillment_note: '请到 5F IT 服务台领取',
        })}
      />,
    )
    expect(screen.getByText(/请到 5F IT 服务台领取/)).toBeInTheDocument()
  })

  it('renders on-demand receipt confirmation action and calls callback', () => {
    const onConfirm = vi.fn()
    const fulfillment: PREmployeeFulfillment = {
      pr_id: 'pr-1',
      stage: 'in_transit',
      can_confirm_receipt: true,
      pending_receipt_count: 1,
      items: [],
    }
    renderWithProviders(
      <PRJourneyBar
        pr={makePR({ status: 'converted' })}
        fulfillment={fulfillment}
        isRequester
        onConfirmReceipt={onConfirm}
      />,
    )
    const btn = screen.getByRole('button')
    fireEvent.click(btn)
    expect(onConfirm).toHaveBeenCalledTimes(1)
  })

  it('shows current approval stage and approver names when PR is submitted', () => {
    renderWithProviders(
      <PRJourneyBar
        pr={makePR({
          status: 'submitted',
          current_approval_stage: 'IT 办公室负责人审批',
          current_approver_names: ['Kenway Xiao'],
        })}
      />,
    )
    expect(screen.getByText(/IT 办公室负责人审批/)).toBeInTheDocument()
    expect(screen.getByText(/journey\.waiting_person/)).toBeInTheDocument()
  })
})
