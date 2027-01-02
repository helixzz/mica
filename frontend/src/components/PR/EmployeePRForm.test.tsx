import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { api, type DeliveryAddress, type PurchaseRequisition } from '@/api'
import { setupStaticPopups } from '@/test/antd'
import { renderWithProviders, screen, waitFor } from '@/test/utils'

import { EmployeePRForm } from './EmployeePRForm'

vi.mock('@/api', () => ({
  api: {
    items: vi.fn(),
    listCostCenters: vi.fn(),
    listDeliveryAddresses: vi.fn(),
    getPR: vi.fn(),
    createPR: vi.fn(),
    updatePR: vi.fn(),
    submitPR: vi.fn(),
  },
}))

setupStaticPopups()

/** The message renders in a React root of its own, so it can outlive the test. */
const saved = () => screen.findByText('保存成功')

const SAVED_ADDRESS: DeliveryAddress = {
  id: 'addr-1',
  label: '张江机房',
  contact_name: '王五',
  contact_phone: '13800138000',
  detail: '上海市浦东新区张江高科技园区 88 号',
  owner_id: 'user-1',
  company_id: 'comp-1',
  is_shared: false,
  usage_count: 1,
  last_used_at: '2026-10-01T00:00:00Z',
  is_active: true,
  created_at: '2026-09-01T00:00:00Z',
  updated_at: '2026-09-01T00:00:00Z',
}

function makePR(overrides: Partial<PurchaseRequisition> = {}): PurchaseRequisition {
  return {
    id: 'pr-1',
    pr_number: 'PR-2026-0001',
    title: '研发笔记本电脑',
    business_reason: '入职配发',
    status: 'draft',
    requester_id: 'user-1',
    requester_name: '张三',
    company_id: 'comp-1',
    company_name: '北京公司',
    department_id: 'dept-1',
    department_name: '研发部',
    cost_center_id: 'cc-1',
    cost_center_name: '研发中心',
    expense_type_id: null,
    procurement_category_id: null,
    request_category: 'it_hardware',
    intake_track: 'employee',
    currency: 'CNY',
    total_amount: '5000',
    required_date: null,
    delivery_address: null,
    delivery_contact_name: null,
    delivery_contact_phone: null,
    delivery_address_id: null,
    expected_delivery_date: '2026-12-31',
    submitted_at: null,
    decided_at: null,
    decided_by_id: null,
    decision_comment: null,
    preferred_first_approver_id: null,
    created_at: '2026-12-09T09:00:00Z',
    updated_at: '2026-12-09T09:00:00Z',
    items: [
      {
        line_no: 1,
        item_id: null,
        item_name: 'ThinkPad X1',
        specification: '32G/1T',
        supplier_id: null,
        qty: 1,
        uom: '台',
        unit_price: 5000,
      },
    ],
    collaborators: [],
    ...overrides,
  }
}

