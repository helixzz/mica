import { act, fireEvent, screen, waitFor, within } from '@testing-library/react'
import { useState } from 'react'
import { beforeEach, describe, expect, it, vi, type MockInstance } from 'vitest'

import { api } from '@/api'
import { feishuPaymentApi, type FeishuPaymentApproval } from '@/api/feishuPayment'
import {
  apiError,
  chooseFile,
  deferred,
  pickOption,
  setupStaticPopups,
  type,
  typeDate,
} from '@/test/antd'
import { approval, doc, draft, draftItem } from '@/test/feishuFixtures'
import { renderWithProviders } from '@/test/utils'

import { FeishuPaymentApprovalModal } from './FeishuPaymentApprovalModal'

setupStaticPopups()

let submit: MockInstance<typeof feishuPaymentApi.submitApproval>

beforeEach(() => {
  vi.restoreAllMocks()
  submit = vi.spyOn(feishuPaymentApi, 'submitApproval').mockResolvedValue(approval())
})

async function setup(response = draft()) {
  vi.spyOn(feishuPaymentApi, 'prepareDraft').mockResolvedValue(response)
  const onClose = vi.fn()
  const onSubmitted = vi.fn()
  const scheduleIds = response.items.map((it) => it.schedule_id)
  renderWithProviders(
    <FeishuPaymentApprovalModal
      open
      scheduleIds={scheduleIds}
      onClose={onClose}
      onSubmitted={onSubmitted}
    />,
  )
  await screen.findByText('feishu.payment.reason')
  expect(feishuPaymentApi.prepareDraft).toHaveBeenCalledWith(scheduleIds)
  return { onClose, onSubmitted }
}

const submitButton = () => screen.getByRole('button', { name: /feishu\.payment\.submit_btn/ })
const sentItem = (call = 0, item = 0) => submit.mock.calls[call][0].items[item]

