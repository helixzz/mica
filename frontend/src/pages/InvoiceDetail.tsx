import {
  CheckCircleTwoTone,
  DeleteOutlined,
  DownloadOutlined,
  EyeOutlined,
  SwapOutlined,
  UploadOutlined,
  WarningTwoTone,
} from '@ant-design/icons'
import {
  Button,
  Card,
  DatePicker,
  Form,
  Input,
  Col,
  Descriptions,
  Popconfirm,
  Result,
  Row,
  Select,
  Space,
  Table,
  Modal,
  Typography,
  Upload,
  message,
} from 'antd'
import { useEffect, useState } from 'react'
import dayjs, { type Dayjs } from 'dayjs'
import { useTranslation } from 'react-i18next'
import { useNavigate, useParams } from 'react-router-dom'

import { useAuth } from '@/auth/useAuth'
import { DocumentPreview } from '@/components/DocumentPreview'
import { ResourcePreviewLink } from '@/components/ResourcePreview'
import { StatusTag } from '@/components/ui/StatusTag'
import { fmtDateNode } from '@/utils/format'

import { api, type Invoice } from '@/api'
import { extractError } from '@/api/client'
import { fmtAmount, fmtAmountNode, fmtQty, fmtQtyNode } from '@/utils/format'
import { MonoId } from '@/components/ui/Mono'

