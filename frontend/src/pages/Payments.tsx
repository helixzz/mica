import {
  DownloadOutlined,
  LinkOutlined,
  SyncOutlined,
  ThunderboltOutlined,
  UploadOutlined,
} from '@ant-design/icons'
import {
  Alert,
  Badge,
  Button,
  Input,
  InputNumber,
  Modal,
  Radio,
  Select,
  Space,
  Table,
  Tabs,
  Typography,
  Upload,
  message,
} from 'antd'
import type { ColumnsType } from 'antd/es/table'
import { useEffect, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'

import { api, type InvoiceListRow, type PaymentRecord } from '@/api'
import { extractError } from '@/api/client'
import {
  feishuPaymentApi,
  type EligibleScheduleItem,
  type FeishuPaymentApproval,
} from '@/api/feishuPayment'
import { useAuth } from '@/auth/useAuth'
import { ExportDrawer, canExport } from '@/components/Export'
import {
  FeishuApprovalDetailDrawer,
  FeishuApprovalStageTag,
  FeishuPaymentApprovalModal,
  LinkFeishuApprovalModal,
} from '@/components/FeishuPayment'
import {
  ResourcePreviewLink,
  buildInitialEntityPreview,
} from '@/components/ResourcePreview'
import { MonoId } from '@/components/ui/Mono'
import { StatusTag } from '@/components/ui/StatusTag'
import { useTablePagination } from '@/hooks/useTablePagination'
import { fmtAmountNode, fmtDateNode } from '@/utils/format'

export function PaymentsPage() {
  const { t } = useTranslation()
  const user = useAuth((s) => s.user)
  const [activeTab, setActiveTab] = useState('records')
  const [rows, setRows] = useState<PaymentRecord[]>([])
  const [loading, setLoading] = useState(false)
  const { pagination } = useTablePagination()
  const [exportOpen, setExportOpen] = useState(false)

  // Attach invoice modal (supports both linking existing invoice & uploading a new one)
  const [attaching, setAttaching] = useState<PaymentRecord | null>(null)
  const [attachMode, setAttachMode] = useState<'existing' | 'upload'>('existing')
  const [existingInvoices, setExistingInvoices] = useState<InvoiceListRow[]>([])
  const [selectedExistingInvoiceId, setSelectedExistingInvoiceId] = useState<string | null>(null)
  const [attachFile, setAttachFile] = useState<File | null>(null)
  const [attachNumber, setAttachNumber] = useState('')
  const [attachAmount, setAttachAmount] = useState<number | null>(null)
  const [attachingBusy, setAttachingBusy] = useState(false)

  // Feishu payment approval tabs state
  const [approvals, setApprovals] = useState<FeishuPaymentApproval[]>([])
  const [approvalsLoading, setApprovalsLoading] = useState(false)
  const [syncingAll, setSyncingAll] = useState(false)
  const [detailApproval, setDetailApproval] = useState<FeishuPaymentApproval | null>(null)

  const [eligible, setEligible] = useState<EligibleScheduleItem[]>([])
  const [eligibleLoading, setEligibleLoading] = useState(false)
  const [selectedScheduleIds, setSelectedScheduleIds] = useState<string[]>([])
  const [launchScheduleIds, setLaunchScheduleIds] = useState<string[]>([])
  const [linkScheduleIds, setLinkScheduleIds] = useState<string[]>([])

  const role = user?.role || ''
  const canExportData = canExport(user?.role)
  const canViewFeishuApprovals = [
    'admin',
    'procurement_mgr',
    'it_buyer',
    'finance_auditor',
    'dept_manager',
  ].includes(role)
  const canManageFeishuPayment = ['admin', 'procurement_mgr', 'it_buyer'].includes(role)
  const canAttachInvoice = ['admin', 'procurement_mgr', 'it_buyer', 'finance_auditor'].includes(role)

  const loadRecords = () => {
    setLoading(true)
    api
      .listPayments()
      .then(setRows)
      .catch(() => setRows([]))
      .finally(() => setLoading(false))
  }

  const loadApprovals = () => {
    if (!canViewFeishuApprovals) return
    setApprovalsLoading(true)
    feishuPaymentApi
      .listApprovals()
      .then(setApprovals)
      .catch(() => setApprovals([]))
      .finally(() => setApprovalsLoading(false))
  }

  const loadEligible = () => {
    if (!canManageFeishuPayment) return
    setEligibleLoading(true)
    feishuPaymentApi
      .listEligibleSchedules()
      .then(setEligible)
      .catch(() => setEligible([]))
      .finally(() => setEligibleLoading(false))
  }

  useEffect(() => {
    loadRecords()
    if (canViewFeishuApprovals) loadApprovals()
    if (canManageFeishuPayment) loadEligible()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  const activeApprovalCount = useMemo(
    () =>
      approvals.filter((a) => !['completed', 'rejected', 'canceled'].includes(a.business_stage))
        .length,
    [approvals],
  )

  const selectedTotals = useMemo(() => {
    const selectedSet = new Set(selectedScheduleIds)
    const totals: Record<string, number> = {}
    for (const s of eligible) {
      if (!selectedSet.has(s.schedule_id)) continue
      const cur = s.currency || 'CNY'
      totals[cur] = (totals[cur] || 0) + (Number(s.planned_amount) || 0)
    }
    return totals
  }, [eligible, selectedScheduleIds])

  const handleSyncAll = async () => {
    setSyncingAll(true)
    try {
      const res = await feishuPaymentApi.syncAllPending()
      void message.success(
        t('feishu.payment.sync_all_done', { synced: res.synced, checked: res.checked }),
      )
      loadApprovals()
      loadRecords()
      loadEligible()
    } catch (e) {
      void message.error(extractError(e).detail)
    } finally {
      setSyncingAll(false)
    }
  }

  const openAttach = async (payment: PaymentRecord) => {
    setAttaching(payment)
    setAttachFile(null)
    setAttachNumber('')
    setAttachAmount(Number(payment.amount))
    setSelectedExistingInvoiceId(null)
    try {
      const [po, invs] = await Promise.all([
        api.getPO(payment.po_id).catch(() => null),
        api.listInvoices(),
      ])
      const usable = invs.filter(
        (i) => i.status !== 'cancelled' && (!po || i.supplier_id === po.supplier_id),
      )
      setExistingInvoices(usable)
      setAttachMode(usable.length > 0 ? 'existing' : 'upload')
    } catch {
      setExistingInvoices([])
      setAttachMode('upload')
    }
  }

  const submitAttach = async () => {
    if (!attaching) return
    setAttachingBusy(true)
    try {
      if (attachMode === 'existing') {
        if (!selectedExistingInvoiceId) {
          void message.warning(t('feishu.payment.select_existing_invoice'))
          setAttachingBusy(false)
          return
        }
        await api.attachPaymentInvoice(attaching.id, selectedExistingInvoiceId)
      } else {
        if (!attachFile || !attachNumber) {
          void message.warning(t('pay.attach_required'))
          setAttachingBusy(false)
          return
        }
        const po = await api.getPO(attaching.po_id)
        const document = await api.uploadDocument(attachFile, 'invoice')
        const created = await api.createInvoice({
          supplier_id: po.supplier_id,
          invoice_number: attachNumber,
          invoice_date: new Date().toISOString().slice(0, 10),
          attachment_document_ids: [document.id],
          lines: [
            {
              line_type: 'note',
              item_name: t('pay.execution_line'),
              qty: 1,
              unit_price: attachAmount ?? Number(attaching.amount),
            },
          ],
        })
        await api.attachPaymentInvoice(attaching.id, created.invoice.id)
      }
      void message.success(t('pay.invoice_attached'))
      setAttaching(null)
      loadRecords()
    } catch (e) {
      void message.error(extractError(e).detail)
    } finally {
      setAttachingBusy(false)
    }
  }

  const columns: ColumnsType<PaymentRecord> = [
    {
      title: t('field.payment_number'),
      dataIndex: 'payment_number',
      render: (v: string) => <MonoId>{v}</MonoId>,
    },
    {
      title: t('feishu.payment.col_contract_or_po'),
      key: 'contract_or_po',
      width: 175,
      render: (_, r) =>
        r.contract_id ? (
          <ResourcePreviewLink
            type="contract"
            id={r.contract_id}
            label={r.contract_number || r.po_number || r.contract_id.slice(0, 8)}
          />
        ) : (
          <ResourcePreviewLink
            type="po"
            id={r.po_id}
            label={r.po_number || r.po_id.slice(0, 8)}
          />
        ),
    },
    { title: t('field.installment_no'), dataIndex: 'installment_no', width: 72 },
    {
      title: t('field.amount'),
      align: 'right',
      render: (_, r) => fmtAmountNode(r.amount, r.currency),
    },
    {
      title: t('field.status'),
      dataIndex: 'status',
      filters: [
        { text: t('status.pending'), value: 'pending' },
        { text: t('status.confirmed'), value: 'confirmed' },
        { text: t('status.cancelled'), value: 'cancelled' },
      ],
      onFilter: (value: unknown, record: PaymentRecord) => record.status === value,
      render: (s: string) => <StatusTag status={s} variant="dot" />,
    },
    {
      title: t('field.due_date'),
      dataIndex: 'due_date',
      render: (v: string | null) => (v ? fmtDateNode(v) : '—'),
    },
    {
      title: t('field.payment_date'),
      dataIndex: 'payment_date',
      render: (v: string | null) => (v ? fmtDateNode(v) : '—'),
    },
    {
      title: t('field.transaction_ref'),
      dataIndex: 'transaction_ref',
      render: (v: string | null) => (v ? <MonoId>{v}</MonoId> : '—'),
    },
    {
      title: t('pay.invoice_timing'),
      key: 'invoice_timing',
      render: (_: unknown, r: PaymentRecord) => {
        if (!r.invoice_timing) return <Typography.Text type="secondary">—</Typography.Text>
        if (r.invoice_id) {
          return (
            <ResourcePreviewLink
              type="invoice"
              id={r.invoice_id}
              label={t('pay.invoice_settled')}
              mono={false}
            >
              <StatusTag state="success">{t('pay.invoice_settled')}</StatusTag>
            </ResourcePreviewLink>
          )
        }
        const days = r.invoice_due_date
          ? Math.ceil((new Date(r.invoice_due_date).getTime() - Date.now()) / 86400000)
          : null
        const overdue = days !== null && days < 0
        return (
          <Space size={6} wrap>
            <StatusTag state={overdue ? 'error' : 'warning'}>
              {t('pay.outstanding_invoice')}
            </StatusTag>
            {days !== null && (
              <Typography.Text type={overdue ? 'danger' : 'secondary'} style={{ fontSize: 12 }}>
                {overdue
                  ? t('pay.invoice_overdue', { days: Math.abs(days) })
                  : t('pay.invoice_due_in', { days })}
              </Typography.Text>
            )}
            {canAttachInvoice && (
              <Button size="small" type="link" style={{ padding: 0 }} onClick={() => void openAttach(r)}>
                {t('pay.attach_invoice')}
              </Button>
            )}
          </Space>
        )
      },
    },
  ]

  const approvalColumns: ColumnsType<FeishuPaymentApproval> = [
    {
      title: t('feishu.payment.serial_number'),
      width: 155,
      render: (_, r) => (
        <Button type="link" size="small" style={{ padding: 0 }} onClick={() => setDetailApproval(r)}>
          <MonoId>{r.serial_number || r.instance_code.slice(0, 12)}</MonoId>
        </Button>
      ),
    },
    {
      title: t('feishu.payment.reason'),
      dataIndex: 'reason',
      ellipsis: true,
    },
    {
      title: t('feishu.payment.amount'),
      width: 150,
      align: 'right',
      render: (_, r) => (
        <Space direction="vertical" size={0} align="end">
          {Object.entries(r.totals_by_currency).map(([cur, amt]) => (
            <span key={cur}>{fmtAmountNode(amt, cur)}</span>
          ))}
        </Space>
      ),
    },
    {
      title: t('field.status'),
      width: 170,
      render: (_, r) => (
        <Space direction="vertical" size={2}>
          <FeishuApprovalStageTag stage={r.business_stage} variant="dot" />
          {r.current_node_name && (
            <Typography.Text type="secondary" style={{ fontSize: 12 }}>
              {r.current_node_name}
            </Typography.Text>
          )}
        </Space>
      ),
    },
    {
      title: t('feishu.payment.initiator'),
      dataIndex: 'initiator_name',
      width: 120,
      render: (v?: string | null) => v || '—',
    },
    {
      title: t('feishu.payment.paid_at'),
      width: 155,
      render: (_, r) => (r.paid_at ? fmtDateNode(r.paid_at, true) : '—'),
    },
    {
      title: t('feishu.payment.receipt_section'),
      width: 110,
      render: (_, r) =>
        r.receipt_documents.length > 0 ? (
          <StatusTag state="success">{r.receipt_documents.length}</StatusTag>
        ) : (
          <Typography.Text type="secondary">—</Typography.Text>
        ),
    },
  ]

  const eligibleColumns: ColumnsType<EligibleScheduleItem> = [
    {
      title: t('feishu.payment.col_contract_or_po'),
      width: 190,
      render: (_, r) => {
        const preview = buildInitialEntityPreview(r, r.currency)
        if (!preview) return <Typography.Text type="secondary">—</Typography.Text>
        return (
          <ResourcePreviewLink
            type={preview.type}
            id={preview.id}
            label={preview.label}
            initialData={preview.initialData}
          />
        )
      },
    },
    {
      title: t('field.supplier'),
      dataIndex: 'supplier_name',
      ellipsis: true,
    },
    {
      title: t('feishu.payment.contract_entity'),
      dataIndex: 'company_name',
      ellipsis: true,
    },
    {
      title: t('contract.installment_label'),
      render: (_, r) => `#${r.installment_no} · ${r.label}`,
    },
    {
      title: t('contract.planned_amount'),
      align: 'right',
      width: 140,
      render: (_, r) => fmtAmountNode(r.planned_amount, r.currency),
    },
    {
      title: t('contract.planned_date'),
      dataIndex: 'planned_date',
      width: 120,
      render: (v?: string | null) => (v ? fmtDateNode(v) : '—'),
    },
  ]

  const tabItems = [
    {
      key: 'records',
      label: t('feishu.payment.tab_records'),
      children: (
        <Table<PaymentRecord>
          rowKey="id"
          dataSource={rows}
          columns={columns}
          loading={loading}
          pagination={pagination}
          scroll={{ x: 'max-content' }}
        />
      ),
    },
    ...(canViewFeishuApprovals
      ? [
          {
            key: 'feishu_approvals',
            label: (
              <Space size={6}>
                <span>{t('feishu.payment.tab_approvals')}</span>
                {activeApprovalCount > 0 && (
                  <Badge count={activeApprovalCount} color="var(--color-primary-500)" />
                )}
              </Space>
            ),
            children: (
              <Space direction="vertical" size="middle" style={{ width: '100%' }}>
                {canManageFeishuPayment && (
                  <div style={{ display: 'flex', justifyContent: 'flex-end' }}>
                    <Button
                      icon={<SyncOutlined spin={syncingAll} />}
                      loading={syncingAll}
                      onClick={handleSyncAll}
                    >
                      {t('feishu.payment.sync_all')}
                    </Button>
                  </div>
                )}
                <Table<FeishuPaymentApproval>
                  rowKey="id"
                  dataSource={approvals}
                  columns={approvalColumns}
                  loading={approvalsLoading}
                  pagination={pagination}
                  scroll={{ x: 'max-content' }}
                />
              </Space>
            ),
          },
        ]
      : []),
    ...(canManageFeishuPayment
      ? [
          {
            key: 'eligible_schedules',
            label: (
              <Space size={6}>
                <span>{t('feishu.payment.tab_eligible')}</span>
                {eligible.length > 0 && (
                  <Typography.Text type="secondary" style={{ fontSize: 12 }}>
                    ({eligible.length})
                  </Typography.Text>
                )}
              </Space>
            ),
            children: (
              <Space direction="vertical" size="middle" style={{ width: '100%' }}>
                <Alert type="info" showIcon message={t('feishu.payment.eligible_hint')} />
                <div
                  style={{
                    display: 'flex',
                    justifyContent: 'space-between',
                    alignItems: 'center',
                    gap: 12,
                    flexWrap: 'wrap',
                  }}
                >
                  <Space size={8} wrap>
                    {selectedScheduleIds.length > 0 && (
                      <>
                        <Typography.Text type="secondary" style={{ fontSize: 12 }}>
                          {t('feishu.payment.summary_count', { count: selectedScheduleIds.length })}
                        </Typography.Text>
                        {Object.entries(selectedTotals).map(([cur, amt]) => (
                          <Typography.Text key={cur} strong>
                            {fmtAmountNode(String(amt), cur)}
                          </Typography.Text>
                        ))}
                      </>
                    )}
                  </Space>
                  <Space>
                    <Button
                      icon={<LinkOutlined />}
                      disabled={selectedScheduleIds.length === 0}
                      onClick={() => setLinkScheduleIds(selectedScheduleIds)}
                    >
                      {t('feishu.payment.link_existing')}
                    </Button>
                    <Button
                      type="primary"
                      icon={<ThunderboltOutlined />}
                      disabled={selectedScheduleIds.length === 0}
                      onClick={() => setLaunchScheduleIds(selectedScheduleIds)}
                    >
                      {t('feishu.payment.launch_merged', { count: selectedScheduleIds.length })}
                    </Button>
                  </Space>
                </div>
                <Table<EligibleScheduleItem>
                  rowKey="schedule_id"
                  dataSource={eligible}
                  columns={eligibleColumns}
                  loading={eligibleLoading}
                  pagination={pagination}
                  scroll={{ x: 'max-content' }}
                  rowSelection={{
                    selectedRowKeys: selectedScheduleIds,
                    onChange: (keys) => setSelectedScheduleIds(keys as string[]),
                  }}
                />
              </Space>
            ),
          },
        ]
      : []),
  ]

  return (
    <Space direction="vertical" size="large" style={{ width: '100%' }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
        <Typography.Title level={3} style={{ margin: 0 }}>
          {t('nav.payments')}
        </Typography.Title>
        {canExportData && (
          <Button icon={<DownloadOutlined />} onClick={() => setExportOpen(true)}>
            {t('button.export')}
          </Button>
        )}
      </div>
      <ExportDrawer
        datasetKey="payments"
        open={exportOpen}
        onClose={() => setExportOpen(false)}
      />

      <Tabs activeKey={activeTab} onChange={setActiveTab} items={tabItems} />

      <FeishuPaymentApprovalModal
        open={launchScheduleIds.length > 0}
        scheduleIds={launchScheduleIds}
        onClose={() => setLaunchScheduleIds([])}
        onSubmitted={(created) => {
          setLaunchScheduleIds([])
          setSelectedScheduleIds([])
          setDetailApproval(created)
          setActiveTab('feishu_approvals')
          loadApprovals()
          loadRecords()
          loadEligible()
        }}
      />

      <LinkFeishuApprovalModal
        open={linkScheduleIds.length > 0}
        scheduleIds={linkScheduleIds}
        onClose={() => setLinkScheduleIds([])}
        onLinked={(linked) => {
          setLinkScheduleIds([])
          setSelectedScheduleIds([])
          setDetailApproval(linked)
          setActiveTab('feishu_approvals')
          loadApprovals()
          loadRecords()
          loadEligible()
        }}
      />

      <FeishuApprovalDetailDrawer
        approval={detailApproval}
        open={detailApproval !== null}
        onClose={() => setDetailApproval(null)}
        onUpdated={(updated) => {
          setDetailApproval(updated)
          loadApprovals()
          loadRecords()
          loadEligible()
        }}
      />

      <Modal
        title={t('pay.attach_invoice')}
        open={attaching !== null}
        onCancel={() => setAttaching(null)}
        onOk={submitAttach}
        confirmLoading={attachingBusy}
        okText={t('pay.attach_invoice')}
        cancelText={t('button.cancel')}
        destroyOnHidden
      >
        <Space direction="vertical" size="middle" style={{ width: '100%' }}>
          <Radio.Group
            value={attachMode}
            onChange={(e) => setAttachMode(e.target.value)}
            optionType="button"
            buttonStyle="solid"
          >
            <Radio.Button value="existing">{t('feishu.payment.attach_mode_existing')}</Radio.Button>
            <Radio.Button value="upload">{t('feishu.payment.attach_mode_upload')}</Radio.Button>
          </Radio.Group>

          {attachMode === 'existing' ? (
            <Select
              showSearch
              style={{ width: '100%' }}
              optionFilterProp="label"
              placeholder={t('feishu.payment.select_existing_invoice')}
              value={selectedExistingInvoiceId || undefined}
              onChange={(val) => setSelectedExistingInvoiceId(val)}
              options={existingInvoices.map((inv) => ({
                value: inv.id,
                label: `${inv.invoice_number} (${inv.internal_number}) · ${inv.currency} ${inv.total_amount}`,
              }))}
            />
          ) : (
            <>
              <Upload
                maxCount={1}
                accept="application/pdf,image/*"
                beforeUpload={(selected) => {
                  setAttachFile(selected)
                  return false
                }}
                onRemove={() => setAttachFile(null)}
              >
                <Button icon={<UploadOutlined />}>{t('pay.invoice_upload')}</Button>
              </Upload>
              <Input
                placeholder={t('field.invoice_number')}
                value={attachNumber}
                onChange={(e) => setAttachNumber(e.target.value)}
              />
              <InputNumber
                style={{ width: '100%' }}
                value={attachAmount ?? undefined}
                onChange={(value) => setAttachAmount(value === null ? null : Number(value))}
                placeholder={t('field.invoice_amount')}
              />
            </>
          )}
        </Space>
      </Modal>
    </Space>
  )
}