describe('FeishuPaymentApprovalModal: what is sent', () => {
  it('submits the prepared draft unchanged, amount and account included', async () => {
    const { onSubmitted } = await setup()

    fireEvent.click(submitButton())

    await waitFor(() => expect(onSubmitted).toHaveBeenCalledWith(approval()))
    expect(submit).toHaveBeenCalledWith({
      reason: 'Rack rental',
      payment_deadline: '2026-05-20',
      node_approvers: { 'node-1': ['ou_alice'] },
      idempotency_key: expect.stringMatching(/.{16,}/),
      items: [
        {
          schedule_id: 's-1',
          is_foreign: false,
          project_name: 'ACME racks',
          fee_attribution: 'non_rd',
          contract_entity: '示例公司',
          contract_number: 'ACME-2026-001',
          amount: '12500.50',
          currency: 'CNY',
          payee_name: 'ACME Hosting',
          payee_bank: 'Example Bank',
          payee_bank_account: '0000111122',
          swift: '',
          routing_number: '',
          address: '',
          notes: '',
          has_invoice: false,
          invoice_id: null,
          auto_generate_payment_form: true,
          payment_form_document_id: null,
          contract_document_ids: ['doc-contract'],
          invoice_document_ids: [],
          other_document_ids: [],
          sync_attachments_to_contract: true,
        },
      ],
    })
  })

  it('submits what the buyer changed, including the foreign bank details', async () => {
    await setup()

    type(screen.getByLabelText('feishu.payment.reason'), ' Q2 racks ')
    typeDate(screen.getByLabelText('feishu.payment.deadline'), '2026-06-01')
    await pickOption(screen.getByLabelText('Manager'), 'Bob')
    type(screen.getByLabelText('feishu.payment.project_name'), ' Racks B ')
    await pickOption(screen.getByLabelText('feishu.payment.contract_entity'), 'Acme Procurement Co.')
    fireEvent.click(screen.getByLabelText('feishu.payment.foreign'))
    fireEvent.click(screen.getByLabelText('feishu.payment.fee_rd'))
    type(screen.getByLabelText('feishu.payment.amount'), '9876.54')
    await pickOption(screen.getByLabelText('feishu.payment.currency'), 'USD')
    type(screen.getByLabelText('feishu.payment.payee_name'), 'ACME Overseas')
    type(screen.getByLabelText('feishu.payment.payee_bank'), 'Example Bank HK')
    type(screen.getByLabelText('feishu.payment.payee_bank_account'), ' 9988 ')
    type(screen.getByLabelText('feishu.payment.swift'), 'EXAMPLEXX')
    type(screen.getByLabelText('feishu.payment.routing_number'), '021')
    type(screen.getByLabelText('feishu.payment.bank_address'), '1 Example Road')
    type(screen.getByLabelText('feishu.payment.notes'), 'urgent')
    fireEvent.click(screen.getByLabelText('feishu.payment.sync_to_contract'))
    fireEvent.click(submitButton())

    await waitFor(() => expect(submit).toHaveBeenCalledTimes(1))
    expect(submit.mock.calls[0][0]).toMatchObject({
      reason: 'Q2 racks',
      payment_deadline: '2026-06-01',
      node_approvers: { 'node-1': ['ou_bob'] },
    })
    expect(sentItem()).toMatchObject({
      project_name: 'Racks B',
      contract_entity: 'Acme Procurement Co.',
      is_foreign: true,
      fee_attribution: 'rd',
      amount: '9876.54',
      currency: 'USD',
      payee_name: 'ACME Overseas',
      payee_bank: 'Example Bank HK',
      payee_bank_account: '9988',
      swift: 'EXAMPLEXX',
      routing_number: '021',
      address: '1 Example Road',
      notes: 'urgent',
      sync_attachments_to_contract: false,
    })
  })

  it('keeps merged instalments apart and totals them per currency', async () => {
    await setup(
      draft([
        draftItem({ schedule_id: 's-1', amount: '1000.10' }),
        draftItem({ schedule_id: 's-2', installment_no: 2, amount: '2000.20' }),
        draftItem({ schedule_id: 's-3', installment_no: 3, amount: '300', currency: 'USD' }),
      ]),
    )
    expect(screen.getByText('¥3,000.30')).toBeInTheDocument()

    // Only the first row starts open; a change there must not leak into the others.
    type(screen.getByLabelText('feishu.payment.amount'), '1500.10')
    expect(screen.getByText('¥3,500.30')).toBeInTheDocument()
    fireEvent.click(submitButton())

    await waitFor(() => expect(submit).toHaveBeenCalledTimes(1))
    expect(
      submit.mock.calls[0][0].items.map((it) => [it.schedule_id, it.amount, it.currency]),
    ).toEqual([
      ['s-1', '1500.1', 'CNY'],
      ['s-2', '2000.20', 'CNY'],
      ['s-3', '300', 'USD'],
    ])
  })

  it('attaches each uploaded file under its own heading', async () => {
    const upload = vi.spyOn(api, 'uploadDocument').mockImplementation(
      async (file, category) =>
        ({
          id: `up-${category}-${file.name}`,
          original_filename: file.name,
          content_type: 'application/pdf',
          file_size: 1,
        }) as never,
    )
    await setup()
    const uploadTo = async (label: string, name: string) => {
      chooseFile(screen.getByRole('button', { name: new RegExp(label) }), new File(['x'], name))
      // In the form itself: the toast carries the file name too.
      await within(screen.getByRole('dialog')).findByText(name)
    }

    await uploadTo('upload_contract_file', 'scan.pdf')
    fireEvent.click(screen.getByLabelText('feishu.payment.invoice_included'))
    await uploadTo('upload_invoice_file', 'invoice.pdf')
    await uploadTo('upload_other_file', 'quote.pdf')
    fireEvent.click(screen.getByRole('switch'))
    await uploadTo('upload_payment_form', 'form.xlsx')
    await waitFor(() => expect(upload).toHaveBeenCalledTimes(4))
    fireEvent.click(submitButton())

    await waitFor(() => expect(submit).toHaveBeenCalledTimes(1))
    expect(sentItem()).toMatchObject({
      contract_document_ids: ['doc-contract', 'up-contract-scan.pdf'],
      has_invoice: true,
      // An uploaded file is not an invoice record yet: the backend creates that.
      invoice_id: null,
      invoice_document_ids: ['up-invoice-invoice.pdf'],
      other_document_ids: ['up-other-quote.pdf'],
      auto_generate_payment_form: false,
      payment_form_document_id: 'up-other-form.xlsx',
    })
  })

  it('attaches the documents of the invoice that was picked', async () => {
    await setup(
      draft([
        draftItem({
          has_invoice: true,
          invoice_candidates: [
            {
              invoice_id: 'inv-1',
              invoice_number: 'INV-1',
              internal_number: 'I1',
              total_amount: '10.00',
              currency: 'CNY',
              documents: [doc('doc-inv-1')],
            },
            {
              invoice_id: 'inv-2',
              invoice_number: 'INV-2',
              internal_number: 'I2',
              total_amount: '12500.50',
              currency: 'CNY',
              documents: [doc('doc-inv-2')],
            },
          ],
          default_invoice_id: 'inv-1',
          default_invoice_document_ids: ['doc-inv-1'],
        }),
      ]),
    )

    await pickOption(
      screen.getByRole('combobox', { name: 'feishu.payment.select_existing_invoice' }),
      'INV-2 (CNY 12500.50)',
    )
    fireEvent.click(submitButton())

    await waitFor(() => expect(submit).toHaveBeenCalledTimes(1))
    expect(sentItem()).toMatchObject({
      has_invoice: true,
      invoice_id: 'inv-2',
      invoice_document_ids: ['doc-inv-2'],
    })
  })

  it('sends no invoice with "invoice later", and brings the choice back when undone', async () => {
    const withInvoice = draftItem({
      has_invoice: true,
      invoice_candidates: [
        {
          invoice_id: 'inv-1',
          invoice_number: 'INV-1',
          internal_number: 'I1',
          total_amount: '12500.50',
          currency: 'CNY',
          documents: [doc('doc-inv-1')],
        },
      ],
      default_invoice_id: 'inv-1',
      default_invoice_document_ids: ['doc-inv-1'],
    })
    submit.mockRejectedValueOnce(apiError(502, 'Feishu did not answer'))
    await setup(draft([withInvoice]))

    fireEvent.click(screen.getByLabelText('feishu.payment.invoice_later'))
    fireEvent.click(submitButton())
    await screen.findByText('Feishu did not answer')
    expect(sentItem()).toMatchObject({
      has_invoice: false,
      invoice_id: null,
      invoice_document_ids: [],
    })

    fireEvent.click(screen.getByLabelText('feishu.payment.invoice_included'))
    await waitFor(() => {
      fireEvent.click(submitButton())
      expect(submit).toHaveBeenCalledTimes(2)
    })
    expect(sentItem(1)).toMatchObject({
      has_invoice: true,
      invoice_id: 'inv-1',
      invoice_document_ids: ['doc-inv-1'],
    })
  })
})

