import i18n from '@/i18n'

import { client, getToken } from './client'

export interface User {
  id: string
  username: string
  email: string
  display_name: string
  role: string
  company_id: string
  department_id: string | null
  preferred_locale: string
  is_active: boolean
}

export interface ProxyCandidate {
  id: string
  display_name: string
  email: string
  role: string
  department_id: string | null
  company_id: string
}

export interface TokenResponse {
  access_token: string
  token_type: 'bearer'
  expires_in: number
}

export interface LoginOptionsResponse {
  saml_enabled: boolean
  saml_login_url: string | null
}

export interface Company {
  id: string
  code: string
  name_zh: string
  short_name: string | null
  name_en: string | null
  default_locale: string
  default_currency: string
  is_enabled: boolean
  is_deleted: boolean
}

export interface Department {
  id: string
  company_id: string
  code: string
  name_zh: string
  name_en: string | null
}

export interface NotificationDeliveryItem {
  id: string
  notification_id: string
  channel: string
  status: string
  attempts: number
  last_error: string | null
  message_id: string | null
  next_retry_at: string | null
  sent_at: string | null
  created_at: string
  user_id: string
  recipient_username: string
  recipient_name: string
  recipient_email: string
  recipient_feishu_bound: boolean
  category: string
  title: string
  biz_type: string | null
  biz_id: string | null
}

export interface NotificationDeliveryListResponse {
  items: NotificationDeliveryItem[]
  total: number
  failed_count: number
  sent_count: number
  pending_count: number
}

export interface SchedulerJob {
  id: string
  name: string
  schedule: string
  description: string
  enabled: boolean
}

export interface DeliveryAddress {
  id: string
  label: string | null
  contact_name: string
  contact_phone: string
  detail: string
  /** null means a company-wide entry maintained by admins / procurement managers. */
  owner_id: string | null
  company_id: string | null
  is_shared: boolean
  shared_scope?: 'public' | 'restricted'
  usage_count: number
  last_used_at: string | null
  is_active: boolean
  created_at: string
  updated_at: string
}

export interface DeliveryAddressInput {
  label?: string | null
  contact_name: string
  contact_phone: string
  detail: string
  is_shared?: boolean
  shared_scope?: 'public' | 'restricted'
}

export interface Supplier {
  id: string
  code: string
  name: string
  tax_number: string | null
  contact_name: string | null
  contact_phone: string | null
  contact_email: string | null
  payee_name: string | null
  payee_bank: string | null
  payee_bank_account: string | null
  notes: string | null
  is_enabled: boolean
  is_deleted: boolean
}

export interface Item {
  id: string
  code: string
  name: string
  category: string | null
  category_id: string | null
  uom: string
  specification: string | null
  requires_serial: boolean
  is_enabled: boolean
  is_deleted: boolean
  catalog_visibility?: 'public' | 'internal'
  catalog_guide_price?: string | number | null
  skip_it_review?: boolean
  default_expense_type_id?: string | null
  allow_auto_procurement_pass?: boolean
}

export interface PRItem {
  id?: string
  line_no: number
  item_id: string | null
  item_name: string
  specification: string | null
  supplier_id: string | null
  qty: number | string
  uom: string
  unit_price: number | string | null
  amount?: number | string
  fulfilled_internally?: boolean
  internal_fulfillment_note?: string | null
  fulfilled_qty?: string | null
  is_fully_fulfilled?: boolean | null
  fulfillment_breakdown?: Record<string, string> | null
}

export type PRRequestCategory = 'it_hardware' | 'software' | 'general'

export interface PurchaseRequisition {
  id: string
  pr_number: string
  title: string
  business_reason: string | null
  status: string
  requester_id: string
  requester_name: string
  company_id: string
  company_name: string
  department_id: string | null
  department_name: string
  cost_center_id: string | null
  cost_center_name: string
  expense_type_id: string | null
  expense_type_name?: string
  procurement_category_id: string | null
  procurement_category_name?: string
  request_category?: PRRequestCategory
  intake_track?: 'standard' | 'employee'
  requester_estimated_total?: string | null
  returned_from_stage?: string | null
  triage_assignee_id?: string | null
  triage_assignee_name?: string
  triage_entered_at?: string | null
  it_reviewed_by_id?: string | null
  it_reviewed_by_name?: string
  it_reviewed_at?: string | null
  it_review_comment?: string | null
  procurement_reviewed_by_id?: string | null
  procurement_reviewed_by_name?: string
  procurement_reviewed_at?: string | null
  procurement_review_comment?: string | null
  internal_fulfillment_note?: string | null
  currency: string
  total_amount: string
  required_date: string | null
  delivery_address: string | null
  delivery_contact_name: string | null
  delivery_contact_phone: string | null
  delivery_address_id: string | null
  expected_delivery_date: string | null
  submitted_at: string | null
  decided_at: string | null
  decided_by_id: string | null
  decision_comment: string | null
  current_approver_names?: string[]
  current_approval_stage?: string | null
  can_it_triage?: boolean
  preferred_first_approver_id: string | null
  created_at: string
  updated_at: string
  items: PRItem[]
  collaborators: { id: string; display_name: string }[]
}

export interface PRListItem {
  id: string
  pr_number: string
  title: string
  status: string
  requester_id: string
  request_category?: PRRequestCategory
  intake_track?: 'standard' | 'employee'
  triage_assignee_id?: string | null
  triage_entered_at?: string | null
  currency: string
  total_amount: string
  expected_delivery_date: string | null
  submitted_at: string | null
  created_at: string
}

export interface PREmployeeReceiptItem {
  pr_item_id: string
  line_no: number
  item_name: string
  specification: string | null
  uom: string
  qty_ordered: string
  qty_shipped: string
  qty_received: string
  qty_pending_receipt: string
  fulfilled_internally: boolean
  internal_fulfillment_note?: string | null
}

export interface PREmployeeFulfillment {
  pr_id: string
  stage:
    | 'not_started'
    | 'sourcing'
    | 'ordered'
    | 'in_transit'
    | 'partially_received'
    | 'received'
    | 'fulfilled_internally'
  can_confirm_receipt: boolean
  pending_receipt_count: number
  items: PREmployeeReceiptItem[]
}

export interface PRITReviewPayload {
  action: 'approve_external' | 'fulfill_internally' | 'return'
  comment?: string | null
  internal_fulfillment_note?: string | null
  item_updates?: {
    line_id: string
    item_id?: string | null
    item_name?: string | null
    specification?: string | null
    qty?: number | string | null
    uom?: string | null
    fulfilled_internally?: boolean | null
    internal_fulfillment_note?: string | null
  }[]
}

export interface PRProcurementReviewPayload {
  action: 'push_approval' | 'return'
  comment?: string | null
  company_id?: string | null
  cost_center_id?: string | null
  expense_type_id?: string | null
  procurement_category_id?: string | null
  currency?: string | null
  item_updates?: {
    line_id: string
    item_id?: string | null
    item_name?: string | null
    specification?: string | null
    qty?: number | string | null
    uom?: string | null
    unit_price?: number | string | null
  }[]
}

export type FulfillmentType = 'equivalent' | 'downgraded' | 'substitute' | 'supplementary'

export interface FulfillmentLink {
  id: string
  pr_item_id: string
  po_item_id: string
  fulfillment_type: FulfillmentType
  qty_contribution: string
  deviation_note: string | null
  created_by_id: string
  created_at: string
  updated_at: string
}

export interface POItem {
  id: string
  line_no: number
  item_id: string | null
  item_name: string
  specification: string | null
  pr_item_id: string | null
  qty: string
  qty_received: string
  qty_invoiced: string
  uom: string
  unit_price: string
  amount: string
  fulfillment_links: FulfillmentLink[]
}

export interface PurchaseOrder {
  id: string
  po_number: string
  pr_id: string
  pr_number?: string | null
  pr_title?: string | null
  supplier_id: string
  supplier_name?: string | null
  supplier_code?: string | null
  company_id: string
  company_name?: string | null
  status: string
  currency: string
  total_amount: string
  qty_received: string
  amount_paid: string
  amount_invoiced: string
  source_type: string
  source_ref: string | null
  delivery_address?: string | null
  delivery_contact_name?: string | null
  delivery_contact_phone?: string | null
  delivery_address_id?: string | null
  expected_delivery_date?: string | null
  created_by_id: string
  close_reason?: string | null
  closed_by_id?: string | null
  closed_by_name?: string | null
  closed_at?: string | null
  created_at: string
  updated_at: string
  items: POItem[]
}

export interface PurchaseOrderListItem {
  id: string
  po_number: string
  pr_id: string
  pr_number?: string | null
  pr_title?: string | null
  supplier_id: string
  supplier_name?: string | null
  supplier_code?: string | null
  status: string
  currency: string
  total_amount: string
  amount_paid: string
  amount_invoiced: string
  qty_received: string
  source_type: string
  created_at: string
  updated_at: string
}

export interface PRConversionPreviewItem {
  pr_item_id: string
  line_no: number
  item_name: string
  qty: string
  uom: string
  unit_price: string | null
  amount: string
}

export interface PRConversionPreviewGroup {
  supplier_id: string
  supplier_name: string | null
  supplier_code: string | null
  item_count: number
  subtotal: string
  items: PRConversionPreviewItem[]
}

export interface PRQuoteCandidate {
  pr_item_id: string
  line_no: number
  item_id: string
  item_name: string
  supplier_id: string
  supplier_name: string | null
  supplier_code: string | null
  unit_price: string
  currency: string
  source_ref: string
  already_exists: boolean
  already_up_to_date: boolean
}

export interface DocumentTemplate {
  id: string
  code: string
  name: string
  description: string | null
  template_document_id: string | null
  template_filename: string | null
  template_size: number | null
  filename_template: string
  is_enabled: boolean
}

export interface Contract {
  id: string
  contract_number: string
  po_id: string | null
  po_number?: string | null
  po_status?: string | null
  supplier_id: string
  supplier_name?: string | null
  company_id?: string | null
  company_name?: string | null
  contract_type?: 'po_linked' | 'recurring_service'
  service_category?: 'idc' | 'network' | 'cloud' | 'saas' | 'other_service' | null
  billing_mode?: 'fixed' | 'usage_based' | null
  billing_cycle?: 'monthly' | 'bimonthly' | 'quarterly' | 'annual' | null
  billing_day?: number | null
  estimated_period_amount?: string | null
  monthly_budget_cap?: string | null
  mom_increase_pct_threshold?: string | null
  mom_increase_min_abs_cny?: string | null
  exception_approval_mode?: 'auto_threshold' | 'always' | 'never'
  auto_confirm_fixed?: boolean
  is_uncapped?: boolean
  cost_center_id?: string | null
  cost_center_name?: string | null
  department_id?: string | null
  department_name?: string | null
  expense_type_id?: string | null
  procurement_category_id?: string | null
  owner_id?: string | null
  owner_name?: string | null
  collaborator_ids?: string[] | null
  parent_contract_id?: string | null
  renewal_reminder_days?: number
  title: string
  current_version: number
  status: string
  currency: string
  total_amount: string
  signed_date: string | null
  effective_date: string | null
  expiry_date: string | null
  notes: string | null
  created_at: string
  linked_pos?: {
    id: string
    po_number: string
    status: string
    total_amount: string
    currency: string
  }[]
}

export interface MonthlyBill {
  schedule_id: string
  contract_id: string
  contract_number: string
  contract_title: string
  service_category: string | null
  billing_mode: 'fixed' | 'usage_based' | null
  billing_cycle: string | null
  supplier_id: string
  supplier_name: string
  company_id: string | null
  company_name: string | null
  cost_center_id: string | null
  cost_center_name: string | null
  owner_id: string | null
  owner_name: string | null
  collaborator_ids?: string[]
  currency: string
  installment_no: number
  billing_period: string | null
  bill_number: string | null
  label: string
  planned_amount: string
  confirmed_amount: string | null
  effective_amount: string
  actual_amount: string | null
  monthly_budget_cap: string | null
  prev_period_amount: string | null
  planned_date: string | null
  status: string
  service_confirmed_at: string | null
  service_confirmed_by_name: string | null
  service_confirm_note: string | null
  bill_document_id: string | null
  invoice_id: string | null
  payment_record_id: string | null
  exception_status: 'none' | 'warn_only' | 'pending_approval' | 'approved' | 'rejected' | 'returned'
  exception_reasons_json: Record<string, unknown>[] | null
  active_approval_instance_id: string | null
  confirmation_version: number
  feishu_approval_serial: string | null
  feishu_approval_stage: string | null
  auto_confirm_fixed: boolean
}

