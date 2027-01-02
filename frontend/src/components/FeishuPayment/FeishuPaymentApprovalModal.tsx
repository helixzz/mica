import {
  ExclamationCircleOutlined,
  ExportOutlined,
  EyeOutlined,
  FileExcelOutlined,
  FileTextOutlined,
  PaperClipOutlined,
  UploadOutlined,
} from '@ant-design/icons'
import {
  Alert,
  Button,
  Card,
  Checkbox,
  Col,
  Collapse,
  DatePicker,
  Divider,
  Input,
  InputNumber,
  Modal,
  Radio,
  Row,
  Select,
  Space,
  Spin,
  Switch,
  Tag,
  Typography,
  Upload,
  message,
} from 'antd'
import dayjs from 'dayjs'
import { useEffect, useId, useMemo, useRef, useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'

import { api } from '@/api'
import { extractError } from '@/api/client'
import {
  feishuPaymentApi,
  type FeishuApprovalMetadata,
  type FeishuDocBrief,
  type FeishuDraftItem,
  type FeishuPaymentApproval,
} from '@/api/feishuPayment'
import { DocumentPreview } from '@/components/DocumentPreview'
import { MonoId } from '@/components/ui/Mono'
import { StatusTag } from '@/components/ui/StatusTag'
import { fmtAmountNode } from '@/utils/format'

interface EditableRow extends FeishuDraftItem {
  selected_contract_doc_ids: string[]
  selected_invoice_id?: string | null
  selected_invoice_doc_ids: string[]
  other_docs: FeishuDocBrief[]
  custom_payment_form_doc?: FeishuDocBrief | null
  sync_attachments_to_contract: boolean
}

type UploadKind = 'payment_form' | 'contract' | 'invoice' | 'other'

/** A file that is not attached yet: still uploading, or failed when it has an error. */
interface PendingUpload {
  key: number
  scheduleId: string
  kind: UploadKind
  file: File
  error?: string
}

export interface FeishuPaymentApprovalModalProps {
  open: boolean
  scheduleIds: string[]
  onClose: () => void
  onSubmitted: (approval: FeishuPaymentApproval) => void
}

/** The visible name of a control: `htmlFor` for a single one, `id` for a group to point to. */
function Caption({
  id,
  htmlFor,
  required,
  strong,
  children,
}: {
  id?: string
  htmlFor?: string
  required?: boolean
  strong?: boolean
  children: ReactNode
}) {
  return (
    <Typography.Text
      strong={strong}
      type={strong ? undefined : 'secondary'}
      style={strong ? undefined : { fontSize: 12 }}
    >
      {htmlFor ? <label htmlFor={htmlFor}>{children}</label> : <span id={id}>{children}</span>}
      {required && <span style={{ color: 'var(--color-state-error-500)' }}> *</span>}
    </Typography.Text>
  )
}

function getBlockingWarnings(row: EditableRow, supportedCurrencies: string[]): string[] {
  const blockers: string[] = []
  if (row.active_approval_id || row.warnings.some((w) => w.startsWith('active_approval:'))) {
    blockers.push('active_approval')
  }
  if (row.warnings.includes('already_paid')) {
    blockers.push('already_paid')
  }
  if (!supportedCurrencies.includes(row.currency)) {
    blockers.push('unsupported_currency')
  }
  return blockers
}

export function FeishuPaymentApprovalModal({
  open,
  scheduleIds,
  onClose,
  onSubmitted,
}: FeishuPaymentApprovalModalProps) {
  const { t } = useTranslation()
  const baseId = useId()
  // Several instalments can be open at once, so their controls need ids of their own.
  const fieldId = (row: EditableRow, field: string) => `${baseId}-${row.schedule_id}-${field}`
  const [loading, setLoading] = useState(false)
  const [submitting, setSubmitting] = useState(false)
  const [metadata, setMetadata] = useState<FeishuApprovalMetadata | null>(null)
  const [reason, setReason] = useState('')
  const [deadline, setDeadline] = useState<dayjs.Dayjs>(dayjs())
  const [nodeApprovers, setNodeApprovers] = useState<Record<string, string[]>>({})
  const [rows, setRows] = useState<EditableRow[]>([])
  const [expandedKeys, setExpandedKeys] = useState<string[]>([])
  const [rowErrors, setRowErrors] = useState<Record<string, string>>({})
  const [uploads, setUploads] = useState<PendingUpload[]>([])
  const [previewDoc, setPreviewDoc] = useState<FeishuDocBrief | null>(null)
  const idempotencyKeyRef = useRef<string>('')
  // Tells uploads started before the dialog was closed or reused from current ones.
  const sessionRef = useRef(0)
  const uploadKeyRef = useRef(0)

  useEffect(() => {
    sessionRef.current += 1
    setUploads([])
    if (!open || scheduleIds.length === 0) return
    idempotencyKeyRef.current =
      typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
        ? crypto.randomUUID()
        : `feishu-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`
    let cancelled = false
    setLoading(true)
    setRowErrors({})
    feishuPaymentApi
      .prepareDraft(scheduleIds)
      .then((draft) => {
        if (cancelled) return
        setMetadata(draft.metadata)
        setReason(draft.reason)
        setDeadline(draft.payment_deadline ? dayjs(draft.payment_deadline) : dayjs())
        // Guard against stale cross-app open_ids in defaults: keep only IDs present in candidates.
        const filteredDefaults: Record<string, string[]> = {}
        const rawDefaults = draft.metadata.default_approvers || {}
        for (const node of draft.metadata.selectable_nodes) {
          const validIds = new Set(node.candidates.map((c) => c.open_id))
          const picked = (rawDefaults[node.node_id] || []).filter((id) => validIds.has(id))
          if (picked.length > 0) {
            filteredDefaults[node.node_id] = picked
          }
        }
        setNodeApprovers(filteredDefaults)
        const editableRows: EditableRow[] = draft.items.map((it) => ({
          ...it,
          selected_contract_doc_ids: [...it.default_contract_document_ids],
          selected_invoice_id: it.default_invoice_id || null,
          selected_invoice_doc_ids: [...it.default_invoice_document_ids],
          other_docs: [],
          custom_payment_form_doc: null,
          sync_attachments_to_contract: true,
        }))
        setRows(editableRows)
        // Expand single row, or first row + any row with warnings/missing required fields.
        if (editableRows.length === 1) {
          setExpandedKeys([editableRows[0].schedule_id])
        } else {
          const initialOpen = editableRows
            .filter(
              (r, idx) =>
                idx === 0 ||
                r.warnings.length > 0 ||
                !r.entity_supported ||
                r.selected_contract_doc_ids.length === 0 ||
                !r.payee_bank_account,
            )
            .map((r) => r.schedule_id)
          setExpandedKeys(initialOpen)
        }
      })
      .catch((e) => {
        if (!cancelled) {
          void message.error(extractError(e).detail)
          onClose()
        }
      })
      .finally(() => {
        if (!cancelled) setLoading(false)
      })
    return () => {
      cancelled = true
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, scheduleIds.join(',')])

  const supportedCurrencies = useMemo(
    () => metadata?.currencies || ['CNY', 'USD', 'HKD'],
    [metadata],
  )

  const totalsByCurrency = useMemo(() => {
    const map: Record<string, number> = {}
    for (const r of rows) {
      const cur = r.currency || 'CNY'
      map[cur] = (map[cur] || 0) + (Number(r.amount) || 0)
    }
    return map
  }, [rows])

  const hasAnyBlocker = useMemo(
    () => rows.some((r) => getBlockingWarnings(r, supportedCurrencies).length > 0),
    [rows, supportedCurrencies],
  )

  const clearRowError = (scheduleId: string) => {
    if (!rowErrors[scheduleId]) return
    setRowErrors((prev) => {
      const next = { ...prev }
      delete next[scheduleId]
      return next
    })
  }

  const updateRow = (index: number, patch: Partial<EditableRow>) => {
    setRows((prev) => prev.map((r, i) => (i === index ? { ...r, ...patch } : r)))
    const sid = rows[index]?.schedule_id
    if (sid) clearRowError(sid)
  }

  const handleUpload = async (scheduleId: string, kind: UploadKind, file: File) => {
    const session = sessionRef.current
    const key = ++uploadKeyRef.current
    setUploads((prev) => [...prev, { key, scheduleId, kind, file }])
    try {
      const category = kind === 'contract' ? 'contract' : kind === 'invoice' ? 'invoice' : 'other'
      const uploaded = await api.uploadDocument(file, category)
      // The dialog was closed or opened for other instalments in the meantime.
      if (sessionRef.current !== session) return
      const brief: FeishuDocBrief = {
        document_id: uploaded.id,
        filename: uploaded.original_filename,
        content_type: uploaded.content_type,
        file_size: uploaded.file_size,
      }
      setRows((prev) =>
        prev.map((r) => {
          if (r.schedule_id !== scheduleId) return r
          if (kind === 'payment_form') {
            return { ...r, custom_payment_form_doc: brief }
          }
          if (kind === 'contract') {
            const exists = r.contract_documents.some((d) => d.document_id === brief.document_id)
            return {
              ...r,
              contract_documents: exists ? r.contract_documents : [brief, ...r.contract_documents],
              selected_contract_doc_ids: Array.from(
                new Set([...r.selected_contract_doc_ids, brief.document_id]),
              ),
            }
          }
          if (kind === 'invoice') {
            return {
              ...r,
              selected_invoice_doc_ids: Array.from(
                new Set([...r.selected_invoice_doc_ids, brief.document_id]),
              ),
              invoice_candidates: [
                ...r.invoice_candidates,
                {
                  invoice_id: `uploaded-${brief.document_id}`,
                  invoice_number: brief.filename,
                  internal_number: '',
                  total_amount: r.amount,
                  currency: r.currency,
                  documents: [brief],
                },
              ],
            }
          }
          return { ...r, other_docs: [...r.other_docs, brief] }
        }),
      )
      setUploads((prev) => prev.filter((u) => u.key !== key))
      void message.success(file.name)
    } catch (e) {
      if (sessionRef.current !== session) return
      const error = extractError(e).detail
      setUploads((prev) => prev.map((u) => (u.key === key ? { ...u, error } : u)))
      void message.error(error)
    }
  }

  const giveUpUpload = (upload: PendingUpload) => {
    setUploads((prev) => prev.filter((u) => u.key !== upload.key))
    clearRowError(upload.scheduleId)
  }

  // A file the current choices leave out anyway must not hold up the submission.
  const uploadsOf = (row: EditableRow) =>
    uploads.filter(
      (u) =>
        u.scheduleId === row.schedule_id &&
        (u.kind !== 'invoice' || row.has_invoice) &&
        (u.kind !== 'payment_form' || !row.auto_generate_payment_form),
    )
  const isUploading = rows.some((r) => uploadsOf(r).some((u) => !u.error))
  const isUploadingTo = (row: EditableRow, kind: UploadKind) =>
    uploads.some((u) => u.scheduleId === row.schedule_id && u.kind === kind && !u.error)

  const handleSubmit = async () => {
    if (!metadata || submitting || isUploading) return
    if (!metadata.initiator_bound) {
      void message.error(t('feishu.payment.initiator_not_bound'))
      return
    }
    if (!reason.trim()) {
      void message.warning(t('feishu.payment.reason_placeholder'))
      return
    }
    for (const node of metadata.selectable_nodes) {
      if (!(nodeApprovers[node.node_id] && nodeApprovers[node.node_id].length > 0)) {
        void message.warning(t('feishu.payment.validation_approver_required', { node: node.name }))
        return
      }
    }

    const errors: Record<string, string> = {}
    for (let i = 0; i < rows.length; i++) {
      const r = rows[i]
      const blockers = getBlockingWarnings(r, supportedCurrencies)
      if (blockers.includes('unsupported_currency')) {
        errors[r.schedule_id] = t('feishu.payment.warning_unsupported_currency', {
          currency: r.currency,
        })
      } else if (blockers.includes('active_approval')) {
        errors[r.schedule_id] = t('feishu.payment.warning_active_approval')
      } else if (blockers.includes('already_paid')) {
        errors[r.schedule_id] = t('feishu.payment.warning_already_paid')
      } else if (!r.project_name.trim()) {
        errors[r.schedule_id] = `${t('feishu.payment.project_name')} *`
      } else if (!(Number(r.amount) > 0)) {
        errors[r.schedule_id] = `${t('feishu.payment.amount')} > 0`
      } else if (!r.contract_entity) {
        errors[r.schedule_id] = t('feishu.payment.validation_entity_required', { index: i + 1 })
      } else if (!r.payee_name.trim() || !r.payee_bank.trim() || !r.payee_bank_account.trim()) {
        errors[r.schedule_id] = t('feishu.payment.validation_bank_required', { index: i + 1 })
      } else if (!r.auto_generate_payment_form && !r.custom_payment_form_doc) {
        errors[r.schedule_id] = t('feishu.payment.validation_payment_form_required', {
          index: i + 1,
        })
      } else if (r.selected_contract_doc_ids.length === 0) {
        errors[r.schedule_id] = t('feishu.payment.validation_contract_doc_required', {
          index: i + 1,
        })
      } else if (r.has_invoice && r.selected_invoice_doc_ids.length === 0) {
        errors[r.schedule_id] = t('feishu.payment.validation_invoice_doc_required', {
          index: i + 1,
        })
      } else if (uploadsOf(r).length > 0) {
        errors[r.schedule_id] = t('feishu.payment.validation_upload_failed', { index: i + 1 })
      }
    }

    if (Object.keys(errors).length > 0) {
      setRowErrors(errors)
      setExpandedKeys((prev) => Array.from(new Set([...prev, ...Object.keys(errors)])))
      const firstErr = Object.values(errors)[0]
      void message.warning(firstErr)
      return
    }

    setSubmitting(true)
    try {
      const created = await feishuPaymentApi.submitApproval({
        reason: reason.trim(),
        payment_deadline: deadline.format('YYYY-MM-DD'),
        node_approvers: nodeApprovers,
        idempotency_key: idempotencyKeyRef.current || undefined,
        items: rows.map((r) => ({
          schedule_id: r.schedule_id,
          is_foreign: r.is_foreign,
          project_name: r.project_name.trim(),
          fee_attribution: r.fee_attribution,
          contract_entity: r.contract_entity,
          contract_number: r.contract_number.trim(),
          amount: r.amount,
          currency: r.currency as 'CNY' | 'USD' | 'HKD',
          payee_name: r.payee_name.trim(),
          payee_bank: r.payee_bank.trim(),
          payee_bank_account: r.payee_bank_account.trim(),
          swift: r.swift.trim(),
          routing_number: r.routing_number.trim(),
          address: r.address.trim(),
          notes: r.notes.trim(),
          has_invoice: r.has_invoice,
          invoice_id:
            r.has_invoice && r.selected_invoice_id && !r.selected_invoice_id.startsWith('uploaded-')
              ? r.selected_invoice_id
              : null,
          auto_generate_payment_form: r.auto_generate_payment_form,
          payment_form_document_id: r.custom_payment_form_doc?.document_id || null,
          contract_document_ids: r.selected_contract_doc_ids,
          invoice_document_ids: r.has_invoice ? r.selected_invoice_doc_ids : [],
          other_document_ids: r.other_docs.map((d) => d.document_id),
          sync_attachments_to_contract: r.sync_attachments_to_contract,
        })),
      })
      void message.success(t('feishu.payment.submit_success'))
      onSubmitted(created)
    } catch (e) {
      void message.error(extractError(e).detail)
    } finally {
      setSubmitting(false)
    }
  }

  const allInvoiceDocsForRow = (row: EditableRow): FeishuDocBrief[] => {
    const map = new Map<string, FeishuDocBrief>()
    for (const ic of row.invoice_candidates) {
      for (const d of ic.documents) {
        map.set(d.document_id, d)
      }
    }
    return Array.from(map.values())
  }

  const renderWarningAlerts = (row: EditableRow) => {
    const alerts: { key: string; type: 'error' | 'warning'; msg: string; supplierId?: string | null }[] = []

    if (row.active_approval_id || row.warnings.some((w) => w.startsWith('active_approval:'))) {
      alerts.push({
        key: 'active_approval',
        type: 'error',
        msg: t('feishu.payment.warning_active_approval'),
      })
    }
    if (row.warnings.includes('already_paid')) {
      alerts.push({
        key: 'already_paid',
        type: 'error',
        msg: t('feishu.payment.warning_already_paid'),
      })
    }
    if (!supportedCurrencies.includes(row.currency)) {
      alerts.push({
        key: 'unsupported_currency',
        type: 'error',
        msg: t('feishu.payment.warning_unsupported_currency', { currency: row.currency }),
      })
    }
    if (!row.entity_supported && row.raw_company_name) {
      alerts.push({
        key: 'unsupported_entity',
        type: 'warning',
        msg: t('feishu.payment.entity_unsupported', { entity: row.raw_company_name }),
      })
    }
    if (!row.payee_bank || !row.payee_bank_account) {
      alerts.push({
        key: 'missing_bank',
        type: 'warning',
        msg: t('feishu.payment.warning_missing_bank'),
        supplierId: row.supplier_id,
      })
    }
    if (row.selected_contract_doc_ids.length === 0) {
      alerts.push({
        key: 'missing_contract',
        type: 'warning',
        msg: t('feishu.payment.warning_missing_contract'),
      })
    }
    return alerts
  }

  const renderRowBody = (row: EditableRow, idx: number) => {
    const invoiceDocs = allInvoiceDocsForRow(row)
    const alerts = renderWarningAlerts(row)
    const errText = rowErrors[row.schedule_id]
    return (
      <Space direction="vertical" size="small" style={{ width: '100%' }}>
        {errText && <Alert type="error" showIcon message={errText} />}
        {uploadsOf(row)
          .filter((u) => u.error)
          .map((u) => (
            <Alert
              key={u.key}
              type="error"
              showIcon
              message={
                <>
                  {t('feishu.payment.upload_failed')} {u.file.name}
                </>
              }
              description={u.error}
              action={
                <Space>
                  <Button
                    size="small"
                    onClick={() => {
                      giveUpUpload(u)
                      void handleUpload(u.scheduleId, u.kind, u.file)
                    }}
                  >
                    {t('feishu.payment.upload_retry')}
                  </Button>
                  <Button size="small" type="text" onClick={() => giveUpUpload(u)}>
                    {t('feishu.payment.upload_give_up')}
                  </Button>
                </Space>
              }
            />
          ))}
        {alerts.map((al) => (
          <Alert
            key={al.key}
            type={al.type}
            showIcon
            message={al.msg}
            action={
              al.supplierId ? (
                <Button
                  size="small"
                  type="link"
                  icon={<ExportOutlined />}
                  href={`/suppliers/${al.supplierId}`}
                  target="_blank"
                  rel="noopener noreferrer"
                >
                  {t('feishu.payment.go_edit_supplier')}
                </Button>
              ) : undefined
            }
          />
        ))}

        <Row gutter={[12, 10]}>
          <Col xs={24} md={12}>
            <Caption htmlFor={fieldId(row, 'project_name')} required>
              {t('feishu.payment.project_name')}
            </Caption>
            <Input
              id={fieldId(row, 'project_name')}
              value={row.project_name}
              onChange={(e) => updateRow(idx, { project_name: e.target.value })}
            />
          </Col>
          <Col xs={24} md={12}>
            <Caption htmlFor={fieldId(row, 'contract_entity')} required>
              {t('feishu.payment.contract_entity')}
            </Caption>
            <Select
              id={fieldId(row, 'contract_entity')}
              style={{ width: '100%' }}
              value={row.contract_entity || undefined}
              onChange={(val) => updateRow(idx, { contract_entity: val })}
              options={(metadata?.entities || []).map((e) => ({ value: e, label: e }))}
            />
          </Col>
          <Col xs={12} md={6}>
            <Caption id={fieldId(row, 'purchase_region')} required>
              {t('feishu.payment.purchase_region')}
            </Caption>
            <div role="radiogroup" aria-labelledby={fieldId(row, 'purchase_region')}>
              <Radio.Group
                size="small"
                value={row.is_foreign}
                onChange={(e) => updateRow(idx, { is_foreign: e.target.value })}
              >
                <Radio.Button value={false}>{t('feishu.payment.domestic')}</Radio.Button>
                <Radio.Button value={true}>{t('feishu.payment.foreign')}</Radio.Button>
              </Radio.Group>
            </div>
          </Col>
          <Col xs={12} md={6}>
            <Caption id={fieldId(row, 'fee_attribution')} required>
              {t('feishu.payment.fee_attribution')}
            </Caption>
            <div role="radiogroup" aria-labelledby={fieldId(row, 'fee_attribution')}>
              <Radio.Group
                size="small"
                value={row.fee_attribution}
                onChange={(e) => updateRow(idx, { fee_attribution: e.target.value })}
              >
                <Radio.Button value="non_rd">{t('feishu.payment.fee_non_rd')}</Radio.Button>
                <Radio.Button value="rd">{t('feishu.payment.fee_rd')}</Radio.Button>
              </Radio.Group>
            </div>
          </Col>
          <Col xs={12} md={6}>
            <Caption htmlFor={fieldId(row, 'amount')} required>
              {t('feishu.payment.amount')}
            </Caption>
            <InputNumber
              id={fieldId(row, 'amount')}
              style={{ width: '100%' }}
              min={0.01}
              precision={2}
              value={Number(row.amount)}
              onChange={(v) => updateRow(idx, { amount: String(v ?? 0) })}
            />
          </Col>
          <Col xs={12} md={6}>
            <Caption htmlFor={fieldId(row, 'currency')} required>
              {t('feishu.payment.currency')}
            </Caption>
            <Select
              id={fieldId(row, 'currency')}
              style={{ width: '100%' }}
              status={!supportedCurrencies.includes(row.currency) ? 'error' : undefined}
              value={row.currency}
              onChange={(val) => updateRow(idx, { currency: val })}
              options={Array.from(new Set([...supportedCurrencies, row.currency])).map((c) => ({
                value: c,
                label: c,
              }))}
            />
          </Col>
          <Col xs={24} md={8}>
            <Caption htmlFor={fieldId(row, 'payee_name')} required>
              {t('feishu.payment.payee_name')}
            </Caption>
            <Input
              id={fieldId(row, 'payee_name')}
              status={!row.payee_name.trim() ? 'warning' : undefined}
              value={row.payee_name}
              onChange={(e) => updateRow(idx, { payee_name: e.target.value })}
            />
          </Col>
          <Col xs={24} md={8}>
            <Caption htmlFor={fieldId(row, 'payee_bank')} required>
              {t('feishu.payment.payee_bank')}
            </Caption>
            <Input
              id={fieldId(row, 'payee_bank')}
              status={!row.payee_bank.trim() ? 'warning' : undefined}
              value={row.payee_bank}
              onChange={(e) => updateRow(idx, { payee_bank: e.target.value })}
            />
          </Col>
          <Col xs={24} md={8}>
            <Caption htmlFor={fieldId(row, 'payee_bank_account')} required>
              {t('feishu.payment.payee_bank_account')}
            </Caption>
            <Input
              id={fieldId(row, 'payee_bank_account')}
              status={!row.payee_bank_account.trim() ? 'warning' : undefined}
              value={row.payee_bank_account}
              onChange={(e) => updateRow(idx, { payee_bank_account: e.target.value })}
            />
          </Col>

          {row.is_foreign && (
            <>
              <Col xs={24} md={8}>
                <Caption htmlFor={fieldId(row, 'swift')}>
                  {t('feishu.payment.swift')}
                </Caption>
                <Input
                  id={fieldId(row, 'swift')}
                  value={row.swift}
                  onChange={(e) => updateRow(idx, { swift: e.target.value })}
                />
              </Col>
              <Col xs={24} md={8}>
                <Caption htmlFor={fieldId(row, 'routing_number')}>
                  {t('feishu.payment.routing_number')}
                </Caption>
                <Input
                  id={fieldId(row, 'routing_number')}
                  value={row.routing_number}
                  onChange={(e) => updateRow(idx, { routing_number: e.target.value })}
                />
              </Col>
              <Col xs={24} md={8}>
                <Caption htmlFor={fieldId(row, 'bank_address')}>
                  {t('feishu.payment.bank_address')}
                </Caption>
                <Input
                  id={fieldId(row, 'bank_address')}
                  value={row.address}
                  onChange={(e) => updateRow(idx, { address: e.target.value })}
                />
              </Col>
            </>
          )}

          <Col xs={24} md={12}>
            <Caption id={fieldId(row, 'has_invoice')} required>
              {t('feishu.payment.has_invoice')}
            </Caption>
            <div role="radiogroup" aria-labelledby={fieldId(row, 'has_invoice')}>
              <Radio.Group
                value={row.has_invoice}
                onChange={(e) => updateRow(idx, { has_invoice: e.target.value })}
              >
                <Radio value={true}>{t('feishu.payment.invoice_included')}</Radio>
                <Radio value={false}>{t('feishu.payment.invoice_later')}</Radio>
              </Radio.Group>
            </div>
          </Col>
          <Col xs={24} md={12}>
            <Caption htmlFor={fieldId(row, 'notes')}>
              {t('feishu.payment.notes')}
            </Caption>
            <Input
              id={fieldId(row, 'notes')}
              value={row.notes}
              onChange={(e) => updateRow(idx, { notes: e.target.value })}
            />
          </Col>
        </Row>

        <Divider style={{ margin: '8px 0' }} />
        <Typography.Text strong style={{ fontSize: 13 }}>
          <PaperClipOutlined /> {t('feishu.payment.attachments_section')}
        </Typography.Text>

        <Row gutter={[12, 10]}>
          <Col xs={24} md={12}>
            <div style={{ marginBottom: 4 }}>
              <FileExcelOutlined />{' '}
              <Typography.Text strong style={{ fontSize: 12 }}>
                {t('feishu.payment.payment_form_label')}
              </Typography.Text>
            </div>
            <Space direction="vertical" size={4} style={{ width: '100%' }}>
              <Space>
                <Switch
                  id={fieldId(row, 'auto_gen_payment_form')}
                  size="small"
                  checked={row.auto_generate_payment_form}
                  disabled={!metadata?.has_payment_form_template}
                  onChange={(checked) => updateRow(idx, { auto_generate_payment_form: checked })}
                />
                <Typography.Text style={{ fontSize: 12 }}>
                  <label htmlFor={fieldId(row, 'auto_gen_payment_form')}>
                    {t('feishu.payment.auto_gen_payment_form')}
                  </label>
                </Typography.Text>
              </Space>
              {!row.auto_generate_payment_form && (
                <Upload
                  disabled={isUploadingTo(row, 'payment_form')}
                  beforeUpload={(file) => {
                    void handleUpload(row.schedule_id, 'payment_form', file)
                    return false
                  }}
                  showUploadList={false}
                >
                  <Button
                    size="small"
                    icon={<UploadOutlined />}
                    loading={isUploadingTo(row, 'payment_form')}
                  >
                    {row.custom_payment_form_doc
                      ? row.custom_payment_form_doc.filename
                      : t('feishu.payment.upload_payment_form')}
                  </Button>
                </Upload>
              )}
            </Space>
          </Col>

          <Col xs={24} md={12}>
            <div style={{ marginBottom: 4 }}>
              <FileTextOutlined />{' '}
              <Typography.Text strong style={{ fontSize: 12 }}>
                {t('feishu.payment.contract_files_label')}
              </Typography.Text>
            </div>
            <Space direction="vertical" size={4} style={{ width: '100%' }}>
              {row.contract_documents.length > 0 && (
                <Checkbox.Group
                  value={row.selected_contract_doc_ids}
                  onChange={(vals) =>
                    updateRow(idx, { selected_contract_doc_ids: vals as string[] })
                  }
                >
                  <Space direction="vertical" size={2}>
                    {row.contract_documents.map((doc) => (
                      <Space key={doc.document_id} size={4}>
                        <Checkbox value={doc.document_id}>
                          <Typography.Text style={{ fontSize: 12 }}>{doc.filename}</Typography.Text>
                        </Checkbox>
                        <Button
                          type="text"
                          size="small"
                          icon={<EyeOutlined />}
                          onClick={(e) => {
                            e.stopPropagation()
                            setPreviewDoc(doc)
                          }}
                          aria-label={t('common.preview')}
                        />
                      </Space>
                    ))}
                  </Space>
                </Checkbox.Group>
              )}
              <Space wrap>
                <Upload
                  beforeUpload={(file) => {
                    void handleUpload(row.schedule_id, 'contract', file)
                    return false
                  }}
                  showUploadList={false}
                >
                  <Button
                    size="small"
                    icon={<UploadOutlined />}
                    loading={isUploadingTo(row, 'contract')}
                  >
                    {t('feishu.payment.upload_contract_file')}
                  </Button>
                </Upload>
                {row.contract_id && (
                  <Checkbox
                    checked={row.sync_attachments_to_contract}
                    onChange={(e) =>
                      updateRow(idx, { sync_attachments_to_contract: e.target.checked })
                    }
                  >
                    <Typography.Text type="secondary" style={{ fontSize: 12 }}>
                      {t('feishu.payment.sync_to_contract')}
                    </Typography.Text>
                  </Checkbox>
                )}
              </Space>
            </Space>
          </Col>

          {row.has_invoice && (
            <Col xs={24} md={12}>
              <div style={{ marginBottom: 4 }}>
                <Typography.Text strong style={{ fontSize: 12 }}>
                  {t('feishu.payment.invoice_files_label')}
                </Typography.Text>
              </div>
              <Space direction="vertical" size={4} style={{ width: '100%' }}>
                {row.invoice_candidates.filter((ic) => !ic.invoice_id.startsWith('uploaded-'))
                  .length > 0 && (
                  <Select
                    allowClear
                    size="small"
                    style={{ width: '100%' }}
                    aria-label={t('feishu.payment.select_existing_invoice')}
                    placeholder={t('feishu.payment.select_existing_invoice')}
                    value={row.selected_invoice_id || undefined}
                    onChange={(invId) => {
                      const found = row.invoice_candidates.find((ic) => ic.invoice_id === invId)
                      updateRow(idx, {
                        selected_invoice_id: invId || null,
                        selected_invoice_doc_ids: found
                          ? found.documents.map((d) => d.document_id)
                          : row.selected_invoice_doc_ids,
                      })
                    }}
                    options={row.invoice_candidates
                      .filter((ic) => !ic.invoice_id.startsWith('uploaded-'))
                      .map((ic) => ({
                        value: ic.invoice_id,
                        label: `${ic.invoice_number} (${ic.currency} ${ic.total_amount})`,
                      }))}
                  />
                )}
                {invoiceDocs.length > 0 && (
                  <Checkbox.Group
                    value={row.selected_invoice_doc_ids}
                    onChange={(vals) =>
                      updateRow(idx, { selected_invoice_doc_ids: vals as string[] })
                    }
                  >
                    <Space direction="vertical" size={2}>
                      {invoiceDocs.map((doc) => (
                        <Space key={doc.document_id} size={4}>
                          <Checkbox value={doc.document_id}>
                            <Typography.Text style={{ fontSize: 12 }}>{doc.filename}</Typography.Text>
                          </Checkbox>
                          <Button
                            type="text"
                            size="small"
                            icon={<EyeOutlined />}
                            onClick={(e) => {
                              e.stopPropagation()
                              setPreviewDoc(doc)
                            }}
                            aria-label={t('common.preview')}
                          />
                        </Space>
                      ))}
                    </Space>
                  </Checkbox.Group>
                )}
                <Upload
                  beforeUpload={(file) => {
                    void handleUpload(row.schedule_id, 'invoice', file)
                    return false
                  }}
                  showUploadList={false}
                >
                  <Button
                    size="small"
                    icon={<UploadOutlined />}
                    loading={isUploadingTo(row, 'invoice')}
                  >
                    {t('feishu.payment.upload_invoice_file')}
                  </Button>
                </Upload>
                {!row.selected_invoice_id && row.selected_invoice_doc_ids.length > 0 && (
                  <Typography.Text type="secondary" style={{ fontSize: 12 }}>
                    {t('feishu.payment.auto_ingest_invoice_hint')}
                  </Typography.Text>
                )}
              </Space>
            </Col>
          )}

          <Col xs={24} md={12}>
            <div style={{ marginBottom: 4 }}>
              <Typography.Text strong style={{ fontSize: 12 }}>
                {t('feishu.payment.other_files_label')}
              </Typography.Text>
            </div>
            <Space direction="vertical" size={4} style={{ width: '100%' }}>
              {row.other_docs.map((doc) => (
                <Tag
                  key={doc.document_id}
                  closable
                  onClose={() =>
                    updateRow(idx, {
                      other_docs: row.other_docs.filter((d) => d.document_id !== doc.document_id),
                    })
                  }
                >
                  {doc.filename}
                </Tag>
              ))}
              <Upload
                beforeUpload={(file) => {
                  void handleUpload(row.schedule_id, 'other', file)
                  return false
                }}
                showUploadList={false}
              >
                <Button
                  size="small"
                  icon={<UploadOutlined />}
                  loading={isUploadingTo(row, 'other')}
                >
                  {t('feishu.payment.upload_other_file')}
                </Button>
              </Upload>
            </Space>
          </Col>
        </Row>
      </Space>
    )
  }

  return (
    <Modal
      open={open}
      onCancel={onClose}
      width={920}
      destroyOnHidden
      styles={{ body: { maxHeight: 'calc(100vh - 220px)', overflowY: 'auto', paddingRight: 4 } }}
      title={
        rows.length > 1
          ? t('feishu.payment.modal_title_merged', { count: rows.length })
          : t('feishu.payment.modal_title')
      }
      footer={
        <div
          style={{
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'center',
            gap: 12,
            flexWrap: 'wrap',
          }}
        >
          <Space size={10} wrap>
            <Typography.Text type="secondary" style={{ fontSize: 12 }}>
              {t('feishu.payment.summary_count', { count: rows.length })}
            </Typography.Text>
            {Object.entries(totalsByCurrency).map(([cur, amt]) => (
              <Typography.Text key={cur} strong>
                {fmtAmountNode(String(amt), cur)}
              </Typography.Text>
            ))}
          </Space>
          <Space>
            {isUploading && (
              <Typography.Text type="secondary" role="status" style={{ fontSize: 12 }}>
                {t('feishu.payment.upload_in_progress')}
              </Typography.Text>
            )}
            <Button onClick={onClose}>{t('button.cancel')}</Button>
            <Button
              type="primary"
              loading={submitting}
              disabled={loading || !metadata?.initiator_bound || hasAnyBlocker || isUploading}
              onClick={handleSubmit}
            >
              {t('feishu.payment.submit_btn')}
            </Button>
          </Space>
        </div>
      }
    >
      {loading ? (
        <div style={{ textAlign: 'center', padding: 48 }}>
          <Spin />
        </div>
      ) : (
        <Space direction="vertical" size="middle" style={{ width: '100%' }}>
          {metadata && !metadata.initiator_bound && (
            <Alert type="error" showIcon message={t('feishu.payment.initiator_not_bound')} />
          )}

          <Card size="small">
            <Row gutter={[16, 12]}>
              <Col span={16}>
                <Caption htmlFor={`${baseId}-reason`} required strong>
                  {t('feishu.payment.reason')}
                </Caption>
                <Input.TextArea
                  id={`${baseId}-reason`}
                  rows={3}
                  value={reason}
                  onChange={(e) => setReason(e.target.value)}
                  placeholder={t('feishu.payment.reason_placeholder')}
                  style={{ marginTop: 4 }}
                />
              </Col>
              <Col span={8}>
                <Caption htmlFor={`${baseId}-deadline`} required strong>
                  {t('feishu.payment.deadline')}
                </Caption>
                <DatePicker
                  id={`${baseId}-deadline`}
                  value={deadline}
                  onChange={(d) => d && setDeadline(d)}
                  style={{ width: '100%', marginTop: 4 }}
                />
              </Col>
            </Row>

            {metadata && metadata.selectable_nodes.length > 0 && (
              <>
                <Divider style={{ margin: '12px 0' }} />
                <Row gutter={[16, 12]}>
                  {metadata.selectable_nodes.map((node) => (
                    <Col xs={24} md={12} key={node.node_id}>
                      <Caption htmlFor={`${baseId}-${node.node_id}`} required strong>
                        {node.name}
                      </Caption>{' '}
                      <Typography.Text type="secondary" style={{ fontSize: 12 }}>
                        ({node.node_type})
                      </Typography.Text>
                      <Select
                        id={`${baseId}-${node.node_id}`}
                        mode={node.multi ? 'multiple' : undefined}
                        style={{ width: '100%', marginTop: 4 }}
                        placeholder={t('feishu.payment.approver_select_placeholder')}
                        optionFilterProp="label"
                        value={
                          node.multi
                            ? nodeApprovers[node.node_id] || []
                            : nodeApprovers[node.node_id]?.[0]
                        }
                        onChange={(val) => {
                          const arr = Array.isArray(val) ? val : val ? [val] : []
                          setNodeApprovers((prev) => ({ ...prev, [node.node_id]: arr }))
                        }}
                        options={node.candidates.map((c) => ({
                          value: c.open_id,
                          label: c.name,
                        }))}
                      />
                    </Col>
                  ))}
                </Row>
              </>
            )}
          </Card>

          <Collapse
            activeKey={expandedKeys}
            onChange={(keys) => setExpandedKeys(Array.isArray(keys) ? (keys as string[]) : [String(keys)])}
            items={rows.map((row, idx) => {
              const alerts = renderWarningAlerts(row)
              const hasErr = Boolean(rowErrors[row.schedule_id]) || alerts.some((a) => a.type === 'error')
              const hasWarn = alerts.some((a) => a.type === 'warning')
              return {
                key: row.schedule_id,
                label: (
                  <Space wrap size={8}>
                    <Typography.Text strong>
                      {t('feishu.payment.detail_row_title', {
                        index: idx + 1,
                        installment: row.installment_no,
                        label: row.schedule_label,
                      })}
                    </Typography.Text>
                    {row.contract_number && <MonoId>{row.contract_number}</MonoId>}
                    <MonoId>{row.po_number}</MonoId>
                    {row.pr_number && (
                      <Tag style={{ marginInlineEnd: 0 }}>
                        <MonoId>{row.pr_number}</MonoId>
                      </Tag>
                    )}
                    {hasErr && (
                      <StatusTag state="error">
                        <ExclamationCircleOutlined /> {t('feishu.payment.row_needs_fix')}
                      </StatusTag>
                    )}
                    {!hasErr && hasWarn && (
                      <StatusTag state="warning">{t('feishu.payment.row_has_warning')}</StatusTag>
                    )}
                  </Space>
                ),
                extra: fmtAmountNode(row.amount, row.currency),
                children: renderRowBody(row, idx),
              }
            })}
          />
        </Space>
      )}
      <DocumentPreview
        open={previewDoc !== null}
        documentId={previewDoc?.document_id}
        title={previewDoc?.filename || ''}
        contentType={previewDoc?.content_type}
        onClose={() => setPreviewDoc(null)}
      />
    </Modal>
  )
}