describe('FeishuPaymentApprovalModal: names for assistive technology', () => {
  it('gives every control the name of its caption, in each instalment', async () => {
    await setup(
      draft([
        draftItem({ is_foreign: true }),
        draftItem({ schedule_id: 's-2', installment_no: 2, is_foreign: true, warnings: ['x'] }),
      ]),
    )
    const dialog = within(screen.getByRole('dialog'))

    for (const role of ['textbox', 'combobox', 'spinbutton', 'switch', 'radiogroup'] as const) {
      for (const control of dialog.getAllByRole(role)) expect(control).toHaveAccessibleName()
    }
    // A caption must lead to the control of its own instalment.
    const [first, second] = dialog.getAllByLabelText('feishu.payment.payee_name')
    type(second, 'ACME Two')
    expect(first).toHaveValue('ACME Hosting')
    expect(
      dialog.getAllByRole('radiogroup', { name: 'feishu.payment.purchase_region' }),
    ).toHaveLength(2)
  })
})

describe('FeishuPaymentApprovalModal: what is refused', () => {
  it('asks for a reason and an approver before anything else', async () => {
    // The configured default is not a candidate any more, so it must not be used.
    await setup(draft([draftItem()], { default_approvers: { 'node-1': ['ou_former'] } }))

    type(screen.getByLabelText('feishu.payment.reason'), '   ')
    fireEvent.click(submitButton())
    expect(await screen.findByText('feishu.payment.reason_placeholder')).toBeInTheDocument()

    type(screen.getByLabelText('feishu.payment.reason'), 'Racks')
    fireEvent.click(submitButton())
    expect(
      await screen.findByText('feishu.payment.validation_approver_required'),
    ).toBeInTheDocument()
    expect(submit).not.toHaveBeenCalled()

    await pickOption(screen.getByLabelText('Manager'), 'Alice')
    fireEvent.click(submitButton())
    await waitFor(() => expect(submit).toHaveBeenCalledTimes(1))
  })

  it('names the first missing item of an instalment until all are there', async () => {
    vi.spyOn(api, 'uploadDocument').mockResolvedValue({
      id: 'up-1',
      original_filename: 'late.pdf',
    } as never)
    await setup(
      draft(
        [
          draftItem({
            project_name: ' ',
            amount: '0',
            contract_entity: '',
            payee_bank_account: '',
            default_contract_document_ids: [],
            auto_generate_payment_form: false,
            has_invoice: true,
          }),
        ],
        { has_payment_form_template: false },
      ),
    )
    const refusedWith = async (text: string) => {
      fireEvent.click(submitButton())
      // in the row and in the toast
      expect((await screen.findAllByText(text)).length).toBeGreaterThan(0)
      expect(submit).not.toHaveBeenCalled()
    }

    await refusedWith('feishu.payment.project_name *')
    type(screen.getByLabelText('feishu.payment.project_name'), 'Racks')
    await refusedWith('feishu.payment.amount > 0')
    type(screen.getByLabelText('feishu.payment.amount'), '100')
    await refusedWith('feishu.payment.validation_entity_required')
    await pickOption(screen.getByLabelText('feishu.payment.contract_entity'), '示例公司')
    await refusedWith('feishu.payment.validation_bank_required')
    type(screen.getByLabelText('feishu.payment.payee_bank_account'), '0000')
    await refusedWith('feishu.payment.validation_payment_form_required')
    chooseFile(
      screen.getByRole('button', { name: /upload_payment_form/ }),
      new File(['x'], 'late.pdf'),
    )
    await screen.findByRole('button', { name: /late\.pdf/ })
    await refusedWith('feishu.payment.validation_contract_doc_required')
    fireEvent.click(screen.getByLabelText('doc-contract.pdf'))
    await refusedWith('feishu.payment.validation_invoice_doc_required')
    fireEvent.click(screen.getByLabelText('feishu.payment.invoice_later'))

    fireEvent.click(submitButton())
    await waitFor(() => expect(submit).toHaveBeenCalledTimes(1))
    expect(sentItem()).toMatchObject({ amount: '100', has_invoice: false, invoice_document_ids: [] })
  })

  it.each([
    [
      'is already in another approval',
      { active_approval_id: 'appr-9', warnings: ['active_approval:202605200009'] },
      'warning_active_approval',
    ],
    ['has been paid', { warnings: ['already_paid'] }, 'warning_already_paid'],
  ])('cannot submit when an instalment %s', async (_name, patch, warning) => {
    await setup(
      draft([
        draftItem(),
        draftItem({ schedule_id: 's-2', installment_no: 2, ...patch }),
      ]),
    )

    expect(await screen.findByText(`feishu.payment.${warning}`)).toBeInTheDocument()
    expect(submitButton()).toBeDisabled()
  })

  it('cannot submit a currency the approval form does not know until it is changed', async () => {
    await setup(draft([draftItem({ currency: 'EUR' })]))

    expect(screen.getByText('feishu.payment.warning_unsupported_currency')).toBeInTheDocument()
    expect(submitButton()).toBeDisabled()

    await pickOption(screen.getByLabelText('feishu.payment.currency'), 'HKD')
    expect(submitButton()).toBeEnabled()
  })

  it('cannot submit without a bound Feishu account', async () => {
    await setup(draft([draftItem()], { initiator_bound: false }))

    expect(screen.getByText('feishu.payment.initiator_not_bound')).toBeInTheDocument()
    expect(submitButton()).toBeDisabled()
  })

  it('points to the supplier record when its bank account is missing', async () => {
    await setup(draft([draftItem({ payee_bank_account: '' })]))

    const alert = screen.getByText('feishu.payment.warning_missing_bank').closest('[role="alert"]')
    expect(within(alert as HTMLElement).getByRole('link')).toHaveAttribute(
      'href',
      '/suppliers/sup-1',
    )
  })
})