export interface ContractVersion {
  id: string
  contract_id: string
  version_number: number
  change_type: string
  change_reason: string | null
  change_summary: string | null
  snapshot_json: Record<string, unknown>
  changed_by_id: string | null
  created_at: string
}

export interface ShipmentItem {
  id: string
  po_item_id: string
  line_no: number
  item_name: string
  qty_shipped: string
  qty_received: string
  unit_price: string
}

export interface Shipment {
  id: string
  shipment_number: string
  po_id: string
  po_number?: string | null
  contract_id: string | null
  contract_number?: string | null
  batch_no: number
  is_default: boolean
  status: string
  carrier: string | null
  tracking_number: string | null
  expected_date: string | null
  actual_date: string | null
  notes: string | null
  created_at: string
  items: ShipmentItem[]
}

export interface Receipt {
  id: string
  po_id: string
  po_item_id: string
  shipment_id: string | null
  qty: string
  received_by_id: string | null
  received_by_name: string | null
  received_at: string
  notes: string | null
  created_at: string
}

export interface PaymentRecord {
  id: string
  payment_number: string
  po_id: string | null
  po_number?: string | null
  contract_id: string | null
  contract_number?: string | null
  schedule_item_id: string | null
  installment_no: number
  amount: string
  currency: string
  due_date: string | null
  payment_date: string | null
  payment_method: string
  transaction_ref: string | null
  invoice_timing?: string | null
  invoice_id?: string | null
  invoice_due_date?: string | null
  status: string
  notes: string | null
  created_at: string
}

export interface InvoiceLine {
  id: string
  po_item_id: string | null
  line_type: 'product' | 'freight' | 'adjustment' | 'tax_surcharge' | 'note'
  line_no: number
  item_name: string
  qty: string
  unit_price: string
  subtotal: string
  tax_amount: string
}

export interface InvoiceAttachment {
  document_id: string
  role: string
  display_order: number
  original_filename: string
  content_type: string
  file_size: number
}

export interface InvoiceLinkedPO {
  id: string
  po_number: string
  status: string
  total_amount: string
  currency: string
}

export interface InvoiceLinkedPayment {
  id: string
  payment_number: string
  po_id: string
  contract_id?: string | null
  amount: string
  currency: string
  status: string
  payment_date?: string | null
  due_date?: string | null
}

export interface Invoice {
  id: string
  internal_number: string
  invoice_number: string
  supplier_id: string
  supplier_name?: string | null
  invoice_date: string
  due_date: string | null
  subtotal: string
  tax_amount: string
  total_amount: string
  currency: string
  tax_number: string | null
  status: string
  is_fully_matched: boolean
  notes: string | null
  created_at: string
  lines: InvoiceLine[]
  attachments: InvoiceAttachment[]
  linked_pos?: InvoiceLinkedPO[]
  linked_payments?: InvoiceLinkedPayment[]
}

export interface InvoiceListRow {
  id: string
  internal_number: string
  invoice_number: string
  supplier_id: string
  supplier_name?: string | null
  po_numbers?: string[]
  invoice_date: string
  subtotal: string
  tax_amount: string
  total_amount: string
  currency: string
  status: string
  is_fully_matched: boolean
  created_at: string
}

export interface InvoiceValidation {
  line_no: number
  po_item_id: string | null
  invoiced_subtotal: string
  po_remaining: string | null
  overage: string
  severity: 'ok' | 'warn' | 'error'
  message: string | null
}

export interface InvoiceCreateResponse {
  invoice: Invoice
  validations: InvoiceValidation[]
}

export interface POProgress {
  po_id: string
  po_number: string
  total_amount: string
  amount_paid: string
  amount_invoiced: string
  total_qty: string
  qty_received: string
  qty_invoiced: string
  pct_received: number
  pct_invoiced: number
  pct_paid: number
}

export interface ApprovalTask {
  id: string
  instance_id: string
  stage_order: number
  stage_name: string
  assignee_id: string
  assignee_role: string | null
  status: string
  action: string | null
  comment: string | null
  assigned_at: string
  acted_at: string | null
  biz_id: string | null
  biz_number: string | null
  biz_title: string | null
  biz_amount: number | null
  biz_currency?: string | null
  submitter_name: string | null
}

export interface ApprovalPreviewCandidate {
  user_id: string
  display_name: string
  role: string
  via_delegation_from: string | null
  department_id: string | null
}

export interface ApprovalPreviewStage {
  order: number
  stage_name: string
  approver_role: string
  candidates: ApprovalPreviewCandidate[]
  fallback_to_admin: boolean
}

export interface ApprovalPreview {
  biz_type: string
  amount: string
  matched_rule_id: string | null
  matched_rule_name: string | null
  is_legacy_fallback: boolean
  stages: ApprovalPreviewStage[]
}

export interface FieldManifest {
  resource: string
  role: string
  fields: Record<string, boolean>
}

export interface DocumentOut {
  id: string
  original_filename: string
  content_type: string
  file_size: number
  content_hash: string
  doc_category: string
  created_at: string
}

export interface SKUPriceRecord {
  id: string
  item_id: string
  supplier_id: string | null
  price: string
  currency: string
  quotation_date: string
  source_type: string
  source_ref: string | null
  entered_by_id: string | null
  notes: string | null
}

export interface SKUBenchmark {
  item_id: string
  window_days: number
  avg_price: string
  median_price: string
  stddev: string
  min_price: string
  max_price: string
  sample_size: number
}

export interface SKUAnomaly {
  id: string
  item_id: string
  item_code?: string | null
  item_name?: string | null
  price_record_id: string | null
  baseline_avg_price: string
  observed_price: string
  deviation_pct: string
  severity: string
  status: string
  notes: string | null
}

export interface SKUTrendPoint {
  date: string
  price: string
  supplier_id: string | null
  source_type: string
}

export interface SKUPurchaseHistory {
  date: string
  supplier_name: string
  unit_price: number
  qty: number
  amount: number
  po_number: string
  deviation_pct: number | null
}

export interface SKUPurchaseStats {
  count: number
  total_qty: number
  total_amount: number
  avg_price: number | null
  median_price: number | null
  min_price: number | null
  max_price: number | null
}

export interface SKUMarketStats {
  sample_count: number
  avg_price: number
  median_price: number
  min_price: number
  max_price: number
  volatility_pct: number
  current_price: number
  current_vs_avg_pct: number
  signal: 'below_avg' | 'above_avg' | 'at_avg'
}

export interface SKUSupplierComparison {
  supplier_name: string
  avg_price: number
  count: number
  last_date: string
}

export interface SKUInsights {
  purchase_history: SKUPurchaseHistory[]
  purchase_stats: SKUPurchaseStats
  market_stats: SKUMarketStats | null
  supplier_comparison: SKUSupplierComparison[]
}

export interface SKUForecast {
  trend: "up" | "down" | "flat"
  change_pct: number
  next_month_prediction: number | null
  ma_7d: number | null
  ma_30d: number | null
  recent_avg: number
  sample_size: number
}

export interface ContractAttachment {
  document_id: string
  role: string
  display_order: number
  has_ocr: boolean
  ocr_chars: number
  original_filename: string
  content_type: string
  file_size: number
}

export interface ContractSearchHit {
  id: string
  contract_number: string
  title: string
  status: string
  total_amount: string
  expiry_date: string | null
  matched_in: string[]
}

export interface ContractExpiring {
  id: string
  contract_number: string
  title: string
  total_amount: string
  currency: string
  expiry_date: string | null
}

export interface TrendInfo {
  current: number
  previous: number
  direction: 'up' | 'down' | 'flat'
  delta_pct: string
}

export interface DashboardMetrics {
  pr_count: TrendInfo
  po_count: TrendInfo
  po_total_amount: TrendInfo
  pending_approvals: TrendInfo
  expiring_contracts_30d: number
  price_anomalies_pending: number
  invoices_pending_match: number
  invoices_mismatched: number
}

export interface DeviationRate {
  total_links: number
  deviated_links: number
  deviation_rate: number
  window_days: number
}

export interface AgingApproval {
  pr_id: string
  pr_number: string
  title: string
  hours_since_submission: number
  is_overdue: boolean
  is_approaching: boolean
}

export interface PaymentScheduleItemInput {
  installment_no: number
  label: string
  planned_amount: number | string
  planned_date?: string | null
  trigger_type?: string
  trigger_description?: string
  notes?: string
}

export interface PaymentScheduleItem {
  id: string
  contract_id: string | null
  po_id: string | null
  installment_no: number
  label: string
  planned_amount: string
  planned_date: string | null
  trigger_type: string
  trigger_description: string | null
  status: string
  actual_amount: string | null
  actual_date: string | null
  billing_period?: string | null
  bill_number?: string | null
  confirmed_amount?: string | null
  service_confirmed_at?: string | null
  service_confirmed_by_id?: string | null
  service_confirm_note?: string | null
  bill_document_id?: string | null
  exception_status?: string
  exception_reasons_json?: Record<string, unknown>[] | null
  active_approval_instance_id?: string | null
  confirmation_version?: number
  payment_record_id: string | null
  invoice_id: string | null
  notes: string | null
  created_at: string
  updated_at: string
}

export interface PaymentScheduleSummary {
  contract_total: string
  planned_total: string
  paid_total: string
  remaining: string
  total_mismatch: boolean
  items: PaymentScheduleItem[]
}

export interface PaymentForecastMonth {
  month: string
  planned: string
  paid: string
  remaining: string
}

export interface PaymentForecast {
  // Figures are in `currency`; available_currencies lists what else exists.
  currency?: string
  available_currencies?: string[]
  months: PaymentForecastMonth[]
  grand_planned: string
  grand_paid: string
  paid_to_date: string
  undated_planned: string
  out_of_window_planned: string
  grand_contract_remaining: string
}

export interface InvoiceForecastMonth {
  month: string
  invoiceable: string
  invoiced: string
  pending: string
}

export interface InvoiceForecast {
  months: InvoiceForecastMonth[]
  window_invoiceable: string
  window_invoiced: string
  grand_invoiceable_to_date: string
  grand_invoiced_to_date: string
  grand_pending_to_date: string
}

export interface ClassificationItem {
  id: string
  code: string
  label_zh: string
  label_en: string
  sort_order: number
  is_active: boolean
  parent_id?: string | null
  level?: number
  type?: string
}

export interface ClassificationTreeItem extends ClassificationItem {
  children: ClassificationItem[]
}

export interface ClassificationInput {
  code: string
  label_zh: string
  label_en: string
  sort_order?: number
}

export function flattenCategoryTree(tree: ClassificationTreeItem[]): ClassificationItem[] {
  const result: ClassificationItem[] = []
  for (const node of tree) {
    result.push(node)
    for (const child of node.children || []) {
      result.push(child)
    }
  }
  return result
}

export interface InvoiceExtractResult {
  invoice_number: string | null
  invoice_code: string | null
  invoice_date: string | null
  seller_name: string | null
  seller_tax_id: string | null
  buyer_name: string | null
  buyer_tax_id: string | null
  subtotal: string | null
  tax_amount: string | null
  total_amount: string | null
  currency: string
  lines: {
    item_name: string | null
    spec: string | null
    unit: string | null
    qty: string | null
    unit_price: string | null
    tax_rate: string | null
    tax_amount: string | null
    subtotal: string | null
  }[]
  raw_extract_source: string
  confidence: number
  error: string | null
  pages_read?: number
  pages_total?: number
}

export interface DeliveryPlan {
  id: string
  po_id?: string
  contract_id?: string
  item_id: string
  item_name: string
  plan_name: string
  planned_qty: number
  planned_date: string
  actual_qty: number
  actual_date?: string
  status: string
  notes?: string
  created_at: string
  updated_at: string
}

export interface DeliveryPlanOverview {
  total_planned: number
  total_actual: number
  completion_pct: number
  plans: DeliveryPlan[]
}

export interface PODeliverySummary {
  po_plans: DeliveryPlan[]
  contract_plans: DeliveryPlan[]
  all_plans: DeliveryPlan[]
  summary: {
    total_planned: number
    total_actual: number
    completion_pct: number
  }
}

