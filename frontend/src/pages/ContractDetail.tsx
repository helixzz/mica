import {
  ClockCircleOutlined,
  DeleteOutlined,
  DownloadOutlined,
  EditOutlined,
  EyeOutlined,
  InboxOutlined,
  PlusOutlined,
  RedoOutlined,
  RobotOutlined,
  StopOutlined,
  UploadOutlined,
} from '@ant-design/icons'
import {
  Badge,
  Button,
  Card,
  Col,
  Descriptions,
  Drawer,
  Dropdown,
  Empty,
  Modal,
  Result,
  Row,
  Space,
  Table,
  Tabs,
  Tag,
  Typography,
  Upload,
  message,
} from 'antd'
import { useCallback, useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useNavigate, useParams } from 'react-router-dom'

import {
  api,
  type Contract,
  type ContractAttachment,
  type ContractVersion,
  type InvoiceListRow,
  type PaymentRecord,
  type Shipment,
} from '@/api'
import { extractError } from '@/api/client'
import { useAuth } from '@/auth/useAuth'
import { AmendRecurringModal, RenewContractModal } from '@/components/Contract/AmendAndRenewModals'
import { MonthlyBillsWorkbench } from '@/components/Contract/MonthlyBillsWorkbench'
import { ContractFormModal } from '@/components/ContractFormModal'
import { DeliveryPlanModal } from '@/components/DeliveryPlanModal'
import { DocumentPreview } from '@/components/DocumentPreview'
import { PaymentScheduleTab } from '@/components/PaymentScheduleTab'
import { ResourcePreviewLink } from '@/components/ResourcePreview'
import { StatusTag } from '@/components/ui/StatusTag'
import { ShipmentActions } from '@/components/ShipmentActions'
import { ActivityTimeline } from '@/components/ActivityTimeline'
import { fmtAmount, fmtAmountNode } from '@/utils/format'
import { MonoId } from '@/components/ui/Mono'