describe('<EmployeePRForm /> delivery address collapse & save', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    vi.mocked(api.items).mockResolvedValue([])
    vi.mocked(api.listCostCenters).mockResolvedValue([
      { id: 'cc-1', code: 'RD', label_zh: '研发中心', label_en: 'R&D', sort_order: 1, is_active: true },
    ])
    vi.mocked(api.listDeliveryAddresses).mockResolvedValue([])
    vi.mocked(api.updatePR).mockResolvedValue(makePR())
    vi.mocked(api.createPR).mockResolvedValue(makePR({ id: 'pr-new' }))
    vi.mocked(api.submitPR).mockResolvedValue(makePR())
  })

  it('preserves edited delivery address after collapsing, re-expanding, and saving in edit mode', async () => {
    const user = userEvent.setup()
    renderWithProviders(<EmployeePRForm mode="edit" existingPR={makePR()} />)

    // Expand delivery address panel
    const toggleBtn = screen.getByRole('button', { name: /^修\s*改$/ })
    await user.click(toggleBtn)
    expect(toggleBtn).toHaveAttribute('aria-expanded', 'true')

    const contactNameInput = screen.getByLabelText('收件人')
    const contactPhoneInput = screen.getByLabelText('联系电话')
    const addressInput = screen.getByLabelText('详细地址')

    await user.type(contactNameInput, '李四')
    await user.type(contactPhoneInput, '13900139000')
    await user.type(addressInput, '北京市海淀区中关村软件园 2 期')

    // Collapse the delivery panel before saving
    await user.click(screen.getByRole('button', { name: /^收\s*起$/ }))
    expect(addressInput).not.toBeVisible()

    // Summary line keeps showing the newly entered address after collapse
    expect(
      screen.getByText('北京市海淀区中关村软件园 2 期 · 李四 · 13900139000'),
    ).toBeInTheDocument()

    // Re-expanding retains typed values in the inputs
    await user.click(screen.getByRole('button', { name: /^修\s*改$/ }))
    expect(screen.getByLabelText('详细地址')).toHaveValue('北京市海淀区中关村软件园 2 期')
    await user.click(screen.getByRole('button', { name: /^收\s*起$/ }))

    // Click Save while collapsed
    await user.click(screen.getByRole('button', { name: /^保\s*存$/ }))

    await waitFor(() => {
      expect(api.updatePR).toHaveBeenCalledTimes(1)
    })
    expect(api.updatePR).toHaveBeenCalledWith(
      'pr-1',
      expect.objectContaining({
        delivery_address: '北京市海淀区中关村软件园 2 期',
        delivery_contact_name: '李四',
        delivery_contact_phone: '13900139000',
        delivery_address_id: null,
        cost_center_id: 'cc-1',
      }),
    )
    expect(await saved()).toBeInTheDocument()
  })

  it('does not mutate null delivery_contact_name when saving untouched edit form', async () => {
    const user = userEvent.setup()
    renderWithProviders(<EmployeePRForm mode="edit" existingPR={makePR()} />)

    expect(screen.getByText('未填写收货地址')).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: /^保\s*存$/ }))

    await waitFor(() => {
      expect(api.updatePR).toHaveBeenCalledTimes(1)
    })
    expect(api.updatePR).toHaveBeenCalledWith(
      'pr-1',
      expect.objectContaining({
        delivery_address: null,
        delivery_contact_name: null,
        delivery_contact_phone: null,
        delivery_address_id: null,
      }),
    )
    expect(await saved()).toBeInTheDocument()
  })

  it('shows and saves contact info even when detailed street address is left blank', async () => {
    const user = userEvent.setup()
    renderWithProviders(<EmployeePRForm mode="edit" existingPR={makePR()} />)

    await user.click(screen.getByRole('button', { name: /^修\s*改$/ }))
    await user.type(screen.getByLabelText('收件人'), '赵六')
    await user.type(screen.getByLabelText('联系电话'), '13700137000')
    await user.click(screen.getByRole('button', { name: /^收\s*起$/ }))

    expect(screen.getByText('赵六 · 13700137000')).toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: /^保\s*存$/ }))

    await waitFor(() => {
      expect(api.updatePR).toHaveBeenCalledTimes(1)
    })
    expect(api.updatePR).toHaveBeenCalledWith(
      'pr-1',
      expect.objectContaining({
        delivery_address: null,
        delivery_contact_name: '赵六',
        delivery_contact_phone: '13700137000',
      }),
    )
    expect(await saved()).toBeInTheDocument()
  })

  it('keeps existing delivery address and cost center when saving without expanding', async () => {
    const user = userEvent.setup()
    const pr = makePR({
      delivery_address: SAVED_ADDRESS.detail,
      delivery_contact_name: SAVED_ADDRESS.contact_name,
      delivery_contact_phone: SAVED_ADDRESS.contact_phone,
      delivery_address_id: SAVED_ADDRESS.id,
      cost_center_id: 'cc-1',
    })
    renderWithProviders(<EmployeePRForm mode="edit" existingPR={pr} />)

    // Summary immediately shows existing address even while collapsed
    expect(
      screen.getByText(`${SAVED_ADDRESS.detail} · ${SAVED_ADDRESS.contact_name} · ${SAVED_ADDRESS.contact_phone}`),
    ).toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: /^保\s*存$/ }))

    await waitFor(() => {
      expect(api.updatePR).toHaveBeenCalledTimes(1)
    })
    expect(api.updatePR).toHaveBeenCalledWith(
      'pr-1',
      expect.objectContaining({
        delivery_address: SAVED_ADDRESS.detail,
        delivery_contact_name: SAVED_ADDRESS.contact_name,
        delivery_contact_phone: SAVED_ADDRESS.contact_phone,
        delivery_address_id: SAVED_ADDRESS.id,
        cost_center_id: 'cc-1',
      }),
    )
    expect(await saved()).toBeInTheDocument()
  })

  it('detaches delivery_address_id when manually editing address text', async () => {
    const user = userEvent.setup()
    const pr = makePR({
      delivery_address: SAVED_ADDRESS.detail,
      delivery_contact_name: SAVED_ADDRESS.contact_name,
      delivery_contact_phone: SAVED_ADDRESS.contact_phone,
      delivery_address_id: SAVED_ADDRESS.id,
    })
    renderWithProviders(<EmployeePRForm mode="edit" existingPR={pr} />)

    await user.click(screen.getByRole('button', { name: /^修\s*改$/ }))
    const addressInput = screen.getByLabelText('详细地址')
    await user.clear(addressInput)
    await user.type(addressInput, '深圳市南山区科技园 1 号楼')
    await user.click(screen.getByRole('button', { name: /^收\s*起$/ }))

    await user.click(screen.getByRole('button', { name: /^保\s*存$/ }))

    await waitFor(() => {
      expect(api.updatePR).toHaveBeenCalledTimes(1)
    })
    expect(api.updatePR).toHaveBeenCalledWith(
      'pr-1',
      expect.objectContaining({
        delivery_address: '深圳市南山区科技园 1 号楼',
        delivery_address_id: null,
      }),
    )
    expect(await saved()).toBeInTheDocument()
  })

  it('preserves auto-filled default delivery address without double-fetching addresses while collapsed', async () => {
    const user = userEvent.setup()
    vi.mocked(api.listDeliveryAddresses).mockResolvedValue([SAVED_ADDRESS])

    renderWithProviders(<EmployeePRForm mode="create" />)

    // Wait for default address auto-fill to appear in the collapsed summary bar
    await waitFor(() => {
      expect(
        screen.getByText(`${SAVED_ADDRESS.detail} · ${SAVED_ADDRESS.contact_name} · ${SAVED_ADDRESS.contact_phone}`),
      ).toBeInTheDocument()
    })

    // DeliveryAddressSelect stays unmounted until first expand, so only 1 fetch occurs
    expect(api.listDeliveryAddresses).toHaveBeenCalledTimes(1)

    // Enter one item name (which also auto-fills title)
    const itemInput = screen.getAllByRole('combobox')[0]
    await user.type(itemInput, '人体工学椅')

    await user.click(screen.getByRole('button', { name: /^保\s*存$/ }))

    await waitFor(() => {
      expect(api.createPR).toHaveBeenCalledTimes(1)
    })
    expect(api.createPR).toHaveBeenCalledWith(
      expect.objectContaining({
        delivery_address: SAVED_ADDRESS.detail,
        delivery_contact_name: SAVED_ADDRESS.contact_name,
        delivery_contact_phone: SAVED_ADDRESS.contact_phone,
        delivery_address_id: SAVED_ADDRESS.id,
      }),
    )
    expect(await saved()).toBeInTheDocument()
  })

  it('preserves copied PR delivery address when saved collapsed in copyFromId mode', async () => {
    const user = userEvent.setup()
    vi.mocked(api.getPR).mockResolvedValue(
      makePR({
        id: 'pr-src',
        title: '历史采购单',
        delivery_address: SAVED_ADDRESS.detail,
        delivery_contact_name: SAVED_ADDRESS.contact_name,
        delivery_contact_phone: SAVED_ADDRESS.contact_phone,
        delivery_address_id: SAVED_ADDRESS.id,
      }),
    )

    renderWithProviders(<EmployeePRForm mode="create" copyFromId="pr-src" />)

    await waitFor(() => {
      expect(
        screen.getByText(`${SAVED_ADDRESS.detail} · ${SAVED_ADDRESS.contact_name} · ${SAVED_ADDRESS.contact_phone}`),
      ).toBeInTheDocument()
    })

    await user.click(screen.getByRole('button', { name: /^保\s*存$/ }))

    await waitFor(() => {
      expect(api.createPR).toHaveBeenCalledTimes(1)
    })
    expect(api.createPR).toHaveBeenCalledWith(
      expect.objectContaining({
        delivery_address: SAVED_ADDRESS.detail,
        delivery_contact_name: SAVED_ADDRESS.contact_name,
        delivery_contact_phone: SAVED_ADDRESS.contact_phone,
        delivery_address_id: SAVED_ADDRESS.id,
      }),
    )
    expect(await saved()).toBeInTheDocument()
  })
})