export interface DeliveryPlanCreate {
  po_id?: string
  contract_id?: string
  item_id: string
  plan_name: string
  planned_qty: number
  planned_date: string
  notes?: string
}

export interface DeliveryPlanUpdate {
  po_id?: string
  contract_id?: string
  item_id?: string
  plan_name?: string
  planned_qty?: number
  planned_date?: string
  actual_qty?: number
  actual_date?: string
  status?: string
  notes?: string
}

export interface BudgetSummaryItem {
  cost_center_id: string
  code: string
  label_zh: string
  label_en: string
  annual_budget: number | null
  actual_spend: number
  utilization_pct: number
}

export interface BudgetSummary {
  items: BudgetSummaryItem[]
  total_budget: number
  total_spend: number
  total_utilization_pct: number
}

export interface SpendTrendPoint {
  month: string
  total: number
}

export interface DeptConsumptionItem {
  dept: string
  total: number
  pct: number
}

export interface SupplierScoreItem {
  supplier: string
  total_shipments: number
  avg_delivery_days: number
}

export interface ContractExtractResult {
  contract_number: string | null
  title: string | null
  supplier_name: string | null
  supplier_contact: string | null
  supplier_phone: string | null
  supplier_id: string | null
  start_date: string | null
  end_date: string | null
  total_amount: string | null
  payment_terms: string | null
  delivery_terms: string | null
  items_text: string | null
  description: string | null
  language: string | null
  error: string | null
}

export interface AnalyticsData {
  trend: SpendTrendPoint[]
  departments: DeptConsumptionItem[]
  suppliers: SupplierScoreItem[]
}

export interface InvoiceMatchSummary {
  po_id?: string
  po_number: string
  currency?: string
  total_amount: number
  amount_invoiced: number
  qty_ordered: number
  qty_received: number
  qty_invoiced: number
  match_status: 'matched' | 'partial' | 'unmatched'
}

export interface PaymentCalendarItem {
  id: string
  po_id?: string | null
  po_number: string | null
  contract_id?: string | null
  contract_number: string | null
  currency?: string
  installment_no: number
  amount: number
  due_date: string
  status: string
}


export interface BudgetExecutionItem {
  budget_id: string
  scope_type: string
  scope_id: string
  scope_name: string
  period_start: string
  period_end: string
  budget_amount: number
  actual_spend: number
  execution_pct: number
  remaining: number
  currency: string
}

export interface SupplierScorecardItem {
  supplier_id: string
  supplier_name: string
  total_orders: number
  total_amount: number
  on_time_rate: number
  avg_delivery_days: number
  price_stability: number
  score: number
}

export interface CategoryTrendItem {
  category_id: string
  category_name: string
  avg_price_current: number
  avg_price_prev: number
  change_pct: number
  volume_current: number
  volume_prev: number
}

export interface ApprovalBottleneckData {
  avg_time_to_approve: number
  stages: { stage_label: string; avg_hours: number; pending_count: number; completed_count: number }[]
  top_pending_approvers: { user_id: string; display_name: string; pending_count: number; avg_age_hours: number }[]
  total_pending: number
  total_approved_30d: number
  total_rejected_30d: number
}


export interface AnomalyItem {
  type: string
  severity: string
  title: string
  description: string
  link: string | null
  entity_type?: 'pr' | 'po' | 'contract' | 'supplier' | 'invoice' | 'rfq' | 'item' | 'shipment' | null
  entity_id?: string | null
  entity_label?: string | null
  created_at: string
}

export interface CashFlowMonth {
  month: string
  planned: number
  confirmed: number
  net_outflow: number
}

export interface CashFlowData {
  // Every figure is in `currency`; the list says what else exists.
  currency?: string
  available_currencies?: string[]
  months: CashFlowMonth[]
  total_planned: number
  total_confirmed: number
}

export interface PanelConfig {
  panel_id: string
  x: number
  y: number
  w: number
  h: number
  config?: Record<string, unknown>
}

// ---------------------------------------------------------------------------
// Generic dataset export (GET /exports, GET /exports/{key})
// ---------------------------------------------------------------------------

/** One column of an export sheet. Labels come from the API, never from i18n. */
export interface ExportColumn {
  key: string
  label_zh: string
  label_en: string
}

export interface ExportSheet {
  title_zh: string
  title_en: string
  columns: ExportColumn[]
}

/** Filter keys a dataset declares. Only these may be sent back as query params. */
export type ExportFilterKey =
  | 'company'
  | 'cost_center'
  | 'category'
  | 'date_range'
  | 'department'
  | 'item'
  | 'keyword'
  | 'status'
  | 'supplier'

export interface ExportDataset {
  key: string
  label_zh: string
  label_en: string
  filters: string[]
  /** Allowed values for the `status` filter, supplied by the backend. */
  status_values: string[]
  sheets: ExportSheet[]
}

export type ExportFormat = 'xlsx' | 'csv'

/** Query params accepted by ``GET /exports/{key}`` (all optional). */
export interface ExportParams {
  format?: ExportFormat
  date_from?: string
  date_to?: string
  status?: string[]
  supplier_id?: string
  company_id?: string
  department_id?: string
  cost_center_id?: string
  category_id?: string
  item_id?: string
  q?: string
}

/** Build the download URL. ``status`` is repeated once per selected value. */
export function buildExportUrl(key: string, params: ExportParams = {}): string {
  const search = new URLSearchParams()
  if (params.format) search.set('format', params.format)
  if (params.date_from) search.set('date_from', params.date_from)
  if (params.date_to) search.set('date_to', params.date_to)
  params.status?.filter(Boolean).forEach((value) => search.append('status', value))
  if (params.supplier_id) search.set('supplier_id', params.supplier_id)
  if (params.company_id) search.set('company_id', params.company_id)
  if (params.department_id) search.set('department_id', params.department_id)
  if (params.cost_center_id) search.set('cost_center_id', params.cost_center_id)
  if (params.category_id) search.set('category_id', params.category_id)
  if (params.item_id) search.set('item_id', params.item_id)
  if (params.q) search.set('q', params.q)
  const query = search.toString()
  return `/api/v1/exports/${encodeURIComponent(key)}${query ? `?${query}` : ''}`
}

function filenameFromDisposition(disposition: string | null, fallback: string): string {
  if (!disposition) return fallback
  const utf8 = /filename\*=UTF-8''([^;]+)/i.exec(disposition)
  if (utf8?.[1]) {
    try {
      return decodeURIComponent(utf8[1].trim())
    } catch {
      // fall through to the plain filename form
    }
  }
  const plain = /filename="?([^";]+)"?/i.exec(disposition)
  return plain?.[1]?.trim() || fallback
}

export type ApiTokenScope = 'read' | 'write'

export interface ApiToken {
  id: string
  name: string
  prefix: string
  scopes: string[]
  expires_at: string | null
  revoked_at: string | null
  last_used_at: string | null
  last_used_ip: string | null
  created_at: string
  is_expired: boolean
  is_active: boolean
}

/** Returned by create/rotate only — ``token`` (the plaintext secret) is shown once. */
export interface ApiTokenCreated {
  id: string
  name: string
  prefix: string
  scopes: string[]
  expires_at: string | null
  created_at: string
  token: string
}

export interface AdminApiToken extends ApiToken {
  user_id: string
  username: string
  user_display_name: string
}

export interface ApiTokenCreate {
  name: string
  scopes?: ApiTokenScope[]
  expires_in_days?: number
}

/**
 * Fetch a dataset export and save it as a blob (same pattern as
 * ``POList``'s ledger export). Resolves with the saved filename; rejects with
 * an ``Error`` whose message is the localised backend ``detail`` (empty string
 * when the backend sent none, so callers can fall back to ``export.failed``).
 */
export interface PendingCollectionItem {
  id: string
  rfq_number: string
  title: string
  status: string
  deadline: string | null
  overdue_days: number
  invited_count: number
  outstanding_count: number
  outstanding_suppliers: string[]
  item_count: number
}

export interface RfqQuoteLinePreview {
  line_no: number | null
  item_name: string | null
  specification: string | null
  qty: string | null
  unit_price: string | null
  tax_rate: string | null
  delivery_days: number | null
  confidence: number
}

export interface RfqQuoteExtract {
  supplier_name: string | null
  currency: string | null
  valid_until: string | null
  lines: RfqQuoteLinePreview[]
  confidence: number
  warnings: string[]
  pages_read: number
  pages_total: number
  error: string | null
}

export async function downloadRfqQuotation(rfqId: string): Promise<string> {
  const { data, headers } = await client.get(`/rfqs/${rfqId}/quotation`, {
    responseType: 'blob',
  })
  const blob = new Blob([data as BlobPart], {
    type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  })
  const filename = filenameFromDisposition(
    (headers as Record<string, string>)['content-disposition'],
    'rfq-quotation.xlsx',
  )
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = filename
  document.body.appendChild(a)
  a.click()
  a.remove()
  URL.revokeObjectURL(url)
  return filename
}

export async function downloadExport(key: string, params: ExportParams = {}): Promise<string> {
  const resp = await fetch(buildExportUrl(key, params), {
    headers: {
      Authorization: `Bearer ${getToken() ?? ''}`,
      'Accept-Language': i18n.language || 'zh-CN',
    },
  })
  if (!resp.ok) {
    const body = (await resp.json().catch(() => null)) as { detail?: string } | null
    throw new Error(typeof body?.detail === 'string' ? body.detail : '')
  }
  const blob = await resp.blob()
  const stamp = new Date().toISOString().slice(0, 10).replace(/-/g, '')
  const extension = params.format === 'csv' ? 'csv' : 'xlsx'
  const filename = filenameFromDisposition(
    resp.headers.get('Content-Disposition'),
    `mica-${key}-${stamp}.${extension}`,
  )
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = filename
  document.body.appendChild(a)
  a.click()
  a.remove()
  URL.revokeObjectURL(url)
  return filename
}