export function ContractDetailPage() {
  const { t } = useTranslation()
  const { id } = useParams<{ id: string }>()
  const navigate = useNavigate()
  const user = useAuth((s) => s.user)
  const [contract, setContract] = useState<Contract | null>(null)
  const [loadError, setLoadError] = useState<string | null>(null)
  const [attachments, setAttachments] = useState<ContractAttachment[]>([])
  const [uploading, setUploading] = useState(false)
  const [versions, setVersions] = useState<ContractVersion[]>([])
  const [contractPayments, setContractPayments] = useState<PaymentRecord[]>([])
  const [contractInvoices, setContractInvoices] = useState<InvoiceListRow[]>([])
  const [shipments, setShipments] = useState<Shipment[]>([])
  const [deliveryPlans, setDeliveryPlans] = useState<any[]>([])
  const [editOpen, setEditOpen] = useState(false)
  const [deliveryPlanOpen, setDeliveryPlanOpen] = useState(false)
  const [renewOpen, setRenewOpen] = useState(false)
  const [ocrViewer, setOcrViewer] = useState<{
    open: boolean
    loading: boolean
    docId: string | null
    filename: string
    text: string
  }>({ open: false, loading: false, docId: null, filename: '', text: '' })
  const [versionDrawer, setVersionDrawer] = useState<{
    open: boolean
    version: ContractVersion | null
  }>({ open: false, version: null })
  const [previewOpen, setPreviewOpen] = useState(false)
  const [extractingId, setExtractingId] = useState<string | null>(null)
  const [editFormOpen, setEditFormOpen] = useState(false)
  const [extractedData, setExtractedData] = useState<Record<string, unknown> | null>(null)
  const [previewUrl, setPreviewUrl] = useState('')
  const [previewTitle, setPreviewTitle] = useState('')

  const openPreview = async (document_id: string, filename: string) => {
    try {
      const { download_url } = await api.getDocumentDownloadUrl(document_id)
      setPreviewUrl(download_url)
      setPreviewTitle(filename)
      setPreviewOpen(true)
    } catch (e) {
      void message.error(extractError(e).detail)
    }
  }

  const handleExtractContract = async (documentId: string) => {
    setExtractingId(documentId)
    try {
      const result = await api.extractContract(documentId)
      if (result.error) {
        void message.error(t('contract.extract_failed'))
        return
      }
      setExtractedData(result as unknown as Record<string, unknown>)
      setEditFormOpen(true)
    } catch (e) {
      void message.error(extractError(e).detail)
    } finally {
      setExtractingId(null)
    }
  }

  const canWrite = Boolean(
    user && ['admin', 'procurement_mgr', 'it_buyer'].includes(user.role),
  )
  const canEditSchedule = Boolean(
    user && ['admin', 'procurement_mgr', 'finance_auditor', 'it_buyer'].includes(user.role),
  )
  const canDelete = Boolean(user && ['admin', 'procurement_mgr', 'it_buyer'].includes(user.role))
  const canTransition = Boolean(
    user && ['admin', 'procurement_mgr', 'it_buyer'].includes(user.role),
  )

  const [amendOpen, setAmendOpen] = useState(false)
  const [renewRecOpen, setRenewRecOpen] = useState(false)
  const [generatingBills, setGeneratingBills] = useState(false)

  const isExpiredOrExpiring = (() => {
    if (!contract) return false
    if (contract.status === 'expired') return true
    if (contract.status === 'active' && contract.expiry_date) {
      const expiry = new Date(contract.expiry_date)
      const thirtyDaysFromNow = new Date()
      thirtyDaysFromNow.setDate(thirtyDaysFromNow.getDate() + 30)
      return expiry <= thirtyDaysFromNow
    }
    return false
  })()

  const load = useCallback(async () => {
    if (!id) return
    setLoadError(null)
    try {
      const fetched = await api.getContract(id)
      setContract(fetched)
    } catch (e) {
      setContract(null)
      setLoadError(extractError(e).detail || t('error.load_failed'))
    }
    try {
      const att = await api.listContractAttachments(id)
      setAttachments(att)
    } catch {
      setAttachments([])
    }
    try {
      const dp = await api.listDeliveryPlans({ contract_id: id })
      setDeliveryPlans(dp)
    } catch {
      setDeliveryPlans([])
    }
  }, [id])

  useEffect(() => {
    void load()
    if (id) {
      void api.listContractVersions(id).then(setVersions).catch(() => setVersions([]))
      void api.listPayments(undefined, id).then(setContractPayments).catch(() => setContractPayments([]))
      void api.listInvoices(undefined, id).then(setContractInvoices).catch(() => setContractInvoices([]))
    }
  }, [load, id])

  const reloadShipments = useCallback(() => {
    if (!id) {
      setShipments([])
      return
    }
    void api
      .listShipments({ contract_id: id })
      .then(setShipments)
      .catch(() => setShipments([]))
  }, [id])

  useEffect(() => {
    if (!contract || !id) {
      setShipments([])
      return
    }
    reloadShipments()
  }, [contract, id, reloadShipments])

  const openOcrViewer = async (doc: ContractAttachment) => {
    if (!id) return
    setOcrViewer({
      open: true,
      loading: true,
      docId: doc.document_id,
      filename: doc.original_filename,
      text: '',
    })
    try {
      const data = await api.getContractAttachmentOcr(id, doc.document_id)
      setOcrViewer((s) => ({ ...s, loading: false, text: data.ocr_text || '' }))
    } catch (e) {
      setOcrViewer((s) => ({ ...s, loading: false, text: '' }))
      void message.error(extractError(e).detail)
    }
  }

  const handleUpload = async (file: File) => {
    if (!id) return false
    setUploading(true)
    try {
      const doc = await api.uploadDocument(file, 'contract')
      const res = await api.attachContractDocument(id, doc.id, true)
      if (res.ocr_chars > 0) {
        void message.success(t('contract.attachment_uploaded_ocr', { chars: res.ocr_chars }))
      } else {
        void message.success(t('contract.attachment_uploaded'))
      }
      void load()
    } catch (e) {
      void message.error(extractError(e).detail)
    } finally {
      setUploading(false)
    }
    return false
  }

  const download = async (document_id: string, filename: string) => {
    try {
      const { download_url } = await api.getDocumentDownloadUrl(document_id)
      const a = document.createElement('a')
      a.href = download_url
      a.download = filename
      a.target = '_blank'
      document.body.appendChild(a)
      a.click()
      document.body.removeChild(a)
    } catch (e) {
      void message.error(extractError(e).detail)
    }
  }

  const handleDeleteContract = () => {
    if (!contract) return
    Modal.confirm({
      title: t('contract.confirm_delete_title', { number: contract.contract_number }),
      content: t('contract.confirm_delete_body'),
      okText: t('button.delete'),
      okType: 'danger',
      cancelText: t('button.cancel'),
      onOk: async () => {
        try {
          await api.deleteContract(contract.id)
          void message.success(t('message.deleted'))
          navigate('/contracts')
        } catch (e) {
          void message.error(extractError(e).detail)
        }
      },
    })
  }

  const handleStatusChange = (next: 'superseded' | 'terminated' | 'expired') => {
    if (!contract) return
    Modal.confirm({
      title: t('contract.confirm_status_title', { status: t(`status.${next}` as 'status.active') }),
      content: t('contract.confirm_status_body'),
      okText: t('button.confirm'),
      cancelText: t('button.cancel'),
      onOk: async () => {
        try {
          const updated = await api.updateContractStatus(contract.id, next)
          setContract(updated)
          void message.success(t('contract.status_changed_ok'))
        } catch (e) {
          void message.error(extractError(e).detail)
        }
      },
    })
  }

  if (loadError) {
    return (
      <Result
        status="warning"
        title={loadError}
        extra={<Button onClick={() => navigate('/contracts')}>{t('button.back')}</Button>}
      />
    )
  }

  if (!contract) return <div>{t('message.loading')}</div>

  const isRecurring = contract.contract_type === 'recurring_service'

  const handleGenerateBills = async () => {
    setGeneratingBills(true)
    try {
      const created = await api.generateRecurringBills(contract.id)
      void message.success(t('recurring.bills_generated', { count: created.length }))
      void load()
    } catch (e) {
      void message.error(extractError(e).detail || t('error.unexpected'))
    } finally {
      setGeneratingBills(false)
    }
  }

  const recurringBillsTab = {
    key: 'monthly_bills',
    label: t('recurring.tab_monthly_bills'),
    children: (
      <Space direction="vertical" size="middle" style={{ width: '100%' }}>
        {canWrite && (
          <div style={{ display: 'flex', justifyContent: 'flex-end' }}>
            <Button size="small" loading={generatingBills} onClick={() => void handleGenerateBills()}>
              {t('recurring.btn_generate_bills')}
            </Button>
          </div>
        )}
        <MonthlyBillsWorkbench contractId={contract.id} />
      </Space>
    ),
  }

  const baseTabItems: { key: string; label: React.ReactNode; children: React.ReactNode }[] = [
    ...(isRecurring ? [recurringBillsTab] : []),
    {
      key: 'info',
      label: isRecurring ? t('recurring.tab_contract_rules') : t('contract.basic_info'),
      children: (
        <Space direction="vertical" size="large" style={{ width: '100%' }}>
          <Card
            title={isRecurring ? t('recurring.sec_basic') : t('contract.linked_po')}
          >
            <Space direction="vertical" size="middle" style={{ width: '100%' }}>
              <Descriptions bordered size="small" column={isRecurring ? 2 : 1}>
                <Descriptions.Item label={t('field.supplier')}>
                  {contract.supplier_id ? (
                    <ResourcePreviewLink
                      type="supplier"
                      id={contract.supplier_id}
                      label={contract.supplier_name || contract.supplier_id.slice(0, 8)}
                      mono={false}
                    />
                  ) : (
                    contract.supplier_name || '-'
                  )}
                </Descriptions.Item>
                <Descriptions.Item label={t('contract.company_label')}>
                  {contract.company_name || '-'}
                </Descriptions.Item>
                {isRecurring && (
                  <>
                    <Descriptions.Item label={t('pr.cost_center_label')}>
                      {contract.cost_center_name || '-'}
                    </Descriptions.Item>
                    <Descriptions.Item label={t('recurring.owner_label')}>
                      {contract.owner_name || '-'}
                    </Descriptions.Item>
                    <Descriptions.Item label={t('recurring.billing_mode')}>
                      {contract.billing_mode === 'fixed'
                        ? t('recurring.mode_fixed')
                        : t('recurring.mode_usage')}
                      {contract.auto_confirm_fixed ? ` · ${t('recurring.auto_confirm_fixed')}` : ''}
                    </Descriptions.Item>
                    <Descriptions.Item label={t('recurring.monthly_budget_cap')}>
                      {contract.monthly_budget_cap
                        ? fmtAmountNode(contract.monthly_budget_cap, contract.currency)
                        : '-'}
                    </Descriptions.Item>
                  </>
                )}
              </Descriptions>
              {!isRecurring && (
                <Table
                  rowKey="id"
                  pagination={false}
                  size="small"
                  dataSource={contract.linked_pos ?? []}
                  locale={{ emptyText: t('message.no_data') }}
                  columns={[
                    {
                      title: t('field.po_number'),
                      dataIndex: 'po_number',
                      render: (value: string, row: NonNullable<Contract['linked_pos']>[number]) => (
                        <ResourcePreviewLink type="po" id={row.id} label={value} />
                      ),
                    },
                    {
                      title: t('field.po_status'),
                      dataIndex: 'status',
                      render: (value: string) => (
                        <StatusTag status={value} domain="po" variant="dot" />
                      ),
                    },
                    {
                      title: t('field.total_amount'),
                      align: 'right',
                      render: (_: unknown, row: NonNullable<Contract['linked_pos']>[number]) =>
                        fmtAmountNode(row.total_amount, row.currency),
                    },
                  ]}
                />
              )}
            </Space>
          </Card>

          <Card>
            <Descriptions bordered size="small" column={{ xs: 1, sm: 1, md: 2 }}>
              <Descriptions.Item label={t('field.title')}>{contract.title}</Descriptions.Item>
              <Descriptions.Item label={t('field.total_amount')}>
                {fmtAmount(contract.total_amount, contract.currency)}
              </Descriptions.Item>
              <Descriptions.Item label={t('field.signed_date')}>
                {contract.signed_date || '-'}
              </Descriptions.Item>
              <Descriptions.Item label={t('field.effective_date')}>
                {contract.effective_date || '-'}
              </Descriptions.Item>
              <Descriptions.Item label={t('field.expiry_date')}>
                {contract.expiry_date || '-'}
              </Descriptions.Item>
              <Descriptions.Item label={t('contract.version')}>v{contract.current_version}</Descriptions.Item>
              {contract.notes && (
                <Descriptions.Item label={t('field.notes')} span={2}>
                  {contract.notes}
                </Descriptions.Item>
              )}
            </Descriptions>
          </Card>

          <Card
            title={t('contract.scan_archive')}
            extra={
              // Uploading edits the contract's dossier; the API restricts that to
              // procurement roles, so do not offer it to everyone.
              canWrite ? (
                <Upload
                  accept=".pdf,.ofd,.xml,.jpg,.jpeg,.png,.tiff,.gif,.webp,.bmp,.xlsx,.xls,.docx,.doc,.csv,.txt,.zip"
                  beforeUpload={handleUpload}
                  showUploadList={false}
                  maxCount={1}
                >
                  <Button type="primary" icon={<UploadOutlined />} loading={uploading}>{t('contract.upload_scan')}
                  </Button>
                </Upload>
              ) : null
            }
          >
            {attachments.length > 0 ? (
              <Row gutter={[12, 12]}>
                {attachments.map((a) => (
                  <Col key={a.document_id} xs={24} md={12} lg={8}>
                    <Card size="small" type="inner">
                      <Space direction="vertical" style={{ width: '100%' }}>
                        <Typography.Text strong>{a.original_filename}</Typography.Text>
                        <Typography.Text type="secondary" style={{ fontSize: 12 }}>
                          {a.content_type} · {(a.file_size / 1024).toFixed(1)} KB
                        </Typography.Text>
                        <Space>
                          <Tag color={a.has_ocr ? 'success' : 'default'}>
                            OCR {a.has_ocr ? `${a.ocr_chars} chars` : '-'}
                          </Tag>
                          <Tag>{a.role}</Tag>
                        </Space>
                        <Space wrap size={6} style={{ width: '100%' }}>
                          <Button
                            size="small"
                            icon={<EyeOutlined />}
                            onClick={() => openPreview(a.document_id, a.original_filename)}
                          >
                            {t('common.preview')}
                          </Button>
                          <Button
                            size="small"
                            icon={<DownloadOutlined />}
                            onClick={() => download(a.document_id, a.original_filename)}
                          >
                            {t('common.download')}
                          </Button>
                          {canWrite && (
                            <Button
                              size="small"
                              icon={<RobotOutlined />}
                              onClick={() => handleExtractContract(a.document_id)}
                              loading={extractingId === a.document_id}
                            >
                              {t('contract.extract_create')}
                            </Button>
                          )}
                          {canWrite && (
                            <Button
                              size="small"
                              danger
                              icon={<DeleteOutlined />}
                              onClick={() => {
                                Modal.confirm({
                                  title: t('contract.confirm_delete_doc_title'),
                                  content: t('contract.confirm_delete_doc_body', {
                                    name: a.original_filename,
                                  }),
                                  okText: t('button.delete'),
                                  okType: 'danger',
                                  cancelText: t('button.cancel'),
                                  onOk: async () => {
                                    try {
                                      await api.deleteContractDocument(id!, a.document_id)
                                      void message.success(t('common.deleted'))
                                      load()
                                    } catch (e) {
                                      void message.error(extractError(e).detail)
                                    }
                                  },
                                })
                              }}
                            >
                              {t('button.delete')}
                            </Button>
                          )}
                        </Space>
                      </Space>
                    </Card>
                  </Col>
                ))}
              </Row>
            ) : (
              <Typography.Text type="secondary">
                {t('contract.upload_hint')}
              </Typography.Text>
            )}
          </Card>
        </Space>
      ),
    },
    {
      key: 'delivery-plan',
      label: t('delivery_plan.title'),
      children: (
        <Card>
          {canWrite && (
            <div style={{ marginBottom: 12, textAlign: 'right' }}>
              <Button type="primary" icon={<PlusOutlined />} onClick={() => setDeliveryPlanOpen(true)}>
                {t('delivery_plan.new_plan')}
              </Button>
            </div>
          )}
          <Table
            rowKey="id"
            dataSource={deliveryPlans}
            pagination={false}
            columns={[
              { title: t('delivery_plan.planned_date'), dataIndex: 'planned_date', render: (v: string) => new Date(v).toLocaleDateString() },
              {
                title: t('nav.items'),
                dataIndex: 'item_name',
                render: (v: string, r: { item_id?: string | null }) =>
                  r.item_id ? (
                    <ResourcePreviewLink type="item" id={r.item_id} label={v} mono={false} />
                  ) : (
                    v
                  ),
              },
              { title: t('delivery_plan.plan_name'), dataIndex: 'plan_name' },
              { title: t('delivery_plan.planned_qty'), dataIndex: 'planned_qty', align: 'right' },
              { title: t('delivery_plan.actual_qty'), dataIndex: 'actual_qty', align: 'right' },
              { title: t('delivery_plan.status'), dataIndex: 'status', render: (s: string) => <StatusTag status={s} variant="dot" /> },
            ]}
          />
        </Card>
      ),
    },
    {
      key: 'schedule',
      label: (
        <Space>
          <ClockCircleOutlined />
          {t('contract.payment_schedule')}
        </Space>
      ),
      children: (
        <PaymentScheduleTab
          contractId={id!}
          currency={contract.currency}
          canWrite={canEditSchedule}
        />
      ),
    },
    {
      key: 'payments-invoices',
      label: `${t('contract.payments_and_invoices', '付款与发票')} (${contractPayments.length}/${contractInvoices.length})`,
      children: (
        <Space direction="vertical" size="middle" style={{ width: '100%' }}>
          <Card size="small" title={`${t('nav.payments')} (${contractPayments.length})`}>
            <Table<PaymentRecord>
              rowKey="id"
              size="small"
              pagination={false}
              dataSource={contractPayments}
              locale={{ emptyText: t('message.no_data') }}
              columns={[
                { title: t('field.payment_number'), dataIndex: 'payment_number', render: (v: string) => <MonoId>{v}</MonoId> },
                { title: t('field.amount'), align: 'right', render: (_, r) => fmtAmountNode(r.amount, r.currency) },
                { title: t('field.status'), dataIndex: 'status', render: (s: string) => <StatusTag status={s} variant="dot" /> },
                { title: t('field.payment_date'), dataIndex: 'payment_date', render: (v: string | null) => (v ? v.slice(0, 10) : '—') },
                {
                  title: t('pay.invoice_timing'),
                  render: (_, r) =>
                    r.invoice_id ? (
                      <ResourcePreviewLink type="invoice" id={r.invoice_id} label={t('pay.invoice_settled')} mono={false}>
                        <StatusTag state="success">{t('pay.invoice_settled')}</StatusTag>
                      </ResourcePreviewLink>
                    ) : (
                      <Typography.Text type="secondary">—</Typography.Text>
                    ),
                },
              ]}
            />
          </Card>
          <Card size="small" title={`${t('nav.invoices')} (${contractInvoices.length})`}>
            <Table<InvoiceListRow>
              rowKey="id"
              size="small"
              pagination={false}
              dataSource={contractInvoices}
              locale={{ emptyText: t('message.no_data') }}
              columns={[
                {
                  title: t('field.internal_number'),
                  dataIndex: 'internal_number',
                  render: (v: string, r) => <ResourcePreviewLink type="invoice" id={r.id} label={v} />,
                },
                { title: t('field.invoice_number'), dataIndex: 'invoice_number', render: (v: string) => <MonoId>{v}</MonoId> },
                { title: t('field.invoice_date'), dataIndex: 'invoice_date' },
                { title: t('field.total_amount'), align: 'right', render: (_, r) => fmtAmountNode(r.total_amount, r.currency) },
                { title: t('field.status'), dataIndex: 'status', render: (s: string) => <StatusTag status={s} variant="dot" /> },
              ]}
            />
          </Card>
        </Space>
      ),
    },
    {
      key: 'shipments',
      label: (
        <Space>
          <InboxOutlined />
          {t('contract.shipments_tab')}
          {shipments.length > 0 && <Tag>{shipments.length}</Tag>}
        </Space>
      ),
      children: (
          <Card
            title={t('contract.shipments_title')}
            extra={
              <Space wrap>
                {(contract.linked_pos ?? []).map((po) => (
                  <Button
                    key={po.id}
                    size="small"
                    icon={<EyeOutlined />}
                    onClick={() => navigate(`/purchase-orders/${po.id}`)}
                  >
                    {t('contract.manage_in_po')} · {po.po_number}
                  </Button>
                ))}
              </Space>
            }
          >
          {shipments.length === 0 ? (
            <Empty description={t('contract.no_shipments_hint')} />
          ) : (
            <Table<Shipment>
              rowKey="id"
              dataSource={shipments}
              pagination={false}
              size="small"
              columns={[
                {
                  title: t('field.shipment_number'),
                  dataIndex: 'shipment_number',
                  render: (v: string) => <MonoId>{v}</MonoId>,
                },
                { title: t('field.status'), dataIndex: 'status',
                  render: (s: string) => <StatusTag status={s} variant="dot" /> },
                { title: t('field.carrier'), dataIndex: 'carrier',
                  render: (v: string | null) => v || '-' },
                { title: t('field.tracking_number'), dataIndex: 'tracking_number',
                  render: (v: string | null) => v ? <MonoId>{v}</MonoId> : '-' },
                { title: t('field.expected_date'), dataIndex: 'expected_date',
                  render: (v: string | null) => v || '-' },
                { title: t('field.actual_date'), dataIndex: 'actual_date',
                  render: (v: string | null) => v || '-' },
                ...(canWrite
                  ? [
                      {
                        title: t('common.actions'),
                        width: 140,
                        render: (_: unknown, r: Shipment) => (
                          <ShipmentActions shipment={r} onChanged={reloadShipments} />
                        ),
                      },
                    ]
                  : []),
              ]}
            />
          )}
        </Card>
      ),
    },
    {
      key: 'versions',
      label: (
        <Space>
          {t('contract.version_history')}
          {versions.length > 0 && <Tag>{versions.length}</Tag>}
        </Space>
      ),
      children: (
        <Table<ContractVersion>
          rowKey="id"
          dataSource={versions}
          pagination={false}
          size="small"
          locale={{ emptyText: t('contract.no_previous_versions') }}
          onRow={(record) => ({
            onClick: () => setVersionDrawer({ open: true, version: record }),
            style: { cursor: 'pointer' },
          })}
          columns={[
            { title: t('contract.version_col'), dataIndex: 'version_number', width: 80, render: (v: number) => <StatusTag state="info">v{v}</StatusTag> },
            { title: t('contract.change_type_col'), dataIndex: 'change_type', width: 120, render: (v: string) => <StatusTag state="neutral">{v}</StatusTag> },
            { title: t('field.title'), render: (_: unknown, r: ContractVersion) => (r.snapshot_json as Record<string, unknown>)?.title as string || '-' },
             { title: t('field.total_amount'), render: (_: unknown, r: ContractVersion) => fmtAmountNode((r.snapshot_json as Record<string, unknown>)?.total_amount as string, contract.currency), align: 'right' as const },
            { title: t('contract.change_summary'), dataIndex: 'change_summary', render: (v: string | null) => v || '-' },
            { title: t('contract.version_created'), dataIndex: 'created_at', render: (v: string) => new Date(v).toLocaleString() },
          ]}
        />
      ),
    },
    {
      key: 'activity',
      label: t('activity.title'),
      children: <ActivityTimeline resourceType="contract" resourceId={contract.id} />,
    },
  ]

  const tabItems = isRecurring
    ? baseTabItems.filter((item) => !['delivery-plan', 'shipments', 'schedule'].includes(item.key))
    : baseTabItems

  return (
    <Space direction="vertical" size="large" style={{ width: '100%' }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 12 }}>
        <div>
          <Space align="center">
            <Typography.Title level={3} style={{ margin: 0 }}>
              <MonoId>{contract.contract_number}</MonoId>
            </Typography.Title>
            <StatusTag status={contract.status} />
            <Badge
              count={`v${contract.current_version}`}
              style={{ backgroundColor: 'var(--color-primary-500)' }}
              title={t('contract.current_version_label')}
            />
          </Space>
          {isRecurring && (
            <Typography.Text type="secondary" style={{ display: 'block', fontSize: 13, marginTop: 4 }}>
              {[
                contract.service_category
                  ? t(`recurring.cat_${contract.service_category}` as 'recurring.cat_idc')
                  : null,
                contract.billing_mode === 'fixed'
                  ? t('recurring.mode_fixed')
                  : t('recurring.mode_usage'),
                contract.owner_name ? `${t('recurring.owner_label')} ${contract.owner_name}` : null,
              ]
                .filter(Boolean)
                .join(' · ')}
            </Typography.Text>
          )}
        </div>
        <Space wrap>
          {canWrite && isRecurring && contract.status === 'active' && (
            <>
              <Button type="primary" onClick={() => setAmendOpen(true)}>
                {t('recurring.btn_amend')}
              </Button>
              <Button icon={<RedoOutlined />} onClick={() => setRenewRecOpen(true)}>
                {t('contract.renew_btn')}
              </Button>
            </>
          )}
          {canWrite && contract.status === 'active' && (
            <Button icon={<EditOutlined />} onClick={() => setEditOpen(true)}>
              {t('button.edit')}
            </Button>
          )}
          {canWrite && !isRecurring && isExpiredOrExpiring && (
            <Button icon={<RedoOutlined />} onClick={() => setRenewOpen(true)}>
              {t('contract.renew_btn')}
            </Button>
          )}
          {canTransition && contract.status === 'active' && (
            <Dropdown
              menu={{
                items: [
                  {
                    key: 'terminated',
                    label: t('contract.transition_to_terminated'),
                  },
                  {
                    key: 'superseded',
                    label: t('contract.transition_to_superseded'),
                  },
                  {
                    key: 'expired',
                    label: t('contract.transition_to_expired'),
                  },
                ],
                onClick: ({ key }) =>
                  handleStatusChange(key as 'superseded' | 'terminated' | 'expired'),
              }}
              trigger={['click']}
            >
              <Button icon={<StopOutlined />}>{t('contract.change_status')}</Button>
            </Dropdown>
          )}
          {canDelete && (
            <Button danger icon={<DeleteOutlined />} onClick={handleDeleteContract}>
              {t('button.delete')}
            </Button>
          )}
          <Button onClick={() => navigate('/contracts')}>{t('button.back')}</Button>
        </Space>
      </div>

      <Tabs items={tabItems} defaultActiveKey="info" />

      <ContractFormModal
        open={editOpen}
        mode="edit"
        contract={contract}
        onClose={() => setEditOpen(false)}
        onSaved={(saved) => {
          setContract(saved)
          setEditOpen(false)
        }}
      />
      <ContractFormModal
        open={editFormOpen}
        mode="create"
        initialValues={extractedData || undefined}
        onClose={() => { setEditFormOpen(false); setExtractedData(null) }}
        onSaved={(saved) => {
          setContract(saved)
          setEditFormOpen(false)
          setExtractedData(null)
          void load()
        }}
      />
      <ContractFormModal
        open={renewOpen}
        mode="create"
        poId={contract.po_id ?? undefined}
        initialValues={{
          title: contract.title,
          total_amount: contract.total_amount,
          notes: contract.notes,
          supplier_name: contract.supplier_name,
        }}
        onClose={() => setRenewOpen(false)}
        onSaved={(saved) => {
          setRenewOpen(false)
          void message.success(t('contract.renew_ok'))
          if (saved?.id) navigate(`/contracts/${saved.id}`)
        }}
      />

      <Modal
        title={t('contract.ocr_viewer_title', { name: ocrViewer.filename })}
        open={ocrViewer.open}
        onCancel={() => setOcrViewer((s) => ({ ...s, open: false }))}
        footer={[
          <Button key="close" onClick={() => setOcrViewer((s) => ({ ...s, open: false }))}>
            {t('button.close')}
          </Button>,
        ]}
        width={800}
      >
        {ocrViewer.loading ? (
          <Typography.Text type="secondary">{t('message.loading')}</Typography.Text>
        ) : ocrViewer.text ? (
          <div
            style={{
              maxHeight: '60vh',
              overflow: 'auto',
              background: 'var(--color-bg-subtle)',
              border: '1px solid var(--color-border-default)',
              borderRadius: 'var(--radius-md)',
              padding: 12,
              whiteSpace: 'pre-wrap',
              fontFamily: "'JetBrains Mono', Menlo, monospace",
              fontSize: 13,
              lineHeight: 1.55,
            }}
          >
            {ocrViewer.text}
          </div>
        ) : (
          <Empty description={t('contract.ocr_empty')} />
        )}
        <Typography.Text
          type="secondary"
          style={{ display: 'block', marginTop: 12, fontSize: 12 }}
        >
          {t('contract.ocr_disclaimer')}
        </Typography.Text>
      </Modal>

      <Drawer
        title={t('contract.version_detail_title', { version: versionDrawer.version?.version_number ?? '' })}
        open={versionDrawer.open}
        onClose={() => setVersionDrawer({ open: false, version: null })}
        width={480}
      >
        {versionDrawer.version && (
          <Space direction="vertical" size="middle" style={{ width: '100%' }}>
            <Descriptions bordered size="small" column={1}>
              <Descriptions.Item label={t('contract.version_col')}>
                <StatusTag state="info">v{versionDrawer.version.version_number}</StatusTag>
              </Descriptions.Item>
              <Descriptions.Item label={t('contract.change_type_col')}>
                <StatusTag state="neutral">{versionDrawer.version.change_type}</StatusTag>
              </Descriptions.Item>
              <Descriptions.Item label={t('contract.change_summary')}>
                {versionDrawer.version.change_summary || '-'}
              </Descriptions.Item>
              <Descriptions.Item label={t('contract.change_reason_col')}>
                {versionDrawer.version.change_reason || '-'}
              </Descriptions.Item>
              <Descriptions.Item label={t('contract.version_created')}>
                {new Date(versionDrawer.version.created_at).toLocaleString()}
              </Descriptions.Item>
            </Descriptions>
            <Card title={t('contract.version_snapshot')} size="small">
              <Descriptions bordered size="small" column={1}>
                <Descriptions.Item label={t('field.title')}>
                  {(versionDrawer.version.snapshot_json as Record<string, unknown>)?.title as string || '-'}
                </Descriptions.Item>
                <Descriptions.Item label={t('field.total_amount')}>
                  {fmtAmount(
                    (versionDrawer.version.snapshot_json as Record<string, unknown>)?.total_amount as string,
                    contract.currency,
                  )}
                </Descriptions.Item>
                <Descriptions.Item label={t('field.signed_date')}>
                  {(versionDrawer.version.snapshot_json as Record<string, unknown>)?.signed_date as string || '-'}
                </Descriptions.Item>
                <Descriptions.Item label={t('field.effective_date')}>
                  {(versionDrawer.version.snapshot_json as Record<string, unknown>)?.effective_date as string || '-'}
                </Descriptions.Item>
                <Descriptions.Item label={t('field.expiry_date')}>
                  {(versionDrawer.version.snapshot_json as Record<string, unknown>)?.expiry_date as string || '-'}
                </Descriptions.Item>
                <Descriptions.Item label={t('field.notes')}>
                  {(versionDrawer.version.snapshot_json as Record<string, unknown>)?.notes as string || '-'}
                </Descriptions.Item>
              </Descriptions>
            </Card>
          </Space>
        )}
      </Drawer>

      <DocumentPreview
        open={previewOpen}
        url={previewUrl}
        title={previewTitle}
        onClose={() => setPreviewOpen(false)}
      />
      <DeliveryPlanModal
        open={deliveryPlanOpen}
        onClose={() => setDeliveryPlanOpen(false)}
        onSuccess={() => {
          setDeliveryPlanOpen(false)
          void load()
        }}
        contractId={contract.id}
      />
      {isRecurring && (
        <>
          <AmendRecurringModal
            open={amendOpen}
            contract={contract}
            onClose={() => setAmendOpen(false)}
            onSuccess={(updated) => setContract(updated)}
          />
          <RenewContractModal
            open={renewRecOpen}
            contract={contract}
            onClose={() => setRenewRecOpen(false)}
            onRenewed={(created) => navigate(`/contracts/${created.id}`)}
          />
        </>
      )}
    </Space>
  )
}
