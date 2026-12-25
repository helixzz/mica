import {
  DownloadOutlined,
  FileExcelOutlined,
  LinkOutlined,
  SyncOutlined,
  ThunderboltOutlined,
  UploadOutlined,
} from '@ant-design/icons'
import {
  Alert,
  Badge,
  Button,
  DatePicker,
  Input,
  InputNumber,
  Modal,
  Radio,
  Segmented,
  Select,
  Space,
  Table,
  Tabs,
  Typography,
  Upload,
  message,
} from 'antd'
import type { ColumnsType } from 'antd/es/table'
import dayjs, { type Dayjs } from 'dayjs'
import { useEffect, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useSearchParams } from 'react-router-dom'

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
import { canGeneratePaymentForm, downloadFinancePaymentForm } from '@/utils/paymentForm'

export function PaymentsPage() {
  const { t } = useTranslation()
  const user = useAuth((s) => s.user)
  const [searchParams, setSearchParams] = useSearchParams()
  const activeTab = searchParams.get('tab') || 'records'
  const recordQuery = searchParams.get('q') || ''
  const recordFilter = searchParams.get('inv') || 'all'
  const setActiveTab = (tab: string) => {
    setSearchParams(
      (prev) => {
        const next = new URLSearchParams(prev)
        if (tab === 'records') next.delete('tab')
        else next.set('tab', tab)
        return next
      },
      { replace: true },
    )
  }
  const setParam = (key: string, val: string) => {
    setSearchParams(
      (prev) => {
        const next = new URLSearchParams(prev)
        if (!val || val === 'all') next.delete(key)
        else next.set(key, val)
        return next
      },
      { replace: true },
    )
  }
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
  const [attachDocId, setAttachDocId] = useState<string | null>(null)
  const [attachNumber, setAttachNumber] = useState('')
  const [attachDate, setAttachDate] = useState<Dayjs>(dayjs())
  const [attachAmount, setAttachAmount] = useState<number | null>(null)
  const [attachSubtotal, setAttachSubtotal] = useState<number | null>(null)
  const [attachTax, setAttachTax] = useState<number | null>(null)
  const [attachExtracting, setAttachExtracting] = useState(false)
  const [attachingBusy, setAttachingBusy] = useState(false)

  // Feishu payment approval tabs state
  const [approvals, setApprovals] = useState<FeishuPaymentApproval[]>([])
  const [approvalsLoading, setApprovalsLoading] = useState(false)
  const [syncingAll, setSyncingAll] = useState(false)
  const [detailApproval, setDetailApproval] = useState<FeishuPaymentApproval | null>(null)

  const [eligible, setEligible] = useState<EligibleScheduleItem[]>([])
  const [eligibleLoading, setEligibleLoading] = useState(false)
  const [selectedScheduleIds, setSelectedScheduleIds] = useState<string[]>([])
  const [generatingScheduleId, setGeneratingScheduleId] = useState<string | null>(null)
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
  const canGenPaymentForm = canGeneratePaymentForm(role)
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

  // Support deep link ?attach_payment_id=<id> from FeishuApprovalDetailDrawer.
  const deepAttachId = searchParams.get('attach_payment_id')
  useEffect(() => {
    if (!deepAttachId || rows.length === 0 || attaching !== null) return
    const match = rows.find((r) => r.id === deepAttachId)
    if (match && !match.invoice_id) {
      void openAttach(match)
      setSearchParams(
        (prev) => {
          const next = new URLSearchParams(prev)
          next.delete('attach_payment_id')
          return next
        },
        { replace: true },
      )
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [deepAttachId, rows])

  const outstandingInvoiceCount = useMemo(
    () => rows.filter((r) => Boolean(r.invoice_timing) && !r.invoice_id && r.status !== 'cancelled').length,
    [rows],
  )

  const filteredRecords = useMemo(() => {
    const q = recordQuery.trim().toLowerCase()
    return rows.filter((r) => {
      if (recordFilter === 'outstanding' && !(Boolean(r.invoice_timing) && !r.invoice_id)) {
        return false
      }
      if (!q) return true
      const hay = [
        r.payment_number,
        r.po_number || '',
        r.contract_number || '',
        r.transaction_ref || '',
      ]
        .join(' ')
        .toLowerCase()
      return hay.includes(q)
    })
  }, [rows, recordQuery, recordFilter])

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
    setAttachDocId(null)
    setAttachNumber('')
    setAttachDate(dayjs())
    setAttachAmount(Number(payment.amount))
    setAttachSubtotal(null)
    setAttachTax(null)
    setAttachExtracting(false)
    setSelectedExistingInvoiceId(null)
    try {
      const [parentSupplierId, invs] = await Promise.all([
        payment.po_id
          ? api.getPO(payment.po_id).then((p) => p.supplier_id).catch(() => null)
          : payment.contract_id
            ? api.getContract(payment.contract_id).then((c) => c.supplier_id).catch(() => null)
            : Promise.resolve(null),
        api.listInvoices(),
      ])
      const usable = invs.filter(
        (i) => i.status !== 'cancelled' && (!parentSupplierId || i.supplier_id === parentSupplierId),
      )
      setExistingInvoices(usable)
      setAttachMode(usable.length > 0 ? 'existing' : 'upload')
    } catch {
      setExistingInvoices([])
      setAttachMode('upload')
    }
  }

  const handleAttachFileSelected = async (selected: File) => {
    setAttachFile(selected)
    setAttachDocId(null)
    setAttachExtracting(true)
    try {
      const uploaded = await api.uploadDocument(selected, 'invoice')
      setAttachDocId(uploaded.id)
      const ex = await api.extractInvoice(uploaded.id)
      const fn20 = selected.name.match(/(?<!\d)(\d{20})(?!\d)/)?.[1]
      const invNum =
        fn20 && (!ex.invoice_number || fn20.startsWith(ex.invoice_number) || ex.invoice_number.length < 20)
          ? fn20
          : ex.invoice_number
      if (invNum) setAttachNumber(invNum)
      if (ex.invoice_date && /^\d{4}-\d{1,2}-\d{1,2}$/.test(ex.invoice_date)) {
        setAttachDate(dayjs(ex.invoice_date))
      }
      if (ex.total_amount && Number(ex.total_amount) > 0) setAttachAmount(Number(ex.total_amount))
      if (ex.subtotal && Number(ex.subtotal) > 0) setAttachSubtotal(Number(ex.subtotal))
      if (ex.tax_amount && Number(ex.tax_amount) >= 0) setAttachTax(Number(ex.tax_amount))
      if (invNum || ex.total_amount) {
        void message.success(t('message.invoice_date_from_ai'))
      }
    } catch {
      // Fall back silently to manual inputs.
    } finally {
      setAttachExtracting(false)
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
        if (!attachFile || !attachNumber.trim()) {
          void message.warning(t('pay.attach_required'))
          setAttachingBusy(false)
          return
        }
        const po = attaching.po_id ? await api.getPO(attaching.po_id) : null
        const contractObj =
          !po && attaching.contract_id ? await api.getContract(attaching.contract_id) : null
        const resolvedSupplierId = po?.supplier_id ?? contractObj?.supplier_id
        if (!resolvedSupplierId) {
          void message.error(t('error.unexpected'))
          setAttachingBusy(false)
          return
        }
        const docId = attachDocId || (await api.uploadDocument(attachFile, 'invoice')).id
        const unitPrice =
          attachSubtotal != null && attachTax != null
            ? attachSubtotal
            : (attachAmount ?? Number(attaching.amount))
        const taxAmount = attachSubtotal != null && attachTax != null ? attachTax : 0
        const singlePoItem = po && po.items?.length === 1 ? po.items[0] : null
        const created = await api.createInvoice({
          supplier_id: resolvedSupplierId,
          contract_id: !po ? attaching.contract_id : undefined,
          currency: attaching.currency,
          invoice_number: attachNumber.trim(),
          invoice_date: attachDate.format('YYYY-MM-DD'),
          attachment_document_ids: [docId],
          lines: [
            {
              line_type: !po ? 'service' : singlePoItem ? 'product' : 'note',
              po_item_id: singlePoItem?.id,
              item_name: singlePoItem?.item_name || t('pay.execution_line'),
              qty: 1,
              unit_price: unitPrice,
              tax_amount: taxAmount,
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
        ) : r.po_id ? (
          <ResourcePreviewLink
            type="po"
            id={r.po_id}
            label={r.po_number || r.po_id.slice(0, 8)}
          />
        ) : (
          <span>-</span>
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

  const handleGeneratePaymentForm = async (scheduleId: string) => {
    setGeneratingScheduleId(scheduleId)
    try {
      await downloadFinancePaymentForm(scheduleId, t)
    } finally {
      setGeneratingScheduleId(null)
    }
  }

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
    ...(canGenPaymentForm
      ? [
          {
            title: t('field.actions'),
            key: 'actions',
            width: 120,
            render: (_: unknown, r: EligibleScheduleItem) => (
              <Button
                size="small"
                type="link"
                style={{ padding: 0 }}
                icon={<FileExcelOutlined />}
                loading={generatingScheduleId === r.schedule_id}
                title={t('contract.generate_payment_form')}
                onClick={() => void handleGeneratePaymentForm(r.schedule_id)}
              >
                {t('contract.generate_payment_form_short')}
              </Button>
            ),
          },
        ]
      : []),
  ]

  const tabItems = [
    {
      key: 'records',
      label: t('feishu.payment.tab_records'),
      children: (
        <Space direction="vertical" size="middle" style={{ width: '100%' }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', flexWrap: 'wrap', gap: 10 }}>
            <Input.Search
              allowClear
              placeholder={t('pay.search_placeholder', '搜索付款号 / 合同 / PO / 流水号')}
              value={recordQuery}
              onChange={(e) => setParam('q', e.target.value)}
              style={{ width: 260 }}
            />
            <Segmented
              value={recordFilter}
              onChange={(v) => setParam('inv', String(v))}
              options={[
                { label: `${t('insights.filter_all')} (${rows.length})`, value: 'all' },
                {
                  label: `${t('pay.outstanding_invoice')} (${outstandingInvoiceCount})`,
                  value: 'outstanding',
                },
              ]}
            />
          </div>
          <Table<PaymentRecord>
            rowKey="id"
            dataSource={filteredRecords}
            columns={columns}
            loading={loading}
            pagination={pagination}
            scroll={{ x: 'max-content' }}
          />
        </Space>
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
                  void handleAttachFileSelected(selected)
                  return false
                }}
                onRemove={() => {
                  setAttachFile(null)
                  setAttachDocId(null)
                }}
              >
                <Button icon={<UploadOutlined />} loading={attachExtracting}>
                  {attachExtracting ? t('message.ai_thinking') : t('pay.invoice_upload')}
                </Button>
              </Upload>
              <Input
                placeholder={t('field.invoice_number')}
                value={attachNumber}
                onChange={(e) => setAttachNumber(e.target.value)}
              />
              <DatePicker
                style={{ width: '100%' }}
                value={attachDate}
                onChange={(d) => d && setAttachDate(d)}
                placeholder={t('field.invoice_date')}
              />
              <InputNumber
                style={{ width: '100%' }}
                value={attachAmount ?? undefined}
                onChange={(value) => {
                  setAttachAmount(value === null ? null : Number(value))
                  setAttachSubtotal(null)
                  setAttachTax(null)
                }}
                placeholder={t('field.invoice_amount')}
              />
            </>
          )}
        </Space>
      </Modal>
    </Space>
  )
}