export function InvoiceDetailPage() {
  const { t } = useTranslation()
  const { id } = useParams<{ id: string }>()
  const navigate = useNavigate()
  const user = useAuth((s) => s.user)
  const canManageInvoice = Boolean(
    user && ['admin', 'procurement_mgr', 'it_buyer', 'finance_auditor'].includes(user.role),
  )
  const [inv, setInv] = useState<Invoice | null>(null)
  const [loadError, setLoadError] = useState<string | null>(null)
  const [poItems, setPoItems] = useState<{ id: string; po_id?: string; item_name: string; qty: string; po_number: string; unit_price: string }[]>([])
  const [autoMatching, setAutoMatching] = useState(false)

  const [editing, setEditing] = useState(false)
  const [saving, setSaving] = useState(false)
  const [draftDate, setDraftDate] = useState<Dayjs | null>(null)
  const [draftNumber, setDraftNumber] = useState('')
  const [uploadingAttachment, setUploadingAttachment] = useState(false)
  const [replacingDocId, setReplacingDocId] = useState<string | null>(null)
  const [previewDoc, setPreviewDoc] = useState<{
    document_id: string
    original_filename: string
    content_type?: string
  } | null>(null)

  const openEdit = () => {
    if (!inv) return
    setDraftDate(inv.invoice_date ? dayjs(inv.invoice_date) : null)
    setDraftNumber(inv.invoice_number)
    setEditing(true)
  }

  const saveEdit = async () => {
    if (!id) return
    setSaving(true)
    try {
      await api.updateInvoice(id, {
        // Only send what actually changed: an untouched field should not overwrite.
        ...(draftDate && draftDate.format('YYYY-MM-DD') !== inv?.invoice_date
          ? { invoice_date: draftDate.format('YYYY-MM-DD') }
          : {}),
        ...(draftNumber && draftNumber !== inv?.invoice_number
          ? { invoice_number: draftNumber.trim() }
          : {}),
      })
      void message.success(t('common.saved'))
      setEditing(false)
      await load()
    } catch (e) {
      void message.error(extractError(e).detail)
    } finally {
      setSaving(false)
    }
  }

  const load = async () => {
    if (!id) return
    setLoadError(null)
    try {
      const data = await api.getInvoice(id)
      setInv(data)
    } catch (e) {
      setInv(null)
      setLoadError(extractError(e).detail || t('error.load_failed'))
    }
  }

  useEffect(() => {
    load()
    if (id) {
      void api.getInvoiceAvailablePoItems(id).then(setPoItems).catch(() => {})
    }
  }, [id])

  if (loadError) {
    return (
      <Result
        status="warning"
        title={loadError}
        extra={<Button onClick={() => navigate('/invoices')}>{t('button.back')}</Button>}
      />
    )
  }

  if (!inv) return <div>{t('message.loading')}</div>

  const downloadAttachment = async (document_id: string, filename: string) => {
    try {
      const { download_url } = await api.getDocumentDownloadUrl(document_id)
      const a = document.createElement('a')
      a.href = download_url
      a.download = filename
      a.target = '_blank'
      document.body.appendChild(a)
      a.click()
      document.body.removeChild(a)
      void message.info(t('invoice.download_hint'))
    } catch (e) {
      void message.error(extractError(e).detail)
    }
  }

  const handleMatch = async (lineId: string, poItemId: string | null) => {
    try {
      await api.matchInvoiceLine(inv.id, lineId, poItemId)
      await load()
      message.success(t('invoice.match_saved', '匹配已保存'))
    } catch (e) {
      message.error(extractError(e).detail)
    }
  }

  const handleAddAttachment = async (file: File) => {
    if (!id) return
    setUploadingAttachment(true)
    try {
      const uploaded = await api.uploadDocument(file, 'invoice')
      await api.addInvoiceAttachment(id, uploaded.id, 'invoice')
      void message.success(t('invoice.attachment_added'))
      await load()
    } catch (e) {
      void message.error(extractError(e).detail)
    } finally {
      setUploadingAttachment(false)
    }
  }

  const handleReplaceAttachment = async (oldDocumentId: string, file: File) => {
    if (!id) return
    setReplacingDocId(oldDocumentId)
    try {
      const uploaded = await api.uploadDocument(file, 'invoice')
      await api.replaceInvoiceAttachment(id, oldDocumentId, uploaded.id)
      void message.success(t('invoice.attachment_replaced'))
      await load()
    } catch (e) {
      void message.error(extractError(e).detail)
    } finally {
      setReplacingDocId(null)
    }
  }

  const handleDeleteAttachment = async (documentId: string) => {
    if (!id) return
    try {
      await api.deleteInvoiceAttachment(id, documentId)
      void message.success(t('invoice.attachment_deleted'))
      await load()
    } catch (e) {
      void message.error(extractError(e).detail)
    }
  }

  const handleAutoMatchAll = async () => {
    if (!inv || poItems.length === 0) return
    const unmatched = inv.lines.filter((ln) => !ln.po_item_id)
    if (unmatched.length === 0) return
    setAutoMatching(true)
    let matchedCount = 0
    try {
      for (const ln of unmatched) {
        const lineName = (ln.item_name || '').toLowerCase()
        const lineQty = Number(ln.qty || 0)
        // Prefer exact name/substring match, fallback to single available PO item for same qty/amount.
        let candidate =
          poItems.find((pi) => pi.item_name.toLowerCase() === lineName) ||
          poItems.find(
            (pi) =>
              lineName.length >= 2 &&
              (pi.item_name.toLowerCase().includes(lineName) ||
                lineName.includes(pi.item_name.toLowerCase())),
          )
        if (!candidate && poItems.length === 1) {
          candidate = poItems[0]
        } else if (!candidate && lineQty > 0) {
          const sameQty = poItems.filter((pi) => Number(pi.qty) === lineQty)
          if (sameQty.length === 1) candidate = sameQty[0]
        }
        if (candidate) {
          await api.matchInvoiceLine(inv.id, ln.id, candidate.id)
          matchedCount += 1
        }
      }
      if (matchedCount > 0) {
        void message.success(t('invoice.auto_matched_ok', { count: matchedCount }))
        await load()
      } else {
        void message.info(t('invoice.auto_matched_none', '未找到可自动匹配的订单行，请手动选择'))
      }
    } catch (e) {
      void message.error(extractError(e).detail)
    } finally {
      setAutoMatching(false)
    }
  }

  const poItemOptions = poItems.map((pi) => ({
    value: pi.id,
    label: `[${pi.po_number}] ${pi.item_name} (×${pi.qty})`,
  }))

  return (
    <Space direction="vertical" size="large" style={{ width: '100%' }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
        <Space align="center">
          <Typography.Title level={3} style={{ margin: 0 }}>
            <MonoId>{inv.internal_number}</MonoId> · <MonoId>{inv.invoice_number}</MonoId>
          </Typography.Title>
          <StatusTag status={inv.status} />
          {inv.is_fully_matched ? (
            <CheckCircleTwoTone twoToneColor="var(--color-state-success-500)" style={{ fontSize: 18 }} />
          ) : (
            <WarningTwoTone twoToneColor="var(--color-state-warning-500)" style={{ fontSize: 18 }} />
          )}
        </Space>
        <Space>
          {canManageInvoice && <Button onClick={openEdit}>{t('button.edit')}</Button>}
          <Button onClick={() => navigate('/invoices')}>{t('button.back')}</Button>
        </Space>
      </div>

      <Card>
        <Descriptions bordered size="small" column={3}>
          <Descriptions.Item label={t('field.supplier')}>
            <ResourcePreviewLink
              type="supplier"
              id={inv.supplier_id}
              label={inv.supplier_name || inv.supplier_id.slice(0, 8)}
              mono={false}
            />
          </Descriptions.Item>
          <Descriptions.Item label={t('field.invoice_date')}>
            {fmtDateNode(inv.invoice_date)}
          </Descriptions.Item>
          <Descriptions.Item label={t('field.due_date')}>
            {inv.due_date ? fmtDateNode(inv.due_date) : '—'}
          </Descriptions.Item>
          <Descriptions.Item label={t('field.tax_number')}>
            {inv.tax_number ? <MonoId>{inv.tax_number}</MonoId> : '—'}
          </Descriptions.Item>
          <Descriptions.Item label={t('field.subtotal')}>
            {fmtAmountNode(inv.subtotal, inv.currency)}
          </Descriptions.Item>
          <Descriptions.Item label={t('field.tax_amount')}>
            {fmtAmountNode(inv.tax_amount, inv.currency)}
          </Descriptions.Item>
          <Descriptions.Item label={t('field.total_amount')}>
            <span style={{ fontWeight: 600 }}>{fmtAmountNode(inv.total_amount, inv.currency)}</span>
          </Descriptions.Item>
          {inv.notes && (
            <Descriptions.Item label={t('field.notes')} span={3}>
              {inv.notes}
            </Descriptions.Item>
          )}
        </Descriptions>
      </Card>

      {((inv.linked_pos && inv.linked_pos.length > 0) ||
        (inv.linked_payments && inv.linked_payments.length > 0)) && (
        <Card size="small" title={t('invoice.linked_records', '关联订单与付款核销')}>
          <Row gutter={[16, 12]}>
            <Col xs={24} md={12}>
              <Typography.Text type="secondary" style={{ fontSize: 12, display: 'block', marginBottom: 6 }}>
                {t('nav.purchase_orders')}
              </Typography.Text>
              {inv.linked_pos && inv.linked_pos.length > 0 ? (
                <Space direction="vertical" size={6} style={{ width: '100%' }}>
                  {inv.linked_pos.map((po) => (
                    <Space key={po.id} size={8} wrap>
                      <ResourcePreviewLink type="po" id={po.id} label={po.po_number} />
                      <StatusTag status={po.status} domain="po" variant="dot" />
                      <span>{fmtAmountNode(po.total_amount, po.currency)}</span>
                    </Space>
                  ))}
                </Space>
              ) : (
                <Typography.Text type="secondary">—</Typography.Text>
              )}
            </Col>
            <Col xs={24} md={12}>
              <Typography.Text type="secondary" style={{ fontSize: 12, display: 'block', marginBottom: 6 }}>
                {t('nav.payments')}
              </Typography.Text>
              {inv.linked_payments && inv.linked_payments.length > 0 ? (
                <Space direction="vertical" size={6} style={{ width: '100%' }}>
                  {inv.linked_payments.map((pay) => (
                    <Space key={pay.id} size={8} wrap>
                      <MonoId>{pay.payment_number}</MonoId>
                      <StatusTag status={pay.status} variant="dot" />
                      <span>{fmtAmountNode(pay.amount, pay.currency)}</span>
                      {pay.payment_date && (
                        <Typography.Text type="secondary" style={{ fontSize: 12 }}>
                          {fmtDateNode(pay.payment_date)}
                        </Typography.Text>
                      )}
                    </Space>
                  ))}
                </Space>
              ) : (
                <Typography.Text type="secondary">—</Typography.Text>
              )}
            </Col>
          </Row>
        </Card>
      )}

      <Modal
        open={editing}
        title={t('invoice.edit_invoice')}
        onCancel={() => setEditing(false)}
        onOk={saveEdit}
        confirmLoading={saving}
        destroyOnHidden
      >
        <Form layout="vertical">
          <Form.Item label={t('field.invoice_date')}>
            <DatePicker
              style={{ width: '100%' }}
              value={draftDate}
              onChange={(d) => setDraftDate(d)}
            />
          </Form.Item>
          <Form.Item label={t('field.invoice_number')}>
            <Input value={draftNumber} onChange={(e) => setDraftNumber(e.target.value)} />
          </Form.Item>
          <Typography.Text type="secondary" style={{ fontSize: 12 }}>
            {t('invoice.invoice_fixed_hint')}
          </Typography.Text>
        </Form>
      </Modal>

      <Card
        title={t('invoice.attachments')}
        extra={
          canManageInvoice && (
            <Upload
              showUploadList={false}
              accept=".pdf,.xml,.ofd,image/*"
              beforeUpload={(file) => {
                void handleAddAttachment(file)
                return false
              }}
            >
              <Button size="small" icon={<UploadOutlined />} loading={uploadingAttachment}>
                {t('invoice.add_attachment')}
              </Button>
            </Upload>
          )
        }
      >
        {inv.attachments && inv.attachments.length > 0 ? (
          <Row gutter={[12, 12]}>
            {inv.attachments.map((a) => (
              <Col key={a.document_id} xs={24} md={12} lg={8}>
                <Card size="small" type="inner">
                  <Space direction="vertical" style={{ width: '100%' }}>
                    <Typography.Text strong ellipsis={{ tooltip: a.original_filename }}>
                      {a.original_filename}
                    </Typography.Text>
                    <Typography.Text type="secondary" style={{ fontSize: 12 }}>
                      {a.content_type} · {(a.file_size / 1024).toFixed(1)} KB · {a.role}
                    </Typography.Text>
                    <Space wrap size={6}>
                      <Button
                        size="small"
                        icon={<EyeOutlined />}
                        onClick={() => setPreviewDoc(a)}
                      >
                        {t('common.preview')}
                      </Button>
                      <Button
                        size="small"
                        icon={<DownloadOutlined />}
                        onClick={() => downloadAttachment(a.document_id, a.original_filename)}
                      >
                        {t('common.download')}
                      </Button>
                      {canManageInvoice && (
                        <Upload
                          showUploadList={false}
                          accept=".pdf,.xml,.ofd,image/*"
                          beforeUpload={(file) => {
                            void handleReplaceAttachment(a.document_id, file)
                            return false
                          }}
                        >
                          <Button
                            size="small"
                            icon={<SwapOutlined />}
                            loading={replacingDocId === a.document_id}
                          >
                            {t('invoice.replace_attachment')}
                          </Button>
                        </Upload>
                      )}
                      {canManageInvoice && (inv.attachments?.length ?? 0) > 1 && (
                        <Popconfirm
                          title={t('invoice.confirm_delete_attachment')}
                          onConfirm={() => void handleDeleteAttachment(a.document_id)}
                        >
                          <Button size="small" danger icon={<DeleteOutlined />}>
                            {t('button.delete')}
                          </Button>
                        </Popconfirm>
                      )}
                    </Space>
                  </Space>
                </Card>
              </Col>
            ))}
          </Row>
        ) : (
          <Typography.Text type="secondary">{t('message.no_data')}</Typography.Text>
        )}
      </Card>

      <Card
        title={t('invoice.line_items', '发票明细')}
        extra={
          canManageInvoice &&
          !inv.is_fully_matched &&
          poItems.length > 0 && (
            <Button size="small" loading={autoMatching} onClick={() => void handleAutoMatchAll()}>
              {t('invoice.auto_match_btn', '一键智能匹配')}
            </Button>
          )
        }
      >
        <Table
          rowKey="id"
          dataSource={inv.lines}
          pagination={false}
          size="small"
          columns={[
            { title: t('field.line_no'), dataIndex: 'line_no', width: 50 },
            { title: t('field.item_name'), dataIndex: 'item_name', ellipsis: true },
            { title: t('field.qty'), dataIndex: 'qty', align: 'right', width: 70, render: (v: string) => fmtQtyNode(v) },
            { title: t('field.unit_price'), dataIndex: 'unit_price', align: 'right', width: 110, render: (v: string) => fmtAmountNode(v, inv.currency) },
            { title: t('field.subtotal'), dataIndex: 'subtotal', align: 'right', width: 110, render: (v: string) => fmtAmountNode(v, inv.currency) },
            { title: t('field.tax_amount'), dataIndex: 'tax_amount', align: 'right', width: 100, render: (v: string) => fmtAmountNode(v, inv.currency) },
            {
              title: t('invoice.po_item_match', 'PO 匹配'),
              width: 300,
              render: (_: unknown, r) => {
                const matchedPi = r.po_item_id ? poItems.find((pi) => pi.id === r.po_item_id) : null
                return (
                  <Space direction="vertical" size={4} style={{ width: '100%' }}>
                    <Select
                      size="small"
                      showSearch
                      allowClear
                      optionFilterProp="label"
                      style={{ width: '100%' }}
                      value={r.po_item_id}
                      onChange={(v) => handleMatch(r.id, v ?? null)}
                      options={poItemOptions}
                      placeholder={t('invoice.select_po_item')}
                      popupMatchSelectWidth={false}
                    />
                    {matchedPi?.po_id && (
                      <ResourcePreviewLink
                        type="po"
                        id={matchedPi.po_id}
                        label={matchedPi.po_number}
                      />
                    )}
                  </Space>
                )
              },
            },
          ]}
        />
      </Card>

      <DocumentPreview
        open={previewDoc !== null}
        documentId={previewDoc?.document_id}
        title={previewDoc?.original_filename || ''}
        contentType={previewDoc?.content_type}
        onClose={() => setPreviewDoc(null)}
      />
    </Space>
  )
}