export const api = {
  async listDeliveryPlans(params?: { po_id?: string; contract_id?: string; status?: string }): Promise<DeliveryPlan[]> {
    const { data } = await client.get<DeliveryPlan[]>('/delivery-plans', { params })
    return data
  },
  async getDeliveryPlansOverview(): Promise<DeliveryPlanOverview> {
    const { data } = await client.get<DeliveryPlanOverview>('/delivery-plans/overview')
    return data
  },
  async createDeliveryPlan(body: DeliveryPlanCreate): Promise<DeliveryPlan> {
    const { data } = await client.post<DeliveryPlan>('/delivery-plans', body)
    return data
  },
  async updateDeliveryPlan(id: string, body: DeliveryPlanUpdate): Promise<DeliveryPlan> {
    const { data } = await client.patch<DeliveryPlan>(`/delivery-plans/${id}`, body)
    return data
  },
  async deleteDeliveryPlan(id: string): Promise<void> {
    await client.delete(`/delivery-plans/${id}`)
  },
  async getPODeliveryPlan(poId: string): Promise<PODeliverySummary> {
    const { data } = await client.get<PODeliverySummary>(`/purchase-orders/${poId}/delivery-plans`)
    return data
  },
  async login(username: string, password: string): Promise<TokenResponse> {
    const { data } = await client.post<TokenResponse>('/auth/login/json', { username, password })
    return data
  },
  async impersonate(userId: string) {
    const { data } = await client.post<{ access_token: string }>(`/auth/impersonate/${userId}`)
    return data
  },
  async stopImpersonation() {
    const { data } = await client.post<{ ok: true }>('/auth/impersonate/stop')
    return data
  },
  async loginOptions(): Promise<LoginOptionsResponse> {
    const { data } = await client.get<LoginOptionsResponse>('/auth/login-options')
    return data
  },
  async refreshSamlMetadata(): Promise<Record<string, string>> {
    const { data } = await client.post<Record<string, string>>('/saml/refresh-metadata')
    return data
  },
  async me(): Promise<User> {
    const { data } = await client.get<User>('/auth/me')
    return data
  },
  async companies(includeDisabled = false): Promise<Company[]> {
    const { data } = await client.get<Company[]>('/companies', { params: includeDisabled ? { include_disabled: true } : {} })
    return data
  },
  async createCompany(body: { code: string; name_zh: string; short_name?: string | null; name_en?: string; default_currency?: string }): Promise<Company> {
    const { data } = await client.post<Company>('/companies', body)
    return data
  },
  async updateCompany(id: string, body: { name_zh?: string; short_name?: string | null; name_en?: string; default_currency?: string; is_enabled?: boolean }): Promise<Company> {
    const { data } = await client.patch<Company>(`/companies/${id}`, body)
    return data
  },
  async deleteCompany(id: string): Promise<void> {
    await client.delete(`/companies/${id}`)
  },
  async listRecycleBin(): Promise<{ entity_type: string; entity_id: string; code: string; label: string; deleted_at: string | null }[]> {
    const { data } = await client.get('/admin/recycle-bin')
    return data
  },
  async restoreFromRecycleBin(entityType: string, entityId: string): Promise<void> {
    await client.post(`/admin/recycle-bin/${entityType}/${entityId}/restore`)
  },
  async departments(): Promise<Department[]> {
    const { data } = await client.get<Department[]>('/departments')
    return data
  },
  async createDepartment(body: {
    company_id: string; code: string; name_zh: string; name_en?: string | null; parent_id?: string | null;
  }): Promise<Department> {
    const { data } = await client.post<Department>('/departments', body)
    return data
  },
  async updateDepartment(id: string, body: Record<string, unknown>): Promise<Department> {
    const { data } = await client.patch<Department>(`/departments/${id}`, body)
    return data
  },
  async deleteDepartment(id: string): Promise<void> {
    await client.delete(`/departments/${id}`)
  },
  async suppliers(): Promise<Supplier[]> {
    const { data } = await client.get<{ items: Supplier[] }>('/suppliers', { params: { page_size: 500 } })
    return data.items
  },
  async suppliersPaginated(params?: {
    search?: string; is_enabled?: boolean; page?: number; page_size?: number;
  }): Promise<{ items: Supplier[]; total: number; page: number; page_size: number }> {
    const { data } = await client.get('/suppliers', { params })
    return data
  },
  async batchUpdateSuppliers(body: { ids: string[]; is_enabled: boolean }): Promise<{ updated: number }> {
    const { data } = await client.patch<{ updated: number }>('/suppliers/batch', body)
    return data
  },
  async createSupplier(body: {
    code: string; name: string; tax_number?: string | null;
    contact_name?: string | null; contact_phone?: string | null;
    contact_email?: string | null;
    payee_name?: string | null; payee_bank?: string | null; payee_bank_account?: string | null;
    notes?: string | null;
  }): Promise<Supplier> {
    const { data } = await client.post<Supplier>('/suppliers', body)
    return data
  },
  async updateSupplier(id: string, body: Record<string, unknown>): Promise<Supplier> {
    const { data } = await client.patch<Supplier>(`/suppliers/${id}`, body)
    return data
  },
  async deleteSupplier(id: string): Promise<void> {
    await client.delete(`/suppliers/${id}`)
  },
  async items(): Promise<Item[]> {
    const { data } = await client.get<{ items: Item[] }>('/items', { params: { page_size: 500 } })
    return data.items
  },
  async getItem(id: string): Promise<Item> {
    const { data } = await client.get<Item>(`/items/${id}`)
    return data
  },
  async itemsPaginated(params?: { category_id?: string; search?: string; page?: number; page_size?: number; include_inactive?: boolean }): Promise<{ items: Item[]; total: number; page: number; page_size: number }> {
    const { data } = await client.get('/items', { params })
    return data
  },
  async createItem(body: {
    code: string; name: string; category?: string; uom?: string;
    specification?: string; requires_serial?: boolean; category_id?: string;
    catalog_visibility?: 'public' | 'internal';
    catalog_guide_price?: number | string | null;
    skip_it_review?: boolean;
    default_expense_type_id?: string | null;
    allow_auto_procurement_pass?: boolean;
  }): Promise<Item> {
    const { data } = await client.post<Item>('/items', body)
    return data
  },
  async updateItem(id: string, body: {
    name?: string; category?: string; uom?: string;
    specification?: string; requires_serial?: boolean; is_enabled?: boolean; category_id?: string;
    catalog_visibility?: 'public' | 'internal';
    catalog_guide_price?: number | string | null;
    skip_it_review?: boolean;
    default_expense_type_id?: string | null;
    allow_auto_procurement_pass?: boolean;
  }): Promise<Item> {
    const { data } = await client.patch<Item>(`/items/${id}`, body)
    return data
  },
  async deleteItem(id: string): Promise<void> {
    await client.delete(`/items/${id}`)
  },
  async listPRs(): Promise<PRListItem[]> {
    const { data } = await client.get<PRListItem[]>('/purchase-requisitions')
    return data
  },
  async getPR(id: string): Promise<PurchaseRequisition> {
    const { data } = await client.get<PurchaseRequisition>(`/purchase-requisitions/${id}`)
    return data
  },
  async getPRDownstream(id: string): Promise<{
    purchase_orders: {
      id: string
      po_number: string
      status: string
      total_amount: string
      currency: string
      supplier_id: string | null
      supplier_name: string | null
      created_at: string | null
    }[]
    contracts: {
      id: string
      contract_number: string
      title: string
      status: string
      total_amount: string
      currency: string
      po_id: string
      supplier_id: string | null
      supplier_name: string | null
    }[]
  }> {
    const { data } = await client.get(`/purchase-requisitions/${id}/downstream`)
    return data as {
      purchase_orders: {
        id: string
        po_number: string
        status: string
        total_amount: string
        currency: string
        supplier_id: string | null
        supplier_name: string | null
        created_at: string | null
      }[]
      contracts: {
        id: string
        contract_number: string
        title: string
        status: string
        total_amount: string
        currency: string
        po_id: string
        supplier_id: string | null
        supplier_name: string | null
      }[]
    }
  },
  async addCollaborator(prId: string, userId: string): Promise<void> {
    await client.post(`/purchase-requisitions/${prId}/collaborators`, { user_id: userId })
  },
  async removeCollaborator(prId: string, userId: string): Promise<void> {
    await client.delete(`/purchase-requisitions/${prId}/collaborators/${userId}`)
  },
  async listCollaborators(prId: string): Promise<{ id: string; display_name: string; email: string }[]> {
    const { data } = await client.get(`/purchase-requisitions/${prId}/collaborators`)
    return data as { id: string; display_name: string; email: string }[]
  },
  async listCollaboratorCandidates(
    prId: string,
  ): Promise<{ id: string; display_name: string; email: string; role: string; department_id: string | null }[]> {
    const { data } = await client.get(`/purchase-requisitions/${prId}/collaborator-candidates`)
    return data as { id: string; display_name: string; email: string; role: string; department_id: string | null }[]
  },
  async createPR(payload: {
    title: string
    business_reason?: string | null
    request_category?: PRRequestCategory
    department_id?: string | null
    company_id?: string | null
    cost_center_id?: string | null
    expense_type_id?: string | null
    procurement_category_id?: string | null
    currency: string
    required_date?: string | null
    delivery_address?: string | null
    delivery_contact_name?: string | null
    delivery_contact_phone?: string | null
    delivery_address_id?: string | null
    expected_delivery_date: string
    requester_id?: string | null
    preferred_first_approver_id?: string | null
    items: PRItem[]
  }): Promise<PurchaseRequisition> {
    const { data } = await client.post<PurchaseRequisition>('/purchase-requisitions', payload)
    return data
  },
  async updatePR(
    id: string,
    payload: {
      title?: string
      business_reason?: string | null
      request_category?: PRRequestCategory
      department_id?: string | null
      company_id?: string | null
      cost_center_id?: string | null
      expense_type_id?: string | null
      procurement_category_id?: string | null
      currency?: string
      required_date?: string | null
      delivery_address?: string | null
      delivery_contact_name?: string | null
      delivery_contact_phone?: string | null
      delivery_address_id?: string | null
      expected_delivery_date?: string
      preferred_first_approver_id?: string | null
      items?: PRItem[]
    },
  ): Promise<PurchaseRequisition> {
    const { data } = await client.patch<PurchaseRequisition>(`/purchase-requisitions/${id}`, payload)
    return data
  },
  async listProxyCandidates(): Promise<ProxyCandidate[]> {
    const { data } = await client.get<ProxyCandidate[]>('/purchase-requisitions/proxy-candidates')
    return data
  },
  async submitPR(id: string): Promise<PurchaseRequisition> {
    const { data } = await client.post<PurchaseRequisition>(`/purchase-requisitions/${id}/submit`)
    return data
  },
  async withdrawPR(id: string): Promise<PurchaseRequisition> {
    const { data } = await client.post<PurchaseRequisition>(
      `/purchase-requisitions/${id}/withdraw`,
    )
    return data
  },
  async getMyITTriageAccess(): Promise<{ can_it_triage: boolean; pending_count: number }> {
    const { data } = await client.get<{ can_it_triage: boolean; pending_count: number }>(
      '/purchase-requisitions/my-it-triage-access',
    )
    return data
  },
  async claimTriagePR(id: string): Promise<PurchaseRequisition> {
    const { data } = await client.post<PurchaseRequisition>(
      `/purchase-requisitions/${id}/triage/claim`,
    )
    return data
  },
  async itReviewPR(id: string, payload: PRITReviewPayload): Promise<PurchaseRequisition> {
    const { data } = await client.post<PurchaseRequisition>(
      `/purchase-requisitions/${id}/triage/it-review`,
      payload,
    )
    return data
  },
  async procurementReviewPR(
    id: string,
    payload: PRProcurementReviewPayload,
  ): Promise<PurchaseRequisition> {
    const { data } = await client.post<PurchaseRequisition>(
      `/purchase-requisitions/${id}/triage/procurement-review`,
      payload,
    )
    return data
  },
  async getPRCodingSuggestions(
    id: string,
  ): Promise<{
    cost_center_id: string | null
    expense_type_id: string | null
    procurement_category_id: string | null
  }> {
    const { data } = await client.get(
      `/purchase-requisitions/${id}/triage/coding-suggestions`,
    )
    return data
  },
  async getPREmployeeFulfillment(id: string): Promise<PREmployeeFulfillment> {
    const { data } = await client.get<PREmployeeFulfillment>(
      `/purchase-requisitions/${id}/employee-fulfillment`,
    )
    return data
  },
  async confirmPRReceipt(
    id: string,
    payload: { lines?: { pr_item_id: string; qty_received: number }[]; notes?: string } = {},
  ): Promise<PREmployeeFulfillment> {
    const { data } = await client.post<PREmployeeFulfillment>(
      `/purchase-requisitions/${id}/confirm-receipt`,
      payload,
    )
    return data
  },
  async deletePR(id: string): Promise<void> {
    await client.delete(`/purchase-requisitions/${id}`)
  },
  async cancelPR(id: string, reason?: string): Promise<PurchaseRequisition> {
    const { data } = await client.post<PurchaseRequisition>(
      `/purchase-requisitions/${id}/cancel`,
      { reason },
    )
    return data
  },
  async listDeliveryAddresses(includeInactive = false): Promise<DeliveryAddress[]> {
    const { data } = await client.get<DeliveryAddress[]>('/delivery-addresses', {
      params: includeInactive ? { include_inactive: true } : undefined,
    })
    return data
  },
  async createDeliveryAddress(payload: DeliveryAddressInput): Promise<DeliveryAddress> {
    const { data } = await client.post<DeliveryAddress>('/delivery-addresses', payload)
    return data
  },
  async updateDeliveryAddress(
    id: string,
    payload: Partial<DeliveryAddressInput> & { is_active?: boolean },
  ): Promise<DeliveryAddress> {
    const { data } = await client.patch<DeliveryAddress>(`/delivery-addresses/${id}`, payload)
    return data
  },
  async deleteDeliveryAddress(id: string): Promise<void> {
    await client.delete(`/delivery-addresses/${id}`)
  },
  async closePO(
    id: string,
    payload: { reason: string; require_reapproval?: boolean },
  ): Promise<PurchaseOrder> {
    const { data } = await client.post<PurchaseOrder>(`/purchase-orders/${id}/close`, payload)
    return data
  },
  async deletePO(id: string): Promise<void> {
    await client.delete(`/purchase-orders/${id}`)
  },
  async decidePR(
    id: string,
    action: 'approve' | 'reject' | 'return',
    comment?: string,
    returnTarget: 'requester' | 'procurement' = 'requester',
  ): Promise<PurchaseRequisition> {
    const { data } = await client.post<PurchaseRequisition>(
      `/purchase-requisitions/${id}/decide`,
      { action, comment, return_target: returnTarget },
    )
    return data
  },
  async updatePRCompany(id: string, companyId: string): Promise<PurchaseRequisition> {
    const { data } = await client.patch<PurchaseRequisition>(
      `/purchase-requisitions/${id}`,
      { company_id: companyId },
    )
    return data
  },
  async convertToPO(id: string, companyId?: string | null): Promise<PurchaseOrder[]> {
    const { data } = await client.post<PurchaseOrder[]>(
      `/purchase-requisitions/${id}/convert-to-po`,
      companyId ? { company_id: companyId } : undefined,
    )
    return data
  },
  async convertToPOPartial(
    id: string,
    prItemIds: string[],
    companyId?: string | null,
  ): Promise<PurchaseOrder[]> {
    const { data } = await client.post<PurchaseOrder[]>(
      `/purchase-requisitions/${id}/convert-to-po/partial`,
      { pr_item_ids: prItemIds, ...(companyId ? { company_id: companyId } : {}) }
    )
    return data
  },
  async convertToPOWithSpecs(
    id: string,
    items: {
      pr_item_id: string
      qty: number | string
      fulfillment_type: FulfillmentType
      deviation_note?: string | null
      unit_price?: number | string | null
      supplier_id?: string | null
      item_id?: string | null
      item_name?: string | null
      specification?: string | null
      uom?: string | null
    }[],
    companyId?: string | null,
  ): Promise<PurchaseOrder[]> {
    const { data } = await client.post<PurchaseOrder[]>(
      `/purchase-requisitions/${id}/convert-to-po/partial`,
      { items, ...(companyId ? { company_id: companyId } : {}) }
    )
    return data
  },
  async createFulfillmentLink(
    poId: string,
    poItemId: string,
    payload: {
      pr_item_id: string
      fulfillment_type: FulfillmentType
      qty_contribution: number | string
      deviation_note?: string | null
    }
  ): Promise<FulfillmentLink> {
    const { data } = await client.post<FulfillmentLink>(
      `/purchase-orders/${poId}/items/${poItemId}/fulfillment-link`,
      payload
    )
    return data
  },
  async updateFulfillmentLink(
    linkId: string,
    payload: {
      fulfillment_type?: FulfillmentType
      qty_contribution?: number | string
      deviation_note?: string | null
    }
  ): Promise<FulfillmentLink> {
    const { data } = await client.patch<FulfillmentLink>(
      `/fulfillment-links/${linkId}`,
      payload
    )
    return data
  },
  async deleteFulfillmentLink(linkId: string): Promise<void> {
    await client.delete(`/fulfillment-links/${linkId}`)
  },
  async addSupplementaryPOItem(
    poId: string,
    payload: {
      item_name: string
      specification?: string | null
      item_id?: string | null
      qty: number | string
      uom?: string
      unit_price: number | string
      supplementary_for_pr_item_id?: string | null
      deviation_note?: string | null
    }
  ): Promise<POItem> {
    const { data } = await client.post<POItem>(
      `/purchase-orders/${poId}/supplementary-items`,
      payload
    )
    return data
  },
  async addSupplementaryForPRItem(
    prItemId: string,
    payload: {
      item_name: string
      specification?: string | null
      item_id?: string | null
      qty: number | string
      uom?: string
      unit_price: number | string
      supplier_id: string
      target_po_id?: string | null
      deviation_note?: string | null
    }
  ): Promise<POItem> {
    const { data } = await client.post<POItem>(
      `/pr-items/${prItemId}/supplementary`,
      payload
    )
    return data
  },
  async updatePOItem(
    poItemId: string,
    payload: {
      qty?: number | string | null
      unit_price?: number | string | null
      item_name?: string | null
      specification?: string | null
    }
  ): Promise<POItem> {
    const { data } = await client.patch<POItem>(`/po-items/${poItemId}`, payload)
    return data
  },
  async deletePOItem(poItemId: string): Promise<void> {
    await client.delete(`/po-items/${poItemId}`)
  },
  async previewPRConversion(id: string): Promise<PRConversionPreviewGroup[]> {
    const { data } = await client.get<PRConversionPreviewGroup[]>(
      `/purchase-requisitions/${id}/conversion-preview`
    )
    return data
  },
  async listPRQuoteCandidates(id: string): Promise<PRQuoteCandidate[]> {
    const { data } = await client.get<PRQuoteCandidate[]>(
      `/purchase-requisitions/${id}/quote-candidates`
    )
    return data
  },
  async savePRSupplierQuotes(
    id: string,
    body: { line_nos?: number[] | null } = {},
  ): Promise<{ written_count: number; skipped_unchanged_count: number }> {
    const { data } = await client.post<{ written_count: number; skipped_unchanged_count: number }>(
      `/purchase-requisitions/${id}/save-quotes`,
      body,
    )
    return data
  },
  async listPOs(): Promise<PurchaseOrderListItem[]> {
    const { data } = await client.get<PurchaseOrderListItem[]>('/purchase-orders')
    return data
  },
  async getPO(id: string): Promise<PurchaseOrder> {
    const { data } = await client.get<PurchaseOrder>(`/purchase-orders/${id}`)
    return data
  },
  async getPOProgress(id: string): Promise<POProgress> {
    const { data } = await client.get<POProgress>(`/purchase-orders/${id}/progress`)
    return data
  },
  async listContracts(po_id?: string, contract_type?: string): Promise<Contract[]> {
    const params: Record<string, string | undefined> = {}
    if (po_id) params.po_id = po_id
    if (contract_type) params.contract_type = contract_type
    const { data } = await client.get<Contract[]>('/contracts', {
      params: Object.keys(params).length > 0 ? params : undefined,
    })
    return data
  },
  async getContract(contractId: string): Promise<Contract> {
    const { data } = await client.get<Contract>(`/contracts/${contractId}`)
    return data
  },
  async listContractVersions(contractId: string): Promise<ContractVersion[]> {
    const { data } = await client.get<ContractVersion[]>(`/contracts/${contractId}/versions`)
    return data
  },
  async getContractVersion(contractId: string, versionNumber: number): Promise<ContractVersion> {
    const { data } = await client.get<ContractVersion>(
      `/contracts/${contractId}/versions/${versionNumber}`,
    )
    return data
  },
  async createContract(payload: {
    po_id?: string | null
    contract_type?: 'po_linked' | 'recurring_service'
    title: string
    total_amount: number | string
    currency?: string | null
    signed_date?: string | null
    effective_date?: string | null
    expiry_date?: string | null
    notes?: string | null
    contract_number?: string | null
    supplier_id?: string | null
    company_id?: string | null
    service_category?: 'idc' | 'network' | 'cloud' | 'saas' | 'other_service' | null
    billing_mode?: 'fixed' | 'usage_based' | null
    billing_cycle?: 'monthly' | 'bimonthly' | 'quarterly' | 'annual' | null
    billing_day?: number | null
    estimated_period_amount?: number | string | null
    monthly_budget_cap?: number | string | null
    mom_increase_pct_threshold?: number | string | null
    mom_increase_min_abs_cny?: number | string | null
    exception_approval_mode?: 'auto_threshold' | 'always' | 'never'
    auto_confirm_fixed?: boolean
    is_uncapped?: boolean
    cost_center_id?: string | null
    department_id?: string | null
    expense_type_id?: string | null
    procurement_category_id?: string | null
    owner_id?: string | null
    collaborator_ids?: string[] | null
    renewal_reminder_days?: number
    auto_generate_schedules?: boolean
  }): Promise<Contract> {
    const { data } = await client.post<Contract>('/contracts', payload)
    return data
  },
  async generateRecurringBills(
    contractId: string,
    payload?: { start_date?: string | null; end_date?: string | null },
  ): Promise<PaymentScheduleItem[]> {
    const { data } = await client.post<PaymentScheduleItem[]>(
      `/contracts/${contractId}/generate-bills`,
      payload ?? {},
    )
    return data
  },
  async amendRecurringContract(
    contractId: string,
    payload: {
      effective_period: string
      estimated_period_amount?: number | string | null
      monthly_budget_cap?: number | string | null
      total_amount?: number | string | null
      update_unconfirmed_schedules?: boolean
      change_reason: string
    },
  ): Promise<Contract> {
    const { data } = await client.post<Contract>(
      `/contracts/${contractId}/amend-recurring`,
      payload,
    )
    return data
  },
  async renewRecurringContract(
    contractId: string,
    payload: {
      contract_number?: string | null
      title?: string | null
      effective_date?: string | null
      expiry_date?: string | null
      total_amount?: number | string | null
      estimated_period_amount?: number | string | null
      monthly_budget_cap?: number | string | null
      notes?: string | null
      auto_generate_schedules?: boolean
    } = {},
  ): Promise<Contract> {
    const { data } = await client.post<Contract>(`/contracts/${contractId}/renew`, payload)
    return data
  },
  async getMyRecurringAccess(): Promise<{
    has_recurring_access: boolean
    pending_count: number
  }> {
    const { data } = await client.get<{
      has_recurring_access: boolean
      pending_count: number
    }>('/recurring-bills/my-access')
    return data
  },
  async listRecurringBills(params?: {
    billing_period?: string
    contract_id?: string
  }): Promise<MonthlyBill[]> {
    const { data } = await client.get<MonthlyBill[]>('/recurring-bills', { params })
    return data
  },
  async confirmServiceBill(
    scheduleId: string,
    payload: {
      confirmed_amount?: number | string | null
      billing_period?: string | null
      bill_number?: string | null
      bill_document_id?: string | null
      note?: string | null
    } = {},
  ): Promise<PaymentScheduleItem> {
    const { data } = await client.post<PaymentScheduleItem>(
      `/payment-schedules/${scheduleId}/confirm-service`,
      payload,
    )
    return data
  },
  async updateBillBillingPeriod(
    scheduleId: string,
    billingPeriod: string,
  ): Promise<PaymentScheduleItem> {
    const { data } = await client.patch<PaymentScheduleItem>(
      `/payment-schedules/${scheduleId}/billing-period`,
      { billing_period: billingPeriod },
    )
    return data
  },
  async batchUpdateBillingPeriods(payload: {
    schedule_ids: string[]
    month_offset?: number | null
    billing_period?: string | null
  }): Promise<PaymentScheduleItem[]> {
    const { data } = await client.post<PaymentScheduleItem[]>(
      '/recurring-bills/batch-billing-period',
      payload,
    )
    return data
  },
  async unconfirmServiceBill(scheduleId: string): Promise<PaymentScheduleItem> {
    const { data } = await client.post<PaymentScheduleItem>(
      `/payment-schedules/${scheduleId}/unconfirm-service`,
    )
    return data
  },
  async batchConfirmRecurringBills(payload: {
    schedule_ids: string[]
    note?: string | null
  }): Promise<PaymentScheduleItem[]> {
    const { data } = await client.post<PaymentScheduleItem[]>(
      '/recurring-bills/batch-confirm',
      payload,
    )
    return data
  },
  async suggestContractNumber(): Promise<{ suggested_number: string }> {
    const { data } = await client.get<{ suggested_number: string }>(
      '/contracts/suggest-number',
    )
    return data
  },
  async listLinkedPos(contractId: string): Promise<{
    id: string
    po_number: string
    status: string
    total_amount: string
    amount_paid: string
    currency: string
  }[]> {
    const { data } = await client.get(`/contracts/${contractId}/linked-pos`)
    return data as {
      id: string
      po_number: string
      status: string
      total_amount: string
      amount_paid: string
      currency: string
    }[]
  },
  async linkPoContract(poId: string, contractId: string): Promise<void> {
    await client.post(`/purchase-orders/${poId}/contracts/${contractId}`)
  },
  async unlinkPoContract(poId: string, contractId: string): Promise<void> {
    await client.delete(`/purchase-orders/${poId}/contracts/${contractId}`)
  },
  async deleteContractDocument(contractId: string, documentId: string): Promise<void> {
    await client.delete(`/contracts/${contractId}/documents/${documentId}`)
  },
  async updateContract(
    contractId: string,
    payload: {
      title?: string
      total_amount?: number | string
      signed_date?: string | null
      effective_date?: string | null
      expiry_date?: string | null
      notes?: string | null
      change_reason?: string | null
      change_summary?: string | null
    },
  ): Promise<Contract> {
    const { data } = await client.patch<Contract>(`/contracts/${contractId}`, payload)
    return data
  },
  async deleteContract(contractId: string): Promise<void> {
    await client.delete(`/contracts/${contractId}`)
  },
  async updateContractStatus(
    contractId: string,
    status: 'active' | 'superseded' | 'terminated' | 'expired',
    reason?: string | null,
  ): Promise<Contract> {
    const { data } = await client.patch<Contract>(`/contracts/${contractId}/status`, {
      status,
      reason,
    })
    return data
  },
  async listShipments(opts?: { po_id?: string; contract_id?: string }): Promise<Shipment[]> {
    const { data } = await client.get<Shipment[]>('/shipments', { params: opts })
    return data
  },
  async createShipment(payload: {
    po_id: string
    contract_id?: string | null
    items: { po_item_id: string; qty_shipped: number; qty_received?: number }[]
    carrier?: string | null
    tracking_number?: string | null
    expected_date?: string | null
    actual_date?: string | null
    notes?: string | null
  }): Promise<Shipment> {
    const { data } = await client.post<Shipment>('/shipments', payload)
    return data
  },
  async updateShipment(id: string, body: Record<string, unknown>): Promise<Shipment> {
    const { data } = await client.patch<Shipment>(`/shipments/${id}`, body)
    return data
  },
  async deleteShipment(id: string): Promise<void> {
    await client.delete(`/shipments/${id}`)
  },
  async listShipmentAttachments(shipmentId: string): Promise<{ document_id: string; role: string; original_filename: string; content_type: string; file_size: number; created_at: string }[]> {
    const { data } = await client.get(`/shipments/${shipmentId}/attachments`)
    return data as any
  },
  async attachShipmentDocument(shipmentId: string, documentId: string, role = 'attachment'): Promise<void> {
    await client.post(`/shipments/${shipmentId}/attachments`, { document_id: documentId, role })
  },
  async removeShipmentAttachment(shipmentId: string, documentId: string): Promise<void> {
    await client.delete(`/shipments/${shipmentId}/attachments/${documentId}`)
  },
  async listReceipts(poId: string): Promise<Receipt[]> {
    const { data } = await client.get<Receipt[]>(`/purchase-orders/${poId}/receipts`)
    return data
  },
  async createReceipts(
    poId: string,
    payload: {
      items: { po_item_id: string; qty: number | string; shipment_id?: string | null }[]
      received_at?: string | null
      notes?: string | null
    }
  ): Promise<Receipt[]> {
    const { data } = await client.post<Receipt[]>(`/purchase-orders/${poId}/receipts`, payload)
    return data
  },
  async attachPaymentInvoice(paymentId: string, invoiceId: string): Promise<PaymentRecord> {
    const { data } = await client.patch<PaymentRecord>(`/payments/${paymentId}/invoice`, {
      invoice_id: invoiceId,
    })
    return data
  },
  async deleteReceipt(receiptId: string): Promise<void> {
    await client.delete(`/receipts/${receiptId}`)
  },
  async attachPODocument(poId: string, documentId: string, role: string = 'attachment'): Promise<{ po_id: string; document_id: string; role: string }> {
    const { data } = await client.post(`/purchase-orders/${poId}/attachments`, { document_id: documentId, role })
    return data
  },
  async listPODocuments(poId: string): Promise<{ document_id: string; role: string; original_filename: string; content_type: string; file_size: number; created_at: string }[]> {
    const { data } = await client.get(`/purchase-orders/${poId}/attachments`)
    return data as any
  },
  async deletePODocument(poId: string, documentId: string): Promise<void> {
    await client.delete(`/purchase-orders/${poId}/attachments/${documentId}`)
  },
  async extractRfqQuote(documentId: string): Promise<RfqQuoteExtract> {
    const { data } = await client.post<RfqQuoteExtract>(
      `/ai/rfq-quote-extract?document_id=${documentId}`,
    )
    return data
  },
  async listPendingCollection(): Promise<PendingCollectionItem[]> {
    const { data } = await client.get<PendingCollectionItem[]>('/rfqs/pending-collection')
    return data
  },
  async listPayments(po_id?: string, contract_id?: string): Promise<PaymentRecord[]> {
    const params: Record<string, string> = {}
    if (po_id) params.po_id = po_id
    if (contract_id) params.contract_id = contract_id
    const { data } = await client.get<PaymentRecord[]>('/payments', {
      params: Object.keys(params).length > 0 ? params : undefined,
    })
    return data
  },
  async createPayment(payload: {
    po_id: string
    contract_id: string
    schedule_item_id?: string | null
    amount: number | string
    due_date?: string | null
    payment_date?: string | null
    payment_method?: string
    transaction_ref?: string | null
    notes?: string | null
  }): Promise<PaymentRecord> {
    const { data } = await client.post<PaymentRecord>('/payments', payload)
    return data
  },
  async updatePayment(
    id: string,
    payload: {
      amount?: number | string
      due_date?: string | null
      payment_date?: string | null
      payment_method?: string
      transaction_ref?: string | null
      notes?: string | null
    },
  ): Promise<PaymentRecord> {
    const { data } = await client.patch<PaymentRecord>(`/payments/${id}`, payload)
    return data
  },
  async deletePayment(id: string): Promise<void> {
    await client.delete(`/payments/${id}`)
  },
  async confirmPayment(id: string, payload: { payment_date?: string | null; transaction_ref?: string | null }): Promise<PaymentRecord> {
    const { data } = await client.post<PaymentRecord>(`/payments/${id}/confirm`, payload)
    return data
  },
  async listInvoices(po_id?: string, contract_id?: string): Promise<InvoiceListRow[]> {
    const params: Record<string, string> = {}
    if (po_id) params.po_id = po_id
    if (contract_id) params.contract_id = contract_id
    const { data } = await client.get<InvoiceListRow[]>('/invoices', {
      params: Object.keys(params).length > 0 ? params : undefined,
    })
    return data
  },
  async updateInvoice(
    id: string,
    body: {
      invoice_date?: string
      invoice_number?: string
      tax_number?: string | null
      due_date?: string | null
      notes?: string | null
    },
  ) {
    const r = await client.patch(`/invoices/${id}`, body)
    return r.data as { id: string; invoice_date: string }
  },

  async getInvoice(id: string): Promise<Invoice> {
    const { data } = await client.get<Invoice>(`/invoices/${id}`)
    return data
  },
  async createInvoice(payload: {
    supplier_id: string
    contract_id?: string | null
    currency?: string | null
    invoice_number: string
    invoice_date: string
    tax_number?: string | null
    due_date?: string | null
    notes?: string | null
    attachment_document_ids: string[]
    lines: {
      po_item_id?: string | null
      line_type?: 'product' | 'service' | 'freight' | 'adjustment' | 'tax_surcharge' | 'note'
      item_name: string
      // Decimal strings keep amounts exact; see utils/money.
      qty: number | string
      unit_price: number | string
      tax_amount?: number | string
    }[]
  }): Promise<InvoiceCreateResponse> {
    const { data } = await client.post<InvoiceCreateResponse>('/invoices', payload)
    return data
  },
  async deleteInvoice(invoiceId: string): Promise<void> {
    await client.delete(`/invoices/${invoiceId}`)
  },
  async addInvoiceAttachment(
    invoiceId: string,
    documentId: string,
    role = 'invoice'
  ): Promise<{ invoice_id: string; document_id: string; role: string; display_order: number }> {
    const { data } = await client.post(`/invoices/${invoiceId}/attachments`, {
      document_id: documentId,
      role,
    })
    return data
  },
  async replaceInvoiceAttachment(
    invoiceId: string,
    oldDocumentId: string,
    newDocumentId: string
  ): Promise<{ invoice_id: string; document_id: string; role: string; display_order: number }> {
    const { data } = await client.put(`/invoices/${invoiceId}/attachments/${oldDocumentId}`, {
      document_id: newDocumentId,
    })
    return data
  },
  async deleteInvoiceAttachment(invoiceId: string, documentId: string): Promise<void> {
    await client.delete(`/invoices/${invoiceId}/attachments/${documentId}`)
  },
  async matchInvoiceLine(invoiceId: string, lineId: string, poItemId: string | null): Promise<{ line_id: string; po_item_id: string | null }> {
    const { data } = await client.patch(`/invoices/${invoiceId}/lines/${lineId}/match`, { po_item_id: poItemId })
    return data as { line_id: string; po_item_id: string | null }
  },
  async getInvoiceAvailablePoItems(invoiceId: string): Promise<{ id: string; po_id?: string; po_number: string; item_name: string; qty: string; unit_price: string }[]> {
    const { data } = await client.get(`/invoices/${invoiceId}/available-po-items`)
    return data as { id: string; po_id?: string; po_number: string; item_name: string; qty: string; unit_price: string }[]
  },
  async myPendingApprovals(): Promise<ApprovalTask[]> {
    const { data } = await client.get<ApprovalTask[]>('/approval/pending')
    return data
  },
  async myApprovalHistory(limit = 50): Promise<ApprovalTask[]> {
    const { data } = await client.get<ApprovalTask[]>('/approval/history', { params: { limit } })
    return data
  },
  async actOnApprovalTask(
    taskId: string,
    payload: {
      action: 'approve' | 'reject' | 'return'
      comment?: string | null
      return_target?: 'requester' | 'procurement'
    },
  ): Promise<void> {
    await client.post(`/approval/tasks/${taskId}/action`, {
      action: payload.action,
      comment: payload.comment ?? null,
      return_target: payload.return_target ?? 'requester',
    })
  },
  async previewApproval(payload: {
    biz_type?: string
    amount: number | string
    requester_id?: string | null
    department_id?: string | null
    cost_center_id?: string | null
  }): Promise<ApprovalPreview> {
    const body = {
      biz_type: payload.biz_type ?? 'purchase_requisition',
      amount: payload.amount,
      requester_id: payload.requester_id ?? null,
      department_id: payload.department_id ?? null,
      cost_center_id: payload.cost_center_id ?? null,
    }
    const { data } = await client.post<ApprovalPreview>('/approval/preview', body)
    return data
  },
  async fieldManifest(resource: string): Promise<FieldManifest> {
    const { data } = await client.get<FieldManifest>(`/authz/field-manifest/${resource}`)
    return data
  },
  async uploadDocument(file: File, category = 'invoice'): Promise<DocumentOut> {
    const fd = new FormData()
    fd.append('file', file)
    fd.append('category', category)
    const { data } = await client.post<DocumentOut>('/documents/upload', fd, {
      headers: { 'Content-Type': 'multipart/form-data' },
    })
    return data
  },
  async extractContract(documentId: string): Promise<ContractExtractResult> {
    const { data } = await client.post<ContractExtractResult>(`/ai/contract-extract?document_id=${documentId}`, null, { timeout: 180000 })
    return data
  },
  async getDocumentDownloadUrl(document_id: string): Promise<{ download_url: string; expires_in: number }> {
    const { data } = await client.get<{ download_url: string; expires_in: number }>(
      `/documents/${document_id}/token`
    )
    return data
  },
  async extractInvoice(document_id: string): Promise<InvoiceExtractResult> {
    const { data } = await client.post<InvoiceExtractResult>(
      `/ai/invoice-extract?document_id=${document_id}`
    )
    return data
  },
  async adminSystemInfo(): Promise<Record<string, unknown>> {
    const { data } = await client.get('/admin/system')
    return data as Record<string, unknown>
  },
  async adminListAIModels(): Promise<Record<string, unknown>[]> {
    const { data } = await client.get('/admin/ai-models')
    return data as Record<string, unknown>[]
  },
  async adminCreateAIModel(body: Record<string, unknown>): Promise<Record<string, unknown>> {
    const { data } = await client.post('/admin/ai-models', body)
    return data as Record<string, unknown>
  },
  async adminUpdateAIModel(id: string, body: Record<string, unknown>): Promise<Record<string, unknown>> {
    const { data } = await client.patch(`/admin/ai-models/${id}`, body)
    return data as Record<string, unknown>
  },
  async adminDeleteAIModel(id: string): Promise<void> {
    await client.delete(`/admin/ai-models/${id}`)
  },
  async adminTestAIModel(id: string): Promise<{ success: boolean; model_response?: string; latency_ms: number; error?: string }> {
    const { data } = await client.post(`/admin/ai-models/${id}/test-connection`)
    return data as { success: boolean; model_response?: string; latency_ms: number; error?: string }
  },
  async adminListRoutings(): Promise<Record<string, unknown>[]> {
    const { data } = await client.get('/admin/ai-routings')
    return data as Record<string, unknown>[]
  },
  async adminUpsertRouting(feature_code: string, body: Record<string, unknown>): Promise<Record<string, unknown>> {
    const { data } = await client.put(`/admin/ai-routings/${feature_code}`, body)
    return data as Record<string, unknown>
  },
  async adminListUsers(): Promise<Record<string, unknown>[]> {
    const { data } = await client.get('/admin/users')
    return data as Record<string, unknown>[]
  },
  async adminCreateUser(body: {
    username: string
    email: string
    display_name: string
    password: string
    role: string
    company_id: string
    department_id?: string | null
    cost_center_ids?: string[]
    department_ids?: string[]
    preferred_locale?: string
  }): Promise<Record<string, unknown>> {
    const { data } = await client.post('/admin/users', body)
    return data as Record<string, unknown>
  },
  async adminUpdateUser(userId: string, body: Record<string, unknown>): Promise<Record<string, unknown>> {
    const { data } = await client.patch(`/admin/users/${userId}`, body)
    return data as Record<string, unknown>
  },
  async adminResetPassword(userId: string, newPassword: string): Promise<void> {
    await client.post(`/admin/users/${userId}/reset-password`, { new_password: newPassword })
  },
  async adminDeleteUser(userId: string): Promise<void> {
    await client.delete(`/admin/users/${userId}`)
  },
  async adminListDocumentTemplates(): Promise<DocumentTemplate[]> {
    const { data } = await client.get<DocumentTemplate[]>('/admin/document-templates')
    return data
  },
  async adminUpdateDocumentTemplate(
    id: string,
    body: {
      name?: string
      description?: string | null
      filename_template?: string
      is_enabled?: boolean
    },
  ): Promise<DocumentTemplate> {
    const { data } = await client.patch<DocumentTemplate>(
      `/admin/document-templates/${id}`,
      body,
    )
    return data
  },
  async adminUploadDocumentTemplate(id: string, file: File): Promise<DocumentTemplate> {
    const formData = new FormData()
    formData.append('file', file)
    const { data } = await client.post<DocumentTemplate>(
      `/admin/document-templates/${id}/upload`,
      formData,
      { headers: { 'Content-Type': 'multipart/form-data' } },
    )
    return data
  },
  async previewTemplatePlaceholders(
    id: string,
  ): Promise<{ placeholders: string[] }> {
    const { data } = await client.get<{ placeholders: string[] }>(
      `/document-templates/${id}/placeholders`,
    )
    return data
  },
  async generateScheduleDocument(
    scheduleItemId: string,
    templateCode: string,
  ): Promise<{ blob: Blob; filename: string }> {
    const formData = new FormData()
    formData.append('template_code', templateCode)
    const response = await client.post(
      `/payment-schedule-items/${scheduleItemId}/generate-document`,
      formData,
      { responseType: 'blob' },
    )
    const disposition = response.headers['content-disposition'] as string | undefined
    let filename = 'generated.docx'
    if (disposition) {
      const utf8Match = disposition.match(/filename\*=UTF-8''([^;]+)/i)
      if (utf8Match) {
        try {
          filename = decodeURIComponent(utf8Match[1])
        } catch {
          filename = utf8Match[1]
        }
      } else {
        const match = disposition.match(/filename="?([^";]+)"?/i)
        if (match) filename = decodeURIComponent(match[1])
      }
    }
    return { blob: response.data as Blob, filename }
  },
  async adminAuditLogs(params: {
    page?: number
    page_size?: number
    event_type?: string
    actor_id?: string
    resource_type?: string
    resource_id?: string
    date_from?: string
    date_to?: string
    include_notifications?: boolean
  } = {}): Promise<{ items: Record<string, unknown>[]; total: number; page: number; page_size: number }> {
    const { data } = await client.get('/admin/audit-logs', { params })
    return data as { items: Record<string, unknown>[]; total: number; page: number; page_size: number }
  },
  async resourceActivityLogs(params: {
    resource_type: string
    resource_id: string
    page_size?: number
  }): Promise<Record<string, unknown>[]> {
    const { data } = await client.get('/resource-activity-logs', { params })
    return data as Record<string, unknown>[]
  },
  async adminAICallLogs(params: { since_days?: number; feature_code?: string } = {}): Promise<Record<string, unknown>[]> {
    const { data } = await client.get('/admin/ai-call-logs', { params })
    return data as Record<string, unknown>[]
  },
  async adminAICallStats(since_days = 7): Promise<Record<string, unknown>[]> {
    const { data } = await client.get('/admin/ai-call-stats', { params: { since_days } })
    return data as Record<string, unknown>[]
  },
  async adminSchedulerStatus(): Promise<SchedulerJob[]> {
    const { data } = await client.get('/admin/scheduler-status')
    return data as SchedulerJob[]
  },
  async adminNotificationDeliveries(params: {
    status?: string
    channel?: string
    q?: string
    limit?: number
    offset?: number
  } = {}): Promise<NotificationDeliveryListResponse> {
    const { data } = await client.get<NotificationDeliveryListResponse>(
      '/admin/notification-deliveries',
      { params },
    )
    return data
  },
  async adminRetryNotificationDelivery(id: string): Promise<NotificationDeliveryItem> {
    const { data } = await client.post<NotificationDeliveryItem>(
      `/admin/notification-deliveries/${id}/retry`,
    )
    return data
  },
  async adminGetITTriageConfig(): Promise<{
    l1_user_ids: string[]
    l2_user_ids: string[]
    l1_remind_hours: number
    sla_hours: number
  }> {
    const { data } = await client.get('/admin/it-triage-config')
    return data as {
      l1_user_ids: string[]
      l2_user_ids: string[]
      l1_remind_hours: number
      sla_hours: number
    }
  },
  async adminUpdateITTriageConfig(body: {
    l1_user_ids: string[]
    l2_user_ids: string[]
    l1_remind_hours: number
    sla_hours: number
  }): Promise<{
    l1_user_ids: string[]
    l2_user_ids: string[]
    l1_remind_hours: number
    sla_hours: number
  }> {
    const { data } = await client.put('/admin/it-triage-config', body)
    return data as {
      l1_user_ids: string[]
      l2_user_ids: string[]
      l1_remind_hours: number
      sla_hours: number
    }
  },
  async recordSKUPrice(body: {
    item_id: string
    price: number
    quotation_date: string
    supplier_id?: string | null
    source_type?: string
    source_ref?: string | null
    notes?: string | null
  }): Promise<{ record: SKUPriceRecord; anomaly: SKUAnomaly | null }> {
    const { data } = await client.post('/sku/prices', body)
    return data as { record: SKUPriceRecord; anomaly: SKUAnomaly | null }
  },
  async listSKUPrices(item_id?: string): Promise<SKUPriceRecord[]> {
    const { data } = await client.get<SKUPriceRecord[]>('/sku/prices', { params: { item_id } })
    return data
  },
  async getLatestPrice(item_id: string): Promise<{ price: number | null }> {
    const { data } = await client.get<{ price: number | null }>(`/sku/reference-price/${item_id}`)
    return data as { price: number | null }
  },
  async getSKUBenchmark(item_id: string, window_days = 90): Promise<SKUBenchmark | null> {
    const { data } = await client.get<SKUBenchmark | null>(`/sku/benchmarks/${item_id}`, {
      params: { window_days },
    })
    return data
  },
  async getSKUTrend(item_id: string, days = 180): Promise<SKUTrendPoint[]> {
    const { data } = await client.get<SKUTrendPoint[]>(`/sku/trend/${item_id}`, { params: { days } })
    return data
  },
  async listSKUAnomalies(status?: string): Promise<SKUAnomaly[]> {
    const { data } = await client.get<SKUAnomaly[]>('/sku/anomalies', { params: { status } })
    return data
  },
  async getSKUInsights(itemId: string, windowDays = 365): Promise<SKUInsights> {
    const { data } = await client.get<SKUInsights>(`/sku/insights/${itemId}`, {
      params: { window_days: windowDays },
    })
    return data
  },
  async getSKUForecast(itemId: string): Promise<SKUForecast> {
    const { data } = await client.get<SKUForecast>(`/sku/${itemId}/forecast`)
    return data
  },
  async acknowledgeAnomaly(id: string, notes?: string): Promise<SKUAnomaly> {
    const { data } = await client.post<SKUAnomaly>(`/sku/anomalies/${id}/acknowledge`, { notes })
    return data
  },
  async attachContractDocument(contract_id: string, document_id: string, run_ocr = true) {
    const { data } = await client.post(`/contracts/${contract_id}/attachments`, {
      document_id,
      role: 'scan',
      run_ocr,
    })
    return data
  },
  async listContractAttachments(contract_id: string): Promise<ContractAttachment[]> {
    const { data } = await client.get<ContractAttachment[]>(`/contracts/${contract_id}/attachments`)
    return data
  },
  async getContractAttachmentOcr(
    contract_id: string,
    document_id: string,
  ): Promise<{ contract_id: string; document_id: string; has_ocr: boolean; ocr_chars: number; ocr_text: string }> {
    const { data } = await client.get<{
      contract_id: string
      document_id: string
      has_ocr: boolean
      ocr_chars: number
      ocr_text: string
    }>(`/contracts/${contract_id}/attachments/${document_id}/ocr`)
    return data
  },
  async searchContracts(q: string): Promise<ContractSearchHit[]> {
    const { data } = await client.get<ContractSearchHit[]>('/contracts-search', { params: { q } })
    return data
  },
  async listExpiringContracts(within_days = 30): Promise<ContractExpiring[]> {
    const { data } = await client.get<ContractExpiring[]>('/contracts-expiring', {
      params: { within_days },
    })
    return data
  },
  async getDashboardMetrics(
    compare_to: 'last_month' | 'last_week' = 'last_month',
  ): Promise<DashboardMetrics> {
    const { data } = await client.get<DashboardMetrics>('/dashboard/metrics', {
      params: { compare_to },
    })
    return data
  },
  async getDeviationRate(window_days = 30): Promise<DeviationRate> {
    const { data } = await client.get<DeviationRate>('/dashboard/deviation-rate', {
      params: { window_days },
    })
    return data
  },
  async getBudgetSummary(): Promise<BudgetSummary> {
    const { data } = await client.get<BudgetSummary>('/dashboard/budget-summary')
    return data
  },
  async getAgingApprovals(): Promise<AgingApproval[]> {
    const { data } = await client.get<AgingApproval[]>('/dashboard/aging-approvals')
    return data
  },
  async getAnalytics(): Promise<AnalyticsData> {
    const { data } = await client.get<AnalyticsData>('/dashboard/analytics')
    return data
  },
  async getInvoiceMatchSummary(): Promise<InvoiceMatchSummary[]> {
    const { data } = await client.get<InvoiceMatchSummary[]>('/dashboard/invoice-match')
    return data
  },
  async getPaymentCalendar(months = 1): Promise<PaymentCalendarItem[]> {
    const { data } = await client.get<PaymentCalendarItem[]>('/dashboard/payment-calendar', {
      params: { months },
    })
    return data
  },
  async getPaymentSchedule(contractId: string): Promise<PaymentScheduleSummary> {
    const { data } = await client.get<PaymentScheduleSummary>(
      `/contracts/${contractId}/payment-schedule`,
    )
    return data
  },
  async createPaymentSchedule(
    contractId: string,
    items: PaymentScheduleItemInput[],
  ): Promise<PaymentScheduleItem[]> {
    const { data } = await client.post<PaymentScheduleItem[]>(
      `/contracts/${contractId}/payment-schedule`,
      { items },
    )
    return data
  },
  async executeScheduleItem(
    contractId: string,
    installmentNo: number,
    body: {
      payment_method: string
      transaction_ref?: string
      invoice_id?: string
      amount?: number
      invoice_timing?: 'prepaid' | 'postpaid'
    },
  ): Promise<PaymentScheduleItem> {
    const { data } = await client.post<PaymentScheduleItem>(
      `/contracts/${contractId}/payment-schedule/${installmentNo}/execute`,
      body,
    )
    return data
  },
  async deleteScheduleItem(contractId: string, installmentNo: number): Promise<void> {
    await client.delete(`/contracts/${contractId}/payment-schedule/${installmentNo}`)
  },
  async updateScheduleItem(
    contractId: string,
    installmentNo: number,
    body: {
      label?: string
      planned_amount?: number | string
      planned_date?: string | null
      trigger_type?: string
      trigger_description?: string | null
    },
  ): Promise<PaymentScheduleItem> {
    const { data } = await client.put<PaymentScheduleItem>(
      `/contracts/${contractId}/payment-schedule/${installmentNo}`,
      body,
    )
    return data
  },
  async getPOPaymentSchedule(poId: string): Promise<PaymentScheduleSummary> {
    const { data } = await client.get<PaymentScheduleSummary>(
      `/purchase-orders/${poId}/payment-schedule`,
    )
    return data
  },
  async createPOPaymentSchedule(
    poId: string,
    items: PaymentScheduleItemInput[],
  ): Promise<PaymentScheduleItem[]> {
    const { data } = await client.post<PaymentScheduleItem[]>(
      `/purchase-orders/${poId}/payment-schedule`,
      { items },
    )
    return data
  },
  async executePOScheduleItem(
    poId: string,
    installmentNo: number,
    body: {
      payment_method: string
      transaction_ref?: string
      invoice_id?: string
      amount?: number
      invoice_timing?: 'prepaid' | 'postpaid'
    },
  ): Promise<PaymentScheduleItem> {
    const { data } = await client.post<PaymentScheduleItem>(
      `/purchase-orders/${poId}/payment-schedule/${installmentNo}/execute`,
      body,
    )
    return data
  },
  async deletePOScheduleItem(poId: string, installmentNo: number): Promise<void> {
    await client.delete(`/purchase-orders/${poId}/payment-schedule/${installmentNo}`)
  },
  async updatePOScheduleItem(
    poId: string,
    installmentNo: number,
    body: {
      label?: string
      planned_amount?: number | string
      planned_date?: string | null
      trigger_type?: string
      trigger_description?: string | null
    },
  ): Promise<PaymentScheduleItem> {
    const { data } = await client.put<PaymentScheduleItem>(
      `/purchase-orders/${poId}/payment-schedule/${installmentNo}`,
      body,
    )
    return data
  },
  async getPaymentForecast(
    opts: { months?: number; past_months?: number; anchor?: string; currency?: string } = {},
  ): Promise<PaymentForecast> {
    const { months = 6, past_months, anchor, currency = 'CNY' } = opts
    const { data } = await client.get<PaymentForecast>('/dashboard/payment-forecast', {
      params: {
        months,
        currency,
        ...(past_months !== undefined ? { past_months } : {}),
        ...(anchor ? { anchor } : {}),
      },
    })
    return data
  },
  async getInvoiceForecast(
    opts: { months?: number; past_months?: number; anchor?: string } = {},
  ): Promise<InvoiceForecast> {
    const { months = 6, past_months, anchor } = opts
    const { data } = await client.get<InvoiceForecast>('/dashboard/invoice-forecast', {
      params: {
        months,
        ...(past_months !== undefined ? { past_months } : {}),
        ...(anchor ? { anchor } : {}),
      },
    })
    return data
  },
  async listCostCenters(includeDisabled = false): Promise<ClassificationItem[]> {
    const { data } = await client.get<ClassificationItem[]>('/cost-centers', { params: includeDisabled ? { enabled_only: false } : {} })
    return data
  },
  async listProcurementCategories(): Promise<ClassificationItem[]> {
    const { data } = await client.get<ClassificationItem[]>('/procurement-categories')
    return data
  },
  async getCategoryTree(): Promise<ClassificationTreeItem[]> {
    const { data } = await client.get<ClassificationTreeItem[]>('/procurement-categories/tree')
    return data
  },
  async listLookupValues(type: string): Promise<ClassificationItem[]> {
    const { data } = await client.get<ClassificationItem[]>('/lookup-values', { params: { type } })
    return data
  },
  async createCostCenter(body: ClassificationInput): Promise<ClassificationItem> {
    const { data } = await client.post<ClassificationItem>('/admin/cost-centers', body)
    return data
  },
  async updateCostCenter(id: string, body: Record<string, unknown>): Promise<ClassificationItem> {
    const { data } = await client.put<ClassificationItem>(`/admin/cost-centers/${id}`, body)
    return data
  },
  async deleteCostCenter(id: string): Promise<void> {
    await client.delete(`/admin/cost-centers/${id}`)
  },
  async createProcurementCategory(body: ClassificationInput & { parent_id?: string }): Promise<ClassificationItem> {
    const { data } = await client.post<ClassificationItem>('/admin/procurement-categories', body)
    return data
  },
  async deleteProcurementCategory(id: string): Promise<void> {
    await client.delete(`/admin/procurement-categories/${id}`)
  },
  async updateProcurementCategory(id: string, body: Record<string, unknown>): Promise<ClassificationItem> {
    const { data } = await client.put<ClassificationItem>(`/admin/procurement-categories/${id}`, body)
    return data
  },
  async createLookupValue(body: ClassificationInput & { type: string }): Promise<ClassificationItem> {
    const { data } = await client.post<ClassificationItem>('/admin/lookup-values', body)
    return data
  },
  async updateLookupValue(id: string, body: Record<string, unknown>): Promise<ClassificationItem> {
    const { data } = await client.put<ClassificationItem>(`/admin/lookup-values/${id}`, body)
    return data
  },
  async deleteLookupValue(id: string): Promise<void> {
    await client.delete(`/admin/lookup-values/${id}`)
  },
  async adminUploadFile(endpoint: string, formData: FormData): Promise<{ data: any }> {
    return client.post(endpoint, formData, { headers: { 'Content-Type': 'multipart/form-data' } })
  },
  async downloadTemplate(kind: 'suppliers' | 'items' | 'prices'): Promise<Blob> {
    const response = await client.get(`/admin/import/template/${kind}`, { responseType: 'blob' })
    return response.data as Blob
  },
  async importSuppliers(file: File): Promise<{ created: number; skipped: number; errors: string[] }> {
    const formData = new FormData()
    formData.append('file', file)
    const { data } = await client.post<{ created: number; skipped: number; errors: string[] }>('/admin/import/suppliers', formData, { headers: { 'Content-Type': 'multipart/form-data' } })
    return data
  },
  async importItems(file: File): Promise<{ created: number; skipped: number; errors: string[] }> {
    const formData = new FormData()
    formData.append('file', file)
    const { data } = await client.post<{ created: number; skipped: number; errors: string[] }>('/admin/import/items', formData, { headers: { 'Content-Type': 'multipart/form-data' } })
    return data
  },
  async importPrices(file: File): Promise<{ created: number; errors: string[] }> {
    const formData = new FormData()
    formData.append('file', file)
    const { data } = await client.post<{ created: number; errors: string[] }>('/admin/import/prices', formData, { headers: { 'Content-Type': 'multipart/form-data' } })
    return data
  },
  async adminListApprovalRules(): Promise<any[]> {
    const { data } = await client.get('/approval-rules')
    return data
  },
  async adminCreateApprovalRule(body: any): Promise<any> {
    const { data } = await client.post('/approval-rules', body)
    return data
  },
  async adminUpdateApprovalRule(id: string, body: any): Promise<any> {
    const { data } = await client.put(`/approval-rules/${id}`, body)
    return data
  },
  async adminDeleteApprovalRule(id: string): Promise<void> {
    await client.delete(`/approval-rules/${id}`)
  },
  async aiStream(
    feature_code: 'pr_description_polish' | 'sku_suggest',
    body: { draft?: string; query?: string },
    onChunk: (chunk: string) => void,
    onDone?: () => void,
    signal?: AbortSignal
  ): Promise<void> {
    const token = getToken()
    const res = await fetch('/api/v1/ai/stream', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'text/event-stream',
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
      },
      body: JSON.stringify({ feature_code, ...body }),
      signal,
    })
    if (!res.body) {
      onDone?.()
      return
    }
    const reader = res.body.getReader()
    const decoder = new TextDecoder()
    let buffer = ''
    while (true) {
      const { done, value } = await reader.read()
      if (done) break
      buffer += decoder.decode(value, { stream: true })
      const parts = buffer.split('\n\n')
      buffer = parts.pop() || ''
      for (const part of parts) {
        const lines = part.split('\n')
        for (const line of lines) {
          if (line.startsWith('data: ')) {
            const payload = line.slice(6)
            if (payload === '[DONE]') {
              onDone?.()
              return
            }
            onChunk(payload)
          }
        }
      }
    }
    onDone?.()
  },
  async getInsightsBudgetExecution(): Promise<BudgetExecutionItem[]> {
    const { data } = await client.get<BudgetExecutionItem[]>('/insights/budgets/execution')
    return data
  },
  async getInsightsSupplierScorecard(): Promise<SupplierScorecardItem[]> {
    const { data } = await client.get<SupplierScorecardItem[]>('/insights/supplier-scorecard')
    return data
  },
  async getInsightsCategoryTrends(): Promise<CategoryTrendItem[]> {
    const { data } = await client.get<CategoryTrendItem[]>('/insights/category-trends')
    return data
  },
  async getInsightsApprovalBottleneck(): Promise<ApprovalBottleneckData> {
    const { data } = await client.get<ApprovalBottleneckData>('/insights/approval-bottleneck')
    return data
  },

  async getInsightsQuarterlySummary(quarter?: string): Promise<{ quarter: string; summary_text: string; generated_at: string; data_snapshot: Record<string, unknown> }> {
    const { data } = await client.get('/insights/quarterly-summary', { params: quarter ? { quarter } : {} })
    return data
  },
  async getInsightsAnomalyWall(): Promise<{ anomalies: AnomalyItem[] }> {
    const { data } = await client.get('/insights/anomaly-wall')
    return data
  },
  async getInsightsCashFlow(months?: number, currency?: string): Promise<CashFlowData> {
    const { data } = await client.get('/insights/cash-flow-forecast', {
      params: { months: months ?? 3, currency: currency ?? 'CNY' },
    })
    return data
  },
  async getInsightsDashboardConfig(): Promise<{ panels: PanelConfig[] }> {
    const { data } = await client.get('/insights/dashboard-config')
    return data
  },
  async saveInsightsDashboardConfig(panels: PanelConfig[]): Promise<void> {
    await client.put('/insights/dashboard-config', { panels })
  },
  async getInsightsRoleDefaults(): Promise<{ panels: PanelConfig[] }> {
    const { data } = await client.get('/insights/role-defaults')
    return data
  },
  async getUiConfig(): Promise<{ default_page_size: number }> {
    const { data } = await client.get<{ default_page_size: number }>('/ui-config')
    return data
  },
  async listExportDatasets(): Promise<ExportDataset[]> {
    const { data } = await client.get<{ datasets: ExportDataset[] }>('/exports')
    return data.datasets
  },
  async listMyApiTokens(): Promise<ApiToken[]> {
    const { data } = await client.get<ApiToken[]>('/me/tokens')
    return data
  },
  async createApiToken(body: ApiTokenCreate): Promise<ApiTokenCreated> {
    const { data } = await client.post<ApiTokenCreated>('/me/tokens', body)
    return data
  },
  async rotateApiToken(id: string): Promise<ApiTokenCreated> {
    const { data } = await client.post<ApiTokenCreated>(`/me/tokens/${id}/rotate`)
    return data
  },
  async revokeApiToken(id: string): Promise<void> {
    await client.delete(`/me/tokens/${id}`)
  },
  async listAdminApiTokens(params: {
    user_id?: string
    include_revoked?: boolean
    limit?: number
    offset?: number
  } = {}): Promise<{ items: AdminApiToken[]; total: number }> {
    const { data } = await client.get<{ items: AdminApiToken[]; total: number }>('/admin/api-tokens', { params })
    return data
  },
  async revokeAdminApiToken(id: string): Promise<void> {
    await client.delete(`/admin/api-tokens/${id}`)
  },
}
