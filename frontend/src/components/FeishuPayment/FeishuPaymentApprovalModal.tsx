import {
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
import { useEffect, useState } from 'react'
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
import { MonoId } from '@/components/ui/Mono'

interface EditableRow extends FeishuDraftItem {
  selected_contract_doc_ids: string[]
  selected_invoice_id?: string | null
  selected_invoice_doc_ids: string[]
  other_docs: FeishuDocBrief[]
  custom_payment_form_doc?: FeishuDocBrief | null
  sync_attachments_to_contract: boolean
}

export interface FeishuPaymentApprovalModalProps {
  open: boolean
  scheduleIds: string[]
  onClose: () => void
  onSubmitted: (approval: FeishuPaymentApproval) => void
}

export function FeishuPaymentApprovalModal({
  open,
  scheduleIds,
  onClose,
  onSubmitted,
}: FeishuPaymentApprovalModalProps) {
  const { t } = useTranslation()
  const [loading, setLoading] = useState(false)
  const [submitting, setSubmitting] = useState(false)
  const [metadata, setMetadata] = useState<FeishuApprovalMetadata | null>(null)
  const [reason, setReason] = useState('')
  const [deadline, setDeadline] = useState<dayjs.Dayjs>(dayjs())
  const [nodeApprovers, setNodeApprovers] = useState<Record<string, string[]>>({})
  const [rows, setRows] = useState<EditableRow[]>([])
  const [uploadingKey, setUploadingKey] = useState<string | null>(null)

  useEffect(() => {
    if (!open || scheduleIds.length === 0) return
    let cancelled = false
    setLoading(true)
    feishuPaymentApi
      .prepareDraft(scheduleIds)
      .then((draft) => {
        if (cancelled) return
        setMetadata(draft.metadata)
        setReason(draft.reason)
        setDeadline(draft.payment_deadline ? dayjs(draft.payment_deadline) : dayjs())
        setNodeApprovers(draft.metadata.default_approvers || {})
        setRows(
          draft.items.map((it) => ({
            ...it,
            selected_contract_doc_ids: [...it.default_contract_document_ids],
            selected_invoice_id: it.default_invoice_id || null,
            selected_invoice_doc_ids: [...it.default_invoice_document_ids],
            other_docs: [],
            custom_payment_form_doc: null,
            sync_attachments_to_contract: true,
          })),
        )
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

  const updateRow = (index: number, patch: Partial<EditableRow>) => {
    setRows((prev) => prev.map((r, i) => (i === index ? { ...r, ...patch } : r)))
  }

  const handleUpload = async (
    index: number,
    kind: 'payment_form' | 'contract' | 'invoice' | 'other',
    file: File,
  ) => {
    const key = `${index}:${kind}`
    setUploadingKey(key)
    try {
      const category = kind === 'contract' ? 'contract' : kind === 'invoice' ? 'invoice' : 'other'
      const uploaded = await api.uploadDocument(file, category)
      const brief: FeishuDocBrief = {
        document_id: uploaded.id,
        filename: uploaded.original_filename,
        content_type: uploaded.content_type,
        file_size: uploaded.file_size,
      }
      setRows((prev) =>
        prev.map((r, i) => {
          if (i !== index) return r
          if (kind === 'payment_form') {
            return { ...r, auto_generate_payment_form: false, custom_payment_form_doc: brief }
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
              has_invoice: true,
              other_docs: r.other_docs,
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
      void message.success(file.name)
    } catch (e) {
      void message.error(extractError(e).detail)
    } finally {
      setUploadingKey(null)
    }
  }

  const handleSubmit = async () => {
    if (!metadata) return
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
    for (let i = 0; i < rows.length; i++) {
      const r = rows[i]
      if (!r.contract_entity) {
        void message.warning(t('feishu.payment.validation_entity_required', { index: i + 1 }))
        return
      }
      if (!r.auto_generate_payment_form && !r.custom_payment_form_doc) {
        void message.warning(t('feishu.payment.validation_payment_form_required', { index: i + 1 }))
        return
      }
      if (r.selected_contract_doc_ids.length === 0) {
        void message.warning(t('feishu.payment.validation_contract_doc_required', { index: i + 1 }))
        return
      }
      if (r.has_invoice && r.selected_invoice_doc_ids.length === 0) {
        void message.warning(t('feishu.payment.validation_invoice_doc_required', { index: i + 1 }))
        return
      }
    }

    setSubmitting(true)
    try {
      const created = await feishuPaymentApi.submitApproval({
        reason: reason.trim(),
        payment_deadline: deadline.format('YYYY-MM-DD'),
        node_approvers: nodeApprovers,
        items: rows.map((r) => ({
          schedule_id: r.schedule_id,
          is_foreign: r.is_foreign,
          project_name: r.project_name.trim(),
          fee_attribution: r.fee_attribution,
          contract_entity: r.contract_entity,
          contract_number: r.contract_number.trim(),
          amount: r.amount,
          currency: r.currency,
          payee_name: r.payee_name.trim(),
          payee_bank: r.payee_bank.trim(),
          payee_bank_account: r.payee_bank_account.trim(),
          swift: r.swift.trim(),
          routing_number: r.routing_number.trim(),
          address: r.address.trim(),
          notes: r.notes.trim(),
          has_invoice: r.has_invoice,
          invoice_id:
            r.selected_invoice_id && !r.selected_invoice_id.startsWith('uploaded-')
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

  return (
    <Modal
      open={open}
      onCancel={onClose}
      onOk={handleSubmit}
      okText={t('feishu.payment.submit_btn')}
      cancelText={t('button.cancel')}
      confirmLoading={submitting}
      okButtonProps={{ disabled: loading || !metadata?.initiator_bound }}
      width={920}
      destroyOnClose
      title={
        rows.length > 1
          ? t('feishu.payment.modal_title_merged', { count: rows.length })
          : t('feishu.payment.modal_title')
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
                <Typography.Text strong>{t('feishu.payment.reason')} *</Typography.Text>
                <Input.TextArea
                  rows={3}
                  value={reason}
                  onChange={(e) => setReason(e.target.value)}
                  placeholder={t('feishu.payment.reason_placeholder')}
                  style={{ marginTop: 4 }}
                />
              </Col>
              <Col span={8}>
                <Typography.Text strong>{t('feishu.payment.deadline')} *</Typography.Text>
                <DatePicker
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
                      <Typography.Text strong>
                        {node.name} *{' '}
                        <Typography.Text type="secondary" style={{ fontSize: 12 }}>
                          ({node.node_type})
                        </Typography.Text>
                      </Typography.Text>
                      <Select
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

          {rows.map((row, idx) => {
            const invoiceDocs = allInvoiceDocsForRow(row)
            return (
              <Card
                key={row.schedule_id}
                size="small"
                title={
                  <Space wrap>
                    <span>
                      {t('feishu.payment.detail_row_title', {
                        index: idx + 1,
                        installment: row.installment_no,
                        label: row.schedule_label,
                      })}
                    </span>
                    {row.contract_number && <MonoId>{row.contract_number}</MonoId>}
                    <MonoId>{row.po_number}</MonoId>
                    {row.pr_number && <Tag>{row.pr_number}</Tag>}
                  </Space>
                }
              >
                <Space direction="vertical" size="small" style={{ width: '100%' }}>
                  {!row.entity_supported && row.raw_company_name && (
                    <Alert
                      type="warning"
                      showIcon
                      message={t('feishu.payment.entity_unsupported', {
                        entity: row.raw_company_name,
                      })}
                    />
                  )}

                  <Row gutter={[12, 10]}>
                    <Col xs={24} md={12}>
                      <Typography.Text type="secondary" style={{ fontSize: 12 }}>
                        {t('feishu.payment.project_name')} *
                      </Typography.Text>
                      <Input
                        value={row.project_name}
                        onChange={(e) => updateRow(idx, { project_name: e.target.value })}
                      />
                    </Col>
                    <Col xs={24} md={12}>
                      <Typography.Text type="secondary" style={{ fontSize: 12 }}>
                        {t('feishu.payment.contract_entity')} *
                      </Typography.Text>
                      <Select
                        style={{ width: '100%' }}
                        value={row.contract_entity || undefined}
                        onChange={(val) => updateRow(idx, { contract_entity: val })}
                        options={(metadata?.entities || []).map((e) => ({ value: e, label: e }))}
                      />
                    </Col>
                    <Col xs={12} md={6}>
                      <Typography.Text type="secondary" style={{ fontSize: 12 }}>
                        {t('feishu.payment.purchase_region')} *
                      </Typography.Text>
                      <div>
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
                      <Typography.Text type="secondary" style={{ fontSize: 12 }}>
                        {t('feishu.payment.fee_attribution')} *
                      </Typography.Text>
                      <div>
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
                      <Typography.Text type="secondary" style={{ fontSize: 12 }}>
                        {t('feishu.payment.amount')} *
                      </Typography.Text>
                      <InputNumber
                        style={{ width: '100%' }}
                        min={0.01}
                        precision={2}
                        value={Number(row.amount)}
                        onChange={(v) => updateRow(idx, { amount: String(v ?? 0) })}
                      />
                    </Col>
                    <Col xs={12} md={6}>
                      <Typography.Text type="secondary" style={{ fontSize: 12 }}>
                        {t('feishu.payment.currency')} *
                      </Typography.Text>
                      <Select
                        style={{ width: '100%' }}
                        value={row.currency}
                        onChange={(val) => updateRow(idx, { currency: val })}
                        options={(metadata?.currencies || ['CNY', 'USD', 'HKD']).map((c) => ({
                          value: c,
                          label: c,
                        }))}
                      />
                    </Col>
                    <Col xs={24} md={8}>
                      <Typography.Text type="secondary" style={{ fontSize: 12 }}>
                        {t('feishu.payment.payee_name')}
                      </Typography.Text>
                      <Input
                        value={row.payee_name}
                        onChange={(e) => updateRow(idx, { payee_name: e.target.value })}
                      />
                    </Col>
                    <Col xs={24} md={8}>
                      <Typography.Text type="secondary" style={{ fontSize: 12 }}>
                        {t('feishu.payment.payee_bank')}
                      </Typography.Text>
                      <Input
                        value={row.payee_bank}
                        onChange={(e) => updateRow(idx, { payee_bank: e.target.value })}
                      />
                    </Col>
                    <Col xs={24} md={8}>
                      <Typography.Text type="secondary" style={{ fontSize: 12 }}>
                        {t('feishu.payment.payee_bank_account')}
                      </Typography.Text>
                      <Input
                        value={row.payee_bank_account}
                        onChange={(e) => updateRow(idx, { payee_bank_account: e.target.value })}
                      />
                    </Col>

                    {row.is_foreign && (
                      <>
                        <Col xs={24} md={8}>
                          <Typography.Text type="secondary" style={{ fontSize: 12 }}>
                            {t('feishu.payment.swift')}
                          </Typography.Text>
                          <Input
                            value={row.swift}
                            onChange={(e) => updateRow(idx, { swift: e.target.value })}
                          />
                        </Col>
                        <Col xs={24} md={8}>
                          <Typography.Text type="secondary" style={{ fontSize: 12 }}>
                            {t('feishu.payment.routing_number')}
                          </Typography.Text>
                          <Input
                            value={row.routing_number}
                            onChange={(e) => updateRow(idx, { routing_number: e.target.value })}
                          />
                        </Col>
                        <Col xs={24} md={8}>
                          <Typography.Text type="secondary" style={{ fontSize: 12 }}>
                            {t('feishu.payment.bank_address')}
                          </Typography.Text>
                          <Input
                            value={row.address}
                            onChange={(e) => updateRow(idx, { address: e.target.value })}
                          />
                        </Col>
                      </>
                    )}

                    <Col xs={24} md={12}>
                      <Typography.Text type="secondary" style={{ fontSize: 12 }}>
                        {t('feishu.payment.has_invoice')} *
                      </Typography.Text>
                      <div>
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
                      <Typography.Text type="secondary" style={{ fontSize: 12 }}>
                        {t('feishu.payment.notes')}
                      </Typography.Text>
                      <Input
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
                    {/* Payment Application Form (.xlsx) */}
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
                            size="small"
                            checked={row.auto_generate_payment_form}
                            disabled={!metadata?.has_payment_form_template}
                            onChange={(checked) =>
                              updateRow(idx, { auto_generate_payment_form: checked })
                            }
                          />
                          <Typography.Text style={{ fontSize: 12 }}>
                            {t('feishu.payment.auto_gen_payment_form')}
                          </Typography.Text>
                        </Space>
                        {!row.auto_generate_payment_form && (
                          <Upload
                            beforeUpload={(file) => {
                              void handleUpload(idx, 'payment_form', file)
                              return false
                            }}
                            showUploadList={false}
                          >
                            <Button
                              size="small"
                              icon={<UploadOutlined />}
                              loading={uploadingKey === `${idx}:payment_form`}
                            >
                              {row.custom_payment_form_doc
                                ? row.custom_payment_form_doc.filename
                                : t('feishu.payment.upload_payment_form')}
                            </Button>
                          </Upload>
                        )}
                      </Space>
                    </Col>

                    {/* Contract Files */}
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
                                <Checkbox key={doc.document_id} value={doc.document_id}>
                                  <Typography.Text style={{ fontSize: 12 }}>
                                    {doc.filename}
                                  </Typography.Text>
                                </Checkbox>
                              ))}
                            </Space>
                          </Checkbox.Group>
                        )}
                        <Space wrap>
                          <Upload
                            beforeUpload={(file) => {
                              void handleUpload(idx, 'contract', file)
                              return false
                            }}
                            showUploadList={false}
                          >
                            <Button
                              size="small"
                              icon={<UploadOutlined />}
                              loading={uploadingKey === `${idx}:contract`}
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
                              <Typography.Text type="secondary" style={{ fontSize: 11 }}>
                                {t('feishu.payment.sync_to_contract')}
                              </Typography.Text>
                            </Checkbox>
                          )}
                        </Space>
                      </Space>
                    </Col>

                    {/* Invoice Files (conditional) */}
                    {row.has_invoice && (
                      <Col xs={24} md={12}>
                        <div style={{ marginBottom: 4 }}>
                          <Typography.Text strong style={{ fontSize: 12 }}>
                            {t('feishu.payment.invoice_files_label')}
                          </Typography.Text>
                        </div>
                        <Space direction="vertical" size={4} style={{ width: '100%' }}>
                          {row.invoice_candidates.filter(
                            (ic) => !ic.invoice_id.startsWith('uploaded-'),
                          ).length > 0 && (
                            <Select
                              allowClear
                              size="small"
                              style={{ width: '100%' }}
                              placeholder={t('feishu.payment.select_existing_invoice')}
                              value={row.selected_invoice_id || undefined}
                              onChange={(invId) => {
                                const found = row.invoice_candidates.find(
                                  (ic) => ic.invoice_id === invId,
                                )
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
                                  <Checkbox key={doc.document_id} value={doc.document_id}>
                                    <Typography.Text style={{ fontSize: 12 }}>
                                      {doc.filename}
                                    </Typography.Text>
                                  </Checkbox>
                                ))}
                              </Space>
                            </Checkbox.Group>
                          )}
                          <Upload
                            beforeUpload={(file) => {
                              void handleUpload(idx, 'invoice', file)
                              return false
                            }}
                            showUploadList={false}
                          >
                            <Button
                              size="small"
                              icon={<UploadOutlined />}
                              loading={uploadingKey === `${idx}:invoice`}
                            >
                              {t('feishu.payment.upload_invoice_file')}
                            </Button>
                          </Upload>
                        </Space>
                      </Col>
                    )}

                    {/* Other Files */}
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
                                other_docs: row.other_docs.filter(
                                  (d) => d.document_id !== doc.document_id,
                                ),
                              })
                            }
                          >
                            {doc.filename}
                          </Tag>
                        ))}
                        <Upload
                          beforeUpload={(file) => {
                            void handleUpload(idx, 'other', file)
                            return false
                          }}
                          showUploadList={false}
                        >
                          <Button
                            size="small"
                            icon={<UploadOutlined />}
                            loading={uploadingKey === `${idx}:other`}
                          >
                            {t('feishu.payment.upload_other_file')}
                          </Button>
                        </Upload>
                      </Space>
                    </Col>
                  </Row>
                </Space>
              </Card>
            )
          })}
        </Space>
      )}
    </Modal>
  )
}
