import { act, fireEvent, screen, waitFor } from '@testing-library/react'
import { useState } from 'react'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import {
  feishuPaymentApi,
  type FeishuApprovalLinkCheck,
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

const differs: FeishuApprovalLinkCheck = {
  serial_number: '202605200001',
  needs_confirmation: true,
  amount_differs: true,
  approval_totals: { CNY: '1200.5' },
  schedule_totals: { CNY: '3000' },
  recorded_totals: { CNY: '1200.5' },
  payee_differs: true,
  approval_payees: ['ACME Other Ltd'],
  schedule_payees: ['ACME Hosting'],
}

/** The refusal that asks for the differences to be confirmed. */
function confirmationRequired() {
  const error = apiError(409, 'Check the differences')
  Object.assign(error.response!.data as object, { code: 'feishu.link_confirmation_required' })
  return error
}

setupStaticPopups()

beforeEach(() => {
  vi.restoreAllMocks()
  vi.spyOn(feishuPaymentApi, 'listUnlinkedRemote').mockResolvedValue(remote)
  vi.spyOn(feishuPaymentApi, 'checkLink').mockResolvedValue(differs)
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

/** Opens the dialog for one instalment after another, the way the payment pages do. */
function setupTwoTargets() {
  const onLinked = vi.fn()
  function Page() {
    const [ids, setIds] = useState<string[]>(['s-1'])
    return (
      <>
        <button onClick={() => setIds(['s-2'])}>open s-2</button>
        <LinkFeishuApprovalModal
          open={ids.length > 0}
          scheduleIds={ids}
          onClose={() => setIds([])}
          onLinked={onLinked}
        />
      </>
    )
  }
  renderWithProviders(<Page />)
  return { onLinked }
}

const codeInput = () => screen.getByPlaceholderText('feishu.payment.link_manual_code')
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

describe('LinkFeishuApprovalModal: opened again', () => {
  it('forgets the choice made for another instalment', async () => {
    const link = vi.spyOn(feishuPaymentApi, 'linkExisting').mockResolvedValue(approval())
    setupTwoTargets()
    const row = (await screen.findByText('Racks May')).closest('tr')!
    fireEvent.click(row.querySelector('input[type="radio"]')!)
    expect(codeInput()).toHaveValue('INST-AAA-0000001')

    fireEvent.click(screen.getByRole('button', { name: 'button.cancel' }))
    fireEvent.click(screen.getByText('open s-2'))

    expect(codeInput()).toHaveValue('')
    fireEvent.click(linkButton())
    expect(await screen.findByText('feishu.payment.link_select_required')).toBeInTheDocument()
    expect(link).not.toHaveBeenCalled()
  })

  it('forgets the choice when the instalments change while it is open', async () => {
    setupTwoTargets()
    await screen.findByText('Racks May')
    type(codeInput(), 'INST-CCC')

    fireEvent.click(screen.getByText('open s-2'))

    expect(codeInput()).toHaveValue('')
  })

  it('ignores a search that answers after the dialog was opened for another instalment', async () => {
    const first = deferred<UnlinkedRemoteApproval[]>()
    const second = deferred<UnlinkedRemoteApproval[]>()
    vi.mocked(feishuPaymentApi.listUnlinkedRemote)
      .mockReturnValueOnce(first.promise)
      .mockReturnValueOnce(second.promise)
    setupTwoTargets()
    fireEvent.click(screen.getByText('open s-2'))

    await act(async () => first.resolve([remote[0]]))
    expect(screen.queryByText('Racks May')).not.toBeInTheDocument()
    await act(async () => second.resolve([remote[1]]))
    expect(await screen.findByText('Racks June')).toBeInTheDocument()
  })

  it('ignores a comparison made for another instalment', async () => {
    const late = deferred<FeishuApprovalLinkCheck>()
    vi.mocked(feishuPaymentApi.checkLink).mockReturnValueOnce(late.promise)
    vi.spyOn(feishuPaymentApi, 'linkExisting').mockRejectedValue(confirmationRequired())
    setupTwoTargets()
    type(codeInput(), 'INST-CCC')
    fireEvent.click(linkButton())
    await waitFor(() => expect(feishuPaymentApi.checkLink).toHaveBeenCalledTimes(1))

    fireEvent.click(screen.getByText('open s-2'))
    await act(async () => late.resolve(differs))

    expect(screen.queryByText('feishu.payment.link_diff_title')).not.toBeInTheDocument()
    expect(linkButton()).toBeEnabled()
  })
})

describe('LinkFeishuApprovalModal: an approval that differs', () => {
  it('shows both amounts and payees, and links only after a second confirmation', async () => {
    const link = vi
      .spyOn(feishuPaymentApi, 'linkExisting')
      .mockRejectedValueOnce(confirmationRequired())
      .mockResolvedValue(approval())
    const { onLinked } = setup()
    type(codeInput(), 'INST-CCC')
    fireEvent.click(linkButton())

    const alert = (await screen.findByText('feishu.payment.link_diff_title')).closest(
      '[role="alert"]',
    )!
    expect(alert).toHaveTextContent('¥1,200.50')
    expect(alert).toHaveTextContent('¥3,000.00')
    expect(alert).toHaveTextContent('ACME Other Ltd')
    expect(alert).toHaveTextContent('ACME Hosting')
    expect(onLinked).not.toHaveBeenCalled()

    const confirm = screen.getByRole('button', { name: /link_diff_confirm/ })
    await waitFor(() => expect(confirm).not.toHaveClass('ant-btn-loading'))
    fireEvent.click(confirm)
    await waitFor(() => expect(onLinked).toHaveBeenCalledTimes(1))
    expect(link.mock.calls).toEqual([
      ['INST-CCC', ['s-1', 's-2']],
      ['INST-CCC', ['s-1', 's-2'], true],
    ])
  })

  it('compares again when another approval is chosen', async () => {
    const link = vi
      .spyOn(feishuPaymentApi, 'linkExisting')
      .mockRejectedValueOnce(confirmationRequired())
      .mockResolvedValue(approval())
    setup()
    type(codeInput(), 'INST-CCC')
    fireEvent.click(linkButton())
    await screen.findByText('feishu.payment.link_diff_title')

    type(codeInput(), 'INST-DDD')
    expect(screen.queryByText('feishu.payment.link_diff_title')).not.toBeInTheDocument()
    await waitFor(() => expect(linkButton()).not.toHaveClass('ant-btn-loading'))
    fireEvent.click(linkButton())

    // Without the confirmation given for the other one.
    await waitFor(() => expect(link).toHaveBeenLastCalledWith('INST-DDD', ['s-1', 's-2']))
  })

  it('cannot be closed while the link is being made', async () => {
    const pending = deferred<FeishuPaymentApproval>()
    vi.spyOn(feishuPaymentApi, 'linkExisting').mockReturnValue(pending.promise)
    const { onClose, onLinked } = setup()
    type(codeInput(), 'INST-CCC')
    fireEvent.click(linkButton())
    await waitFor(() => expect(feishuPaymentApi.linkExisting).toHaveBeenCalled())

    expect(screen.getByRole('button', { name: 'button.cancel' })).toBeDisabled()
    expect(codeInput()).toBeDisabled()
    fireEvent.keyDown(screen.getByRole('dialog'), { key: 'Escape', keyCode: 27 })
    expect(onClose).not.toHaveBeenCalled()
    await act(async () => pending.resolve(approval()))
    expect(onLinked).toHaveBeenCalledTimes(1)
  })
})
