import { fireEvent, screen, waitFor } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import {
  feishuPaymentApi,
  type FeishuPaymentApproval,
  type UnlinkedRemoteApproval,
} from '@/api/feishuPayment'
import { apiError, deferred, setupStaticPopups, type } from '@/test/antd'
import { approval } from '@/test/feishuFixtures'
import { renderWithProviders } from '@/test/utils'

import { LinkFeishuApprovalModal } from './LinkFeishuApprovalModal'

const line = {
  project_name: 'ACME racks',
  contract_number: 'ACME-2026-001',
  contract_entity: '示例公司',
  currency: 'CNY',
  has_invoice: false,
}

const remote: UnlinkedRemoteApproval[] = [
  {
    instance_code: 'INST-AAA-0000001',
    serial_number: '202605200001',
    feishu_status: 'PENDING',
    business_stage: 'paying',
    reason: 'Racks May',
    rows: [{ ...line, amount: '1200.50' }],
  },
  {
    instance_code: 'INST-BBB-0000002',
    serial_number: null,
    feishu_status: 'APPROVED',
    business_stage: 'completed',
    reason: 'Racks June',
    rows: [
      { ...line, amount: '300' },
      { ...line, amount: '400' },
    ],
  },
]

setupStaticPopups()

beforeEach(() => {
  vi.restoreAllMocks()
  vi.spyOn(feishuPaymentApi, 'listUnlinkedRemote').mockResolvedValue(remote)
})

function setup() {
  const onClose = vi.fn()
  const onLinked = vi.fn()
  renderWithProviders(
    <LinkFeishuApprovalModal
      open
      scheduleIds={['s-1', 's-2']}
      onClose={onClose}
      onLinked={onLinked}
    />,
  )
  return { onClose, onLinked }
}

const linkButton = () => screen.getByRole('button', { name: /feishu\.payment\.link_btn/ })

describe('LinkFeishuApprovalModal', () => {
  it('links the chosen approval to the instalments it was opened for', async () => {
    const link = vi.spyOn(feishuPaymentApi, 'linkExisting').mockResolvedValue(approval())
    const { onLinked } = setup()

    // What the buyer compares before linking: number, reason, amount, stage.
    const row = (await screen.findByText('Racks May')).closest('tr')!
    expect(row).toHaveTextContent('202605200001')
    expect(row).toHaveTextContent('¥1,200.50')
    expect(row).toHaveTextContent('feishu.payment.stage.paying')
    fireEvent.click(row.querySelector('input[type="radio"]')!)
    fireEvent.click(linkButton())

    await waitFor(() => expect(onLinked).toHaveBeenCalledWith(approval()))
    expect(link).toHaveBeenCalledWith('INST-AAA-0000001', ['s-1', 's-2'])
  })

  it('marks an approval that pays more than one line', async () => {
    setup()

    const row = (await screen.findByText('Racks June')).closest('tr')!
    expect(row).toHaveTextContent('¥300.00')
    expect(row).toHaveTextContent('+1')
  })

  it('accepts a code typed by hand and links once on a double click', async () => {
    const pending = deferred<FeishuPaymentApproval>()
    const link = vi.spyOn(feishuPaymentApi, 'linkExisting').mockReturnValue(pending.promise)
    const { onLinked } = setup()

    type(screen.getByPlaceholderText('feishu.payment.link_manual_code'), '  INST-CCC  ')
    fireEvent.click(linkButton())
    fireEvent.click(linkButton())
    pending.resolve(approval())

    await waitFor(() => expect(onLinked).toHaveBeenCalledTimes(1))
    expect(link).toHaveBeenCalledTimes(1)
    expect(link).toHaveBeenCalledWith('INST-CCC', ['s-1', 's-2'])
  })

  it('does nothing without a choice, and keeps the choice when linking fails', async () => {
    const link = vi
      .spyOn(feishuPaymentApi, 'linkExisting')
      .mockRejectedValue(apiError(409, 'Amounts do not match'))
    const { onLinked } = setup()

    fireEvent.click(linkButton())
    expect(await screen.findByText('feishu.payment.link_select_required')).toBeInTheDocument()
    expect(link).not.toHaveBeenCalled()

    const code = screen.getByPlaceholderText('feishu.payment.link_manual_code')
    type(code, 'INST-CCC')
    fireEvent.click(linkButton())
    expect(await screen.findByText('Amounts do not match')).toBeInTheDocument()
    expect(onLinked).not.toHaveBeenCalled()
    expect(code).toHaveValue('INST-CCC')
  })

  it('lists only my approvals until told otherwise', async () => {
    setup()
    await screen.findByText('Racks May')
    expect(feishuPaymentApi.listUnlinkedRemote).toHaveBeenLastCalledWith({
      days: 90,
      only_mine: true,
      limit: 40,
    })

    vi.mocked(feishuPaymentApi.listUnlinkedRemote).mockRejectedValueOnce(
      apiError(502, 'Feishu is unavailable'),
    )
    fireEvent.click(screen.getByRole('switch'))

    expect(await screen.findByText('Feishu is unavailable')).toBeInTheDocument()
    expect(feishuPaymentApi.listUnlinkedRemote).toHaveBeenLastCalledWith({
      days: 90,
      only_mine: false,
      limit: 40,
    })
  })
})
