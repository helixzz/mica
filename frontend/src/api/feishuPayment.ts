import { client } from './client'

export interface FeishuApproverCandidate {
  open_id: string
  user_id?: string | null
  name: string
}

export interface FeishuSelectableNode {
  node_id: string
  name: string
  node_type: string
  multi: boolean
  candidates: FeishuApproverCandidate[]
}

export interface FeishuApprovalMetadata {
  enabled: boolean
  approval_code: string
  approval_name: string
  entities: string[]
  currencies: string[]
  selectable_nodes: FeishuSelectableNode[]
  default_approvers: Record<string, string[]>
  initiator_bound: boolean
  contact_api_available: boolean
  has_payment_form_template: boolean
}

export interface FeishuDocBrief {
  document_id: string
  filename: string
  content_type: string
  file_size: number
}

export interface FeishuInvoiceCandidate {
  invoice_id: string
  invoice_number: string
  internal_number: string
  total_amount: string
  currency: string
  invoice_date?: string | null
  documents: FeishuDocBrief[]
}

export interface FeishuDraftItem {
  schedule_id: string
  installment_no: number
  schedule_label: string
  schedule_status: string
  contract_id?: string | null
  contract_number: string
  po_id: string
  po_number: string
  pr_number?: string | null
  is_foreign: boolean
  project_name: string
  fee_attribution: 'rd' | 'non_rd'
  contract_entity: string
  raw_company_name: string
  entity_supported: boolean
  amount: string
  currency: string
  currency_supported?: boolean
  supplier_id?: string | null
  payee_name: string
  payee_bank: string
  payee_bank_account: string
  swift: string
  routing_number: string
  address: string
  notes: string
  has_invoice: boolean
  auto_generate_payment_form: boolean
  contract_documents: FeishuDocBrief[]
  default_contract_document_ids: string[]
  invoice_candidates: FeishuInvoiceCandidate[]
  default_invoice_id?: string | null
  default_invoice_document_ids: string[]
  active_approval_id?: string | null
  warnings: string[]
}

export interface FeishuDraftResponse {
  metadata: FeishuApprovalMetadata
  reason: string
  payment_deadline: string
  items: FeishuDraftItem[]
}

export interface FeishuPaymentSubmitItem {
  schedule_id: string
  is_foreign: boolean
  project_name: string
  fee_attribution: 'rd' | 'non_rd'
  contract_entity: string
  contract_number: string
  amount: string | number
  currency: 'CNY' | 'USD' | 'HKD'
  payee_name: string
  payee_bank: string
  payee_bank_account: string
  swift: string
  routing_number: string
  address: string
  notes: string
  has_invoice: boolean
  invoice_id?: string | null
  auto_generate_payment_form: boolean
  payment_form_document_id?: string | null
  contract_document_ids: string[]
  invoice_document_ids: string[]
  other_document_ids: string[]
  sync_attachments_to_contract: boolean
}

export interface FeishuPaymentSubmitPayload {
  reason: string
  payment_deadline: string
  node_approvers: Record<string, string[]>
  idempotency_key?: string
  items: FeishuPaymentSubmitItem[]
}

export interface EntityPreviewData {
  contract_id?: string | null
  contract_number?: string | null
  contract_title?: string | null
  contract_status?: string | null
  contract_total?: string | null
  contract_signed_date?: string | null
  contract_expiry_date?: string | null
  po_id?: string | null
  po_number?: string | null
  po_status?: string | null
  po_total?: string | null
  po_amount_paid?: string | null
  po_qty_received?: string | null
  po_qty_ordered?: string | null
  pr_id?: string | null
  pr_number?: string | null
  pr_title?: string | null
  supplier_name?: string | null
  company_name?: string | null
}

export interface FeishuPaymentApprovalItemOut extends EntityPreviewData {
  id: string
  row_index: number
  payment_schedule_id?: string | null
  payment_record_id?: string | null
  payment_number?: string | null
  payment_status?: string | null
  invoice_id?: string | null
  installment_no?: number | null
  schedule_label?: string | null
  project_name?: string | null
  amount: string
  currency: string
  is_foreign: boolean
  fee_attribution: string
  contract_entity?: string | null
  has_invoice: boolean
}

export interface FeishuTimelineEntry {
  type: string
  time?: string | null
  user: string
  node_key: string
  comment: string
  files: { title: string; type: string }[]
}