describe('FeishuPaymentApprovalModal: when a request fails or repeats', () => {
  it('submits once on a double click', async () => {
    const pending = deferred<FeishuPaymentApproval>()
    submit.mockReturnValue(pending.promise)
    const { onSubmitted } = await setup()

    fireEvent.click(submitButton())
    fireEvent.click(submitButton())
    pending.resolve(approval())

    await waitFor(() => expect(onSubmitted).toHaveBeenCalledTimes(1))
    expect(submit).toHaveBeenCalledTimes(1)
  })

  it('shows the refusal and retries under the same idempotency key', async () => {
    submit.mockRejectedValueOnce(apiError(502, 'Feishu did not answer'))
    const { onClose, onSubmitted } = await setup()

    fireEvent.click(submitButton())
    expect(await screen.findByText('Feishu did not answer')).toBeInTheDocument()
    expect(onSubmitted).not.toHaveBeenCalled()
    expect(onClose).not.toHaveBeenCalled()

    // The button ignores clicks until the failed attempt has wound up.
    await waitFor(() => {
      fireEvent.click(submitButton())
      expect(submit).toHaveBeenCalledTimes(2)
    })
    await waitFor(() => expect(onSubmitted).toHaveBeenCalledTimes(1))
    expect(submit.mock.calls[1][0].idempotency_key).toBe(submit.mock.calls[0][0].idempotency_key)
  })

  it('closes and says why when the draft cannot be prepared', async () => {
    vi.spyOn(feishuPaymentApi, 'prepareDraft').mockRejectedValue(
      apiError(409, 'Bill is not confirmed'),
    )
    const onClose = vi.fn()
    renderWithProviders(
      <FeishuPaymentApprovalModal
        open
        scheduleIds={['s-1']}
        onClose={onClose}
        onSubmitted={vi.fn()}
      />,
    )

    expect(await screen.findByText('Bill is not confirmed')).toBeInTheDocument()
    expect(onClose).toHaveBeenCalledTimes(1)
    expect(submitButton()).toBeDisabled()
  })
})

