import type {
  FeishuDocBrief,
  FeishuDraftItem,
  FeishuDraftResponse,
  FeishuPaymentApproval,
} from '@/api/feishuPayment'

export function doc(id: string, filename = `${id}.pdf`): FeishuDocBrief {
  return { document_id: id, filename, content_type: 'application/pdf', file_size: 1024 }
}

/** An instalment that can be submitted as it is. */
export function draftItem(patch: Partial<FeishuDraftItem> = {}): FeishuDraftItem {
  return {
    schedule_id: 's-1',
    installment_no: 1,
    schedule_label: 'Down payment',
    schedule_status: 'planned',
    contract_id: 'c-1',
    contract_number: 'ACME-2026-001',
    po_id: 'po-1',
    po_number: 'PO-2026-0001',
    pr_number: null,
    is_foreign: false,
    project_name: 'ACME racks',
    fee_attribution: 'non_rd',
    contract_entity: '示例公司',
    raw_company_name: '示例公司',
    entity_supported: true,
    amount: '12500.50',
    currency: 'CNY',
    supplier_id: 'sup-1',
    payee_name: 'ACME Hosting',
    payee_bank: 'Example Bank',
    payee_bank_account: '0000111122',
    swift: '',
    routing_number: '',
    address: '',
    notes: '',
    has_invoice: false,
    auto_generate_payment_form: true,
    contract_documents: [doc('doc-contract')],
    default_contract_document_ids: ['doc-contract'],
    invoice_candidates: [],
    default_invoice_id: null,
    default_invoice_document_ids: [],
    active_approval_id: null,
    warnings: [],
    ...patch,
  }
}

export function draft(
  items: FeishuDraftItem[] = [draftItem()],
  metadata: Partial<FeishuDraftResponse['metadata']> = {},
): FeishuDraftResponse {
  return {
    reason: 'Rack rental',
    payment_deadline: '2026-05-20',
    metadata: {
      enabled: true,
      approval_code: 'code',
      approval_name: 'Payment',
      entities: ['示例公司', 'Acme Procurement Co.'],
      currencies: ['CNY', 'USD', 'HKD'],
      selectable_nodes: [
        {
          node_id: 'node-1',
          name: 'Manager',
          node_type: 'AND',
          multi: false,
          candidates: [
            { open_id: 'ou_alice', name: 'Alice' },
            { open_id: 'ou_bob', name: 'Bob' },
          ],
        },
      ],
      default_approvers: { 'node-1': ['ou_alice'] },
      initiator_bound: true,
      contact_api_available: true,
      has_payment_form_template: true,
      ...metadata,
    },
    items,
  }
}

export function approval(patch: Partial<FeishuPaymentApproval> = {}): FeishuPaymentApproval {
  return {
    id: 'appr-1',
    instance_code: 'inst-0001-long-code',
    serial_number: '202605200001',
    approval_code: 'code',
    initiator_name: 'Alice',
    reason: 'Rack rental',
    payment_deadline: '2026-05-20',
    feishu_status: 'PENDING',
    business_stage: 'in_review',
    current_node_name: null,
    source: 'mica',
    receipt_documents: [],
    supplement_invoice_documents: [],
    timeline: [],
    sync_error: null,
    totals_by_currency: { CNY: '12500.50' },
    items: [],
    ...patch,
  }
}