export interface FeishuPaymentApproval {
  id: string
  instance_code: string
  serial_number?: string | null
  approval_code: string
  initiator_id?: string | null
  initiator_name?: string | null
  reason?: string | null
  payment_deadline?: string | null
  feishu_status: string
  business_stage:
    | 'in_review'
    | 'waiting_paper'
    | 'finance_review'
    | 'paying'
    | 'paid_pending_invoice'
    | 'completed'
    | 'rejected'
    | 'canceled'
  current_node_name?: string | null
  paid_at?: string | null
  completed_at?: string | null
  source: 'mica' | 'linked'
  receipt_documents: FeishuDocBrief[]
  supplement_invoice_documents: FeishuDocBrief[]
  timeline: FeishuTimelineEntry[]
  last_synced_at?: string | null
  sync_error?: string | null
  created_at?: string | null
  totals_by_currency: Record<string, string>
  items: FeishuPaymentApprovalItemOut[]
}

export interface UnlinkedRemoteApproval {
  instance_code: string
  serial_number?: string | null
  feishu_status: string
  business_stage: string
  current_node_name?: string | null
  reason: string
  payment_deadline?: string | null
  started_at?: string | null
  paid_at?: string | null
  rows: {
    project_name: string
    contract_number: string
    contract_entity: string
    amount: string
    currency: string
    has_invoice: boolean
  }[]
}

/** How an approval differs from the instalments it would be linked to. Totals are per currency. */
export interface FeishuApprovalLinkCheck {
  serial_number: string | null
  needs_confirmation: boolean
  amount_differs: boolean
  approval_totals: Record<string, string>
  schedule_totals: Record<string, string>
  /** What Mica would record as paid. */
  recorded_totals: Record<string, string>
  payee_differs: boolean
  approval_payees: string[]
  schedule_payees: string[]
}

export interface EligibleScheduleItem extends EntityPreviewData {
  schedule_id: string
  installment_no: number
  label: string
  status: string
  planned_amount: string
  planned_date?: string | null
  currency: string
}

export const feishuPaymentApi = {
  getMetadata: (refresh = false) =>
    client
      .get<FeishuApprovalMetadata>('/feishu/payment-approvals/metadata', { params: { refresh } })
      .then((r) => r.data),

  listEligibleSchedules: (limit = 200) =>
    client
      .get<EligibleScheduleItem[]>('/feishu/payment-approvals/eligible-schedules', {
        params: { limit },
      })
      .then((r) => r.data),

  prepareDraft: (scheduleIds: string[]) =>
    client
      .post<FeishuDraftResponse>('/feishu/payment-approvals/draft', { schedule_ids: scheduleIds })
      .then((r) => r.data),

  submitApproval: (payload: FeishuPaymentSubmitPayload) =>
    client.post<FeishuPaymentApproval>('/feishu/payment-approvals', payload).then((r) => r.data),

  listApprovals: (params?: {
    contract_id?: string
    po_id?: string
    schedule_id?: string
    business_stage?: string
    limit?: number
  }) =>
    client
      .get<FeishuPaymentApproval[]>('/feishu/payment-approvals', { params })
      .then((r) => r.data),

  getApproval: (id: string) =>
    client.get<FeishuPaymentApproval>(`/feishu/payment-approvals/${id}`).then((r) => r.data),

  syncApproval: (id: string) =>
    client.post<FeishuPaymentApproval>(`/feishu/payment-approvals/${id}/sync`).then((r) => r.data),

  syncAllPending: () =>
    client
      .post<{ checked: number; synced: number; failed: number }>('/feishu/payment-approvals/sync-all')
      .then((r) => r.data),

  listUnlinkedRemote: (params?: { days?: number; only_mine?: boolean; limit?: number }) =>
    client
      .get<UnlinkedRemoteApproval[]>('/feishu/payment-approvals/unlinked-remote', { params })
      .then((r) => r.data),

  checkLink: (instanceCode: string, scheduleIds: string[]) =>
    client
      .post<FeishuApprovalLinkCheck>('/feishu/payment-approvals/link/check', {
        instance_code: instanceCode,
        schedule_ids: scheduleIds,
      })
      .then((r) => r.data),

  linkExisting: (instanceCode: string, scheduleIds: string[], confirmDifferences = false) =>
    client
      .post<FeishuPaymentApproval>('/feishu/payment-approvals/link', {
        instance_code: instanceCode,
        schedule_ids: scheduleIds,
        confirm_differences: confirmDifferences,
      })
      .then((r) => r.data),

  subscribeEvents: () =>
    client
      .post<{ subscribed: boolean; approval_code: string; already_subscribed: boolean }>(
        '/admin/feishu/subscribe-approval',
      )
      .then((r) => r.data),

  openDocument: async (documentId: string) => {
    const { data } = await client.get<{ download_url: string }>(
      `/documents/${documentId}/token`,
    )
    window.open(data.download_url, '_blank', 'noopener,noreferrer')
  },
}