describe('FeishuPaymentApprovalModal: uploads', () => {
  const uploaded = (id: string) =>
    ({ id, original_filename: `${id}.pdf`, content_type: 'application/pdf', file_size: 1 }) as never
  const choose = (button: RegExp, name: string, index = 0) =>
    chooseFile(screen.getAllByRole('button', { name: button })[index], new File(['x'], name))

  it('cannot be submitted until every upload has finished', async () => {
    const quote = deferred<never>()
    const scan = deferred<never>()
    vi.spyOn(api, 'uploadDocument').mockImplementation((file) =>
      file.name === 'quote.pdf' ? quote.promise : scan.promise,
    )
    await setup()
    choose(/upload_other_file/, 'quote.pdf')
    choose(/upload_contract_file/, 'scan.pdf')
    expect(submitButton()).toBeDisabled()
    expect(screen.getByText('feishu.payment.upload_in_progress')).toBeInTheDocument()

    await act(async () => quote.resolve(uploaded('up-quote')))
    expect(submitButton()).toBeDisabled()
    await act(async () => scan.resolve(uploaded('up-scan')))
    expect(submitButton()).toBeEnabled()
    fireEvent.click(submitButton())

    await waitFor(() => expect(submit).toHaveBeenCalledTimes(1))
    expect(sentItem()).toMatchObject({
      contract_document_ids: ['doc-contract', 'up-scan'],
      other_document_ids: ['up-quote'],
    })
  })

  // It used to be submitted without the file as soon as the toast had gone.
  it('stops at a failed upload until it is uploaded again or given up', async () => {
    const upload = vi
      .spyOn(api, 'uploadDocument')
      .mockRejectedValue(apiError(413, 'File too large'))
    await setup()
    choose(/upload_other_file/, 'huge.pdf')
    const failure = (await screen.findByText(/huge\.pdf/)).closest('[role="alert"]') as HTMLElement
    expect(failure).toHaveTextContent('File too large')

    fireEvent.click(submitButton())
    expect(
      (await screen.findAllByText('feishu.payment.validation_upload_failed')).length,
    ).toBeGreaterThan(0)
    expect(submit).not.toHaveBeenCalled()

    upload.mockResolvedValueOnce(uploaded('up-huge'))
    fireEvent.click(within(failure).getByRole('button', { name: 'feishu.payment.upload_retry' }))
    await screen.findByText('up-huge.pdf')
    expect(failure).not.toBeInTheDocument()

    choose(/upload_other_file/, 'extra.pdf')
    const second = (await screen.findByText(/extra\.pdf/)).closest('[role="alert"]') as HTMLElement
    fireEvent.click(within(second).getByRole('button', { name: 'feishu.payment.upload_give_up' }))
    fireEvent.click(submitButton())

    await waitFor(() => expect(submit).toHaveBeenCalledTimes(1))
    expect(sentItem().other_document_ids).toEqual(['up-huge'])
  })

  it('does not turn "invoice later" around when an invoice upload arrives', async () => {
    const pending = deferred<never>()
    vi.spyOn(api, 'uploadDocument').mockReturnValue(pending.promise)
    await setup(draft([draftItem({ has_invoice: true })]))
    choose(/upload_invoice_file/, 'invoice.pdf')
    fireEvent.click(screen.getByLabelText('feishu.payment.invoice_later'))
    await act(async () => pending.resolve(uploaded('up-invoice')))

    fireEvent.click(submitButton())
    await waitFor(() => expect(submit).toHaveBeenCalledTimes(1))
    expect(sentItem()).toMatchObject({ has_invoice: false, invoice_document_ids: [] })
  })

  it('does not attach a late upload to the instalment the dialog was opened for next', async () => {
    const pending = deferred<never>()
    vi.spyOn(api, 'uploadDocument').mockReturnValue(pending.promise)
    vi.spyOn(feishuPaymentApi, 'prepareDraft').mockImplementation(async ([id]) =>
      draft([draftItem({ schedule_id: id, schedule_label: `Label ${id}` })]),
    )
    function Page() {
      const [id, setId] = useState('s-1')
      return (
        <>
          <button onClick={() => setId('s-2')}>open s-2</button>
          <FeishuPaymentApprovalModal
            open
            scheduleIds={[id]}
            onClose={vi.fn()}
            onSubmitted={vi.fn()}
          />
        </>
      )
    }
    renderWithProviders(<Page />)
    await screen.findByText('feishu.payment.reason')
    choose(/upload_other_file/, 'quote.pdf')

    fireEvent.click(screen.getByText('open s-2'))
    await waitFor(() => expect(submitButton()).toBeEnabled())
    await act(async () => pending.resolve(uploaded('up-quote')))
    fireEvent.click(submitButton())

    await waitFor(() => expect(submit).toHaveBeenCalledTimes(1))
    expect(sentItem()).toMatchObject({ schedule_id: 's-2', other_document_ids: [] })
  })
})
