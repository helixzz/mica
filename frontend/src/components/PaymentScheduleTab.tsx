import {
  CheckCircleOutlined,
  DeleteOutlined,
  EditOutlined,
  FileExcelOutlined,
  LinkOutlined,
  MoreOutlined,
  PlusOutlined,
  SendOutlined,
  ThunderboltOutlined,
} from '@ant-design/icons'
import {
  Alert,
  Button,
  Card,
  Col,
  DatePicker,
  Drawer,
  Dropdown,
  Form,
  Input,
  InputNumber,
  Modal,
  Row,
  Select,
  Skeleton,
  Space,
  Statistic,
  Table,
  Tag,
  Tooltip,
  Typography,
  message,
} from 'antd'
import type { MenuProps } from 'antd'
import type { ColumnsType } from 'antd/es/table'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import dayjs from 'dayjs'

import { api, type PaymentScheduleItem, type PaymentScheduleSummary } from '@/api'
import { feishuPaymentApi, type FeishuPaymentApproval } from '@/api/feishuPayment'
import { useAuth } from '@/auth/useAuth'
import {
  FeishuApprovalDetailDrawer,
  FeishuApprovalStageTag,
  FeishuPaymentApprovalModal,
  LinkFeishuApprovalModal,
} from '@/components/FeishuPayment'
import { PaymentExecuteModal, type InvoiceTiming } from '@/components/PaymentExecuteModal'
import type { CapturedInvoice, FiledInvoice } from '@/components/PaymentInvoiceFields'
import { MonoId } from '@/components/ui/Mono'
import { StatusTag as UnifiedStatusTag } from '@/components/ui/StatusTag'
import { extractError, type ApiError } from '@/api/client'
import { fmtAmount, fmtAmountNode, fmtDateNode, getCurrencySymbol } from '@/utils/format'
import { fromUnits, isWholeCents, splitByPercent, toUnits } from '@/utils/money'
import { canGeneratePaymentForm, downloadFinancePaymentForm } from '@/utils/paymentForm'

function StatusTag({ status }: { status: string }) {
  return <UnifiedStatusTag status={status} variant="dot" />
}

interface ScheduleTemplate {
  key: string
  labelKey: string
  rows: { labelKey: string; percent: number; trigger: string }[]
}

// The splits the procurement team actually uses, so a schedule is one click
// instead of four typed installments. Anything else remains "custom": the form
// is never locked to a template.
const SCHEDULE_TEMPLATES: ScheduleTemplate[] = [
  {
    key: 'prepay_100',
    labelKey: 'contract.tpl_prepay_100',
    rows: [{ labelKey: 'contract.tpl_prepay', percent: 100, trigger: 'fixed_date' }],
  },
  {
    key: 'acceptance_100',
    labelKey: 'contract.tpl_acceptance_100',
    rows: [{ labelKey: 'contract.tpl_acceptance', percent: 100, trigger: 'acceptance' }],
  },
  {
    key: 'prepay_30_70',
    labelKey: 'contract.tpl_prepay_30_70',
    rows: [
      { labelKey: 'contract.tpl_prepay', percent: 30, trigger: 'fixed_date' },
      { labelKey: 'contract.tpl_acceptance', percent: 70, trigger: 'acceptance' },
    ],
  },
  {
    key: 'prepay_50_50',
    labelKey: 'contract.tpl_prepay_50_50',
    rows: [
      { labelKey: 'contract.tpl_prepay', percent: 50, trigger: 'fixed_date' },
      { labelKey: 'contract.tpl_acceptance', percent: 50, trigger: 'acceptance' },
    ],
  },
]

/**
 * Who an instalment belongs to. Ask the row, never the page: an order page also lists
 * the instalments of its contracts, and both number theirs from 1, so a number sent to
 * the wrong parent changes, pays or deletes a different instalment.
 */
function parentOf(item: PaymentScheduleItem): { contractId: string } | { poId: string } {
  if (item.contract_id) return { contractId: item.contract_id }
  if (item.po_id) return { poId: item.po_id }
  throw new Error(`Instalment ${item.id} has no parent`)
}

export interface PaymentScheduleTabProps {
  contractId?: string
  poId?: string
  currency: string
  canWrite: boolean
  onExecutePayment?: (item: PaymentScheduleItem) => void
}

export function PaymentScheduleTab({
  contractId,
  poId,
  currency,
  canWrite,
  onExecutePayment,
}: PaymentScheduleTabProps) {
  const { t } = useTranslation()
  const user = useAuth((s) => s.user)
  const canGenForm = canGeneratePaymentForm(user?.role)
  const [schedule, setSchedule] = useState<PaymentScheduleSummary | null>(null)
  const [loadError, setLoadError] = useState<string | null>(null)
  const [loading, setLoading] = useState(false)
  const [generatingId, setGeneratingId] = useState<string | null>(null)
  const [drawerOpen, setDrawerOpen] = useState(false)
  const [editingItem, setEditingItem] = useState<PaymentScheduleItem | null>(null)
  const [form] = Form.useForm()

  // What the buyer needs in front of them when deciding how to split payments:
  // how far the order has been received, and the amount a template applies to.
  const [baseAmount, setBaseAmount] = useState<bigint | null>(null)
  const [receiptProgress, setReceiptProgress] = useState<{
    received: number
    ordered: number
  } | null>(null)
  const [executing, setExecuting] = useState<PaymentScheduleItem | null>(null)
  const [feishuApprovals, setFeishuApprovals] = useState<FeishuPaymentApproval[]>([])
  // Null while the approvals are known, otherwise why they are not.
  const [approvalsError, setApprovalsError] = useState<ApiError | null>(null)
  const approvalsUnknown = approvalsError !== null
  const [selectedScheduleIds, setSelectedScheduleIds] = useState<string[]>([])
  const [launchScheduleIds, setLaunchScheduleIds] = useState<string[]>([])
  const [linkScheduleIds, setLinkScheduleIds] = useState<string[]>([])
  const [detailApproval, setDetailApproval] = useState<FeishuPaymentApproval | null>(null)

  const approvalByScheduleId = useMemo(() => {
    const map = new Map<string, FeishuPaymentApproval>()
    for (const appr of feishuApprovals) {
      for (const item of appr.items) {
        if (item.payment_schedule_id && !map.has(item.payment_schedule_id)) {
          map.set(item.payment_schedule_id, appr)
        }
      }
    }
    return map
  }, [feishuApprovals])

  useEffect(() => {
    let cancelled = false
    const loadContext = async () => {
      try {
        if (poId) {
          const po = await api.getPO(poId)
          if (cancelled) return
          setBaseAmount(toUnits(po.total_amount || 0))
          const ordered = (po.items || []).reduce((sum, item) => sum + Number(item.qty || 0), 0)
          setReceiptProgress({ received: Number(po.qty_received || 0), ordered })
        } else if (contractId) {
          const contract = await api.getContract(contractId)
          if (cancelled) return
          setBaseAmount(toUnits(contract.total_amount || 0))
        }
      } catch {
        // Context only: the form still works without it.
      }
    }
    void loadContext()
    return () => {
      cancelled = true
    }
  }, [poId, contractId])

  const applyTemplate = (template: ScheduleTemplate) => {
    const amounts =
      baseAmount !== null &&
      splitByPercent(
        baseAmount,
        template.rows.map((row) => row.percent),
      )
    form.setFieldsValue({
      items: template.rows.map((row, index) => ({
        label: t(row.labelKey),
        planned_amount: amounts ? Number(fromUnits(amounts[index])) : undefined,
        trigger_type: row.trigger,
      })),
    })
  }

  if ((contractId == null) === (poId == null)) {
    throw new Error('PaymentScheduleTab requires exactly one of contractId or poId')
  }

  const fetchSchedule = useCallback(
    () => (contractId ? api.getPaymentSchedule(contractId) : api.getPOPaymentSchedule(poId!)),
    [contractId, poId],
  )
  const loadSeq = useRef(0)
  const load = useCallback(async () => {
    const seq = ++loadSeq.current
    setLoading(true)
    try {
      const [data, approvals] = await Promise.all([
        fetchSchedule(),
        feishuPaymentApi
          .listApprovals(contractId ? { contract_id: contractId } : { po_id: poId })
          .catch((e: unknown) => extractError(e)),
      ])
      if (loadSeq.current !== seq) return
      setLoadError(null)
      setSchedule(data)
      // "Could not ask" is not "no approval": keep everything locked until we know.
      setApprovalsError(Array.isArray(approvals) ? null : approvals)
      setFeishuApprovals(Array.isArray(approvals) ? approvals : [])
    } catch (e) {
      if (loadSeq.current !== seq) return
      setSchedule(null)
      setLoadError(extractError(e).detail)
    } finally {
      if (loadSeq.current === seq) setLoading(false)
    }
  }, [contractId, poId, fetchSchedule])

  useEffect(() => {
    void load()
  }, [load])

  // State alone is too late for a double click: validation is asynchronous.
  const savingRef = useRef(false)
  const [saving, setSaving] = useState(false)
  const handleSave = async () => {
    if (savingRef.current) return
    savingRef.current = true
    setSaving(true)
    try {
      await saveSchedule()
    } finally {
      savingRef.current = false
      setSaving(false)
    }
  }

  const closeDrawer = () => {
    // The answer of a running save belongs to the form that is open now.
    if (savingRef.current) return
    setDrawerOpen(false)
    setEditingItem(null)
    form.resetFields()
  }

  const saveSchedule = async () => {
    let values
    try {
      values = await form.validateFields()
    } catch {
      return // The form shows what is missing.
    }
    const items = (values.items || []).map(
      (row: Record<string, unknown>, idx: number) => ({
        installment_no: idx + 1,
        label: row.label,
        planned_amount: row.planned_amount,
        planned_date: row.planned_date
          ? (row.planned_date as { format(fmt: string): string }).format('YYYY-MM-DD')
          : null,
        trigger_type: row.trigger_type || 'fixed_date',
        trigger_description: row.trigger_description || null,
      }),
    )
    try {
      if (editingItem) {
        const updateBody = {
          label: items[0].label as string | undefined,
          planned_amount: items[0].planned_amount as number | string | undefined,
          planned_date: items[0].planned_date as string | null,
          trigger_type: items[0].trigger_type as string,
          trigger_description: items[0].trigger_description as string | null,
        }
        const parent = parentOf(editingItem)
        if ('contractId' in parent) {
          await api.updateScheduleItem(parent.contractId, editingItem.installment_no, updateBody)
        } else {
          await api.updatePOScheduleItem(parent.poId, editingItem.installment_no, updateBody)
        }
        void message.success(t('contract.schedule_updated'))
      } else {
        if (contractId) {
          await api.createPaymentSchedule(contractId, items)
        } else {
          await api.createPOPaymentSchedule(poId!, items)
        }
        void message.success(t('contract.schedule_saved'))
      }
      setDrawerOpen(false)
      form.resetFields()
      setEditingItem(null)
      void load()
    } catch (e) {
      void message.error(extractError(e).detail)
    }
  }

  const handleExecute = (item: PaymentScheduleItem) => {
    if (onExecutePayment) {
      onExecutePayment(item)
      return
    }
    // The dialog collects 先票/后票 (and the invoice, when prepaid) before the
    // money moves; the backend refuses a prepaid payment without one.
    setExecuting(item)
  }

  // By instalment, so that closing the dialog does not lose an invoice without a payment.
  const [filedInvoices, setFiledInvoices] = useState<Record<string, FiledInvoice | null>>({})
  const rememberFiled = (scheduleId: string, filed: FiledInvoice | null) =>
    setFiledInvoices((known) => ({ ...known, [scheduleId]: filed }))

  const discardFiled = async (item: PaymentScheduleItem, filed: FiledInvoice) => {
    // The payment may have gone through although its answer never arrived. Then this
    // invoice belongs to it and must stay.
    const current = (await fetchSchedule()).items.find((row) => row.id === item.id)
    if (!current || current.status === 'paid' || current.invoice_id === filed.id) {
      void load()
      throw new Error(t('pay.invoice_in_use'))
    }
    await api.deleteInvoice(filed.id)
    rememberFiled(item.id, null)
  }

  const submitExecution = async ({
    invoice_timing,
    invoice,
  }: {
    invoice_timing: InvoiceTiming
    invoice: CapturedInvoice | null
  }) => {
    if (!executing) return
    const parent = parentOf(executing)

    let invoiceId = invoice_timing === 'prepaid' ? filedInvoices[executing.id]?.id : undefined
    if (invoice && !invoiceId) {
      const owner =
        'contractId' in parent
          ? await api.getContract(parent.contractId)
          : await api.getPO(parent.poId)
      if (!owner.supplier_id) {
        throw new Error(t('pay.supplier_missing'))
      }

      const created = await api.createInvoice({
        supplier_id: owner.supplier_id,
        contract_id: executing.contract_id,
        currency: owner.currency,
        invoice_number: invoice.invoice_number,
        invoice_date: invoice.invoice_date,
        attachment_document_ids: [invoice.document_id],
        lines: [
          {
            line_type: 'note',
            item_name: executing.label || t('pay.execution_line'),
            qty: 1,
            unit_price: invoice.subtotal,
            tax_amount: invoice.tax_amount,
          },
        ],
      })
      invoiceId = created.invoice.id
      rememberFiled(executing.id, { id: invoiceId, invoice })
    }

    const payload = {
      payment_method: 'bank_transfer',
      invoice_timing,
      invoice_id: invoiceId,
    }
    if ('contractId' in parent) {
      await api.executeScheduleItem(parent.contractId, executing.installment_no, payload)
    } else {
      await api.executePOScheduleItem(parent.poId, executing.installment_no, payload)
    }
    rememberFiled(executing.id, null)
    void message.success(t('contract.payment_executed'))
    setExecuting(null)
    void load()
  }

  const handleDelete = (item: PaymentScheduleItem) => {
    Modal.confirm({
      title: t('contract.delete_title', { name: item.label }),
      content: t('contract.confirm_delete_schedule'),
      okText: t('button.delete'),
      okType: 'danger',
      cancelText: t('button.cancel'),
      onOk: async () => {
        try {
          const parent = parentOf(item)
          if ('contractId' in parent) {
            await api.deleteScheduleItem(parent.contractId, item.installment_no)
          } else {
            await api.deletePOScheduleItem(parent.poId, item.installment_no)
          }
          void message.success(t('message.deleted'))
          void load()
        } catch (e) {
          void message.error(extractError(e).detail)
        }
      },
    })
  }

  const handleEdit = (item: PaymentScheduleItem) => {
    setEditingItem(item)
    form.setFieldsValue({
      items: [
        {
          label: item.label,
          planned_amount: item.planned_amount,
          planned_date: item.planned_date ? dayjs(item.planned_date) : null,
          trigger_type: item.trigger_type,
          trigger_description: item.trigger_description,
        },
      ],
    })
    setDrawerOpen(true)
  }

  const handleGeneratePaymentForm = async (item: PaymentScheduleItem) => {
    setGeneratingId(item.id)
    try {
      await downloadFinancePaymentForm(item.id, t)
    } finally {
      setGeneratingId(null)
    }
  }

  const columns: ColumnsType<PaymentScheduleItem> = [
    { title: t('field.installment_no'), dataIndex: 'installment_no', width: 60 },
    { title: t('contract.installment_label'), dataIndex: 'label' },
    {
      title: t('field.status'),
      dataIndex: 'status',
      width: 120,
      render: (s: string) => <StatusTag status={s} />,
    },
    {
      title: t('contract.planned_amount'),
      dataIndex: 'planned_amount',
      align: 'right',
      render: (v: string) => fmtAmountNode(v, currency),
    },
    {
      title: t('contract.planned_date'),
      dataIndex: 'planned_date',
      width: 120,
      render: (v: string | null) => (v ? fmtDateNode(v) : '—'),
    },
    {
      title: t('contract.trigger_type'),
      dataIndex: 'trigger_type',
      render: (v: string, r) => (
        <Space direction="vertical" size={0}>
          <Tag>{t(`contract.trigger_${v}` as 'contract.trigger_fixed_date')}</Tag>
          {r.trigger_description && (
            <Typography.Text type="secondary" style={{ fontSize: 12 }}>
              {r.trigger_description}
            </Typography.Text>
          )}
        </Space>
      ),
    },
    {
      title: t('feishu.payment.col_approval'),
      key: 'feishu_approval',
      width: 170,
      render: (_, r) => {
        const appr = approvalByScheduleId.get(r.id)
        if (!appr && approvalsUnknown) {
          return <Typography.Text type="secondary">{t('pay.approval_unknown')}</Typography.Text>
        }
        if (!appr) return <Typography.Text type="secondary">—</Typography.Text>
        return (
          <Button
            type="link"
            size="small"
            style={{ padding: 0, height: 'auto' }}
            onClick={() => setDetailApproval(appr)}
          >
            <Space direction="vertical" size={2} align="start">
              <FeishuApprovalStageTag stage={appr.business_stage} variant="dot" />
              <MonoId>{appr.serial_number || appr.instance_code.slice(0, 10)}</MonoId>
            </Space>
          </Button>
        )
      },
    },
    {
      title: t('field.actions'),
      key: 'actions',
      width: 280,
      render: (_, r) => {
        const appr = approvalByScheduleId.get(r.id)
        const hasActiveApproval =
          appr !== undefined && !['rejected', 'canceled'].includes(appr.business_stage)
        const locked = approvalsUnknown || hasActiveApproval
        const lockedHint = approvalsUnknown
          ? t('pay.approvals_load_failed')
          : hasActiveApproval
            ? t('feishu.payment.locked_during_approval', {
                number: appr.serial_number || appr.instance_code.slice(0, 10),
              })
            : undefined

        const showFeishuPrimary = canWrite && r.status !== 'paid' && !locked
        const menuItems: MenuProps['items'] = []

        if (canWrite && r.status !== 'paid') {
          if (!locked) {
            menuItems.push({
              key: 'link_feishu',
              icon: <LinkOutlined />,
              label: t('feishu.payment.link_existing'),
              onClick: () => setLinkScheduleIds([r.id]),
            })
          }
          menuItems.push(
            {
              key: 'manual_execute',
              icon: <SendOutlined />,
              label: t('feishu.payment.manual_execute'),
              disabled: locked,
              onClick: () => handleExecute(r),
            },
            {
              key: 'edit',
              icon: <EditOutlined />,
              label: t('button.edit'),
              disabled: locked,
              onClick: () => handleEdit(r),
            },
          )
          if (r.status !== 'partially_paid') {
            menuItems.push(
              { type: 'divider' },
              {
                key: 'delete',
                icon: <DeleteOutlined />,
                label: t('button.delete'),
                danger: true,
                disabled: locked,
                onClick: () => handleDelete(r),
              },
            )
          }
        }

        return (
          <Space size={6}>
            {showFeishuPrimary && (
              <Button
                size="small"
                icon={<ThunderboltOutlined />}
                onClick={() => setLaunchScheduleIds([r.id])}
              >
                {t('feishu.payment.launch_single')}
              </Button>
            )}
            {canGenForm && (
              <Button
                size="small"
                icon={<FileExcelOutlined />}
                loading={generatingId === r.id}
                title={t('contract.generate_payment_form')}
                onClick={() => void handleGeneratePaymentForm(r)}
              >
                {t('contract.generate_payment_form_short')}
              </Button>
            )}
            {menuItems.length > 0 && (
              <Tooltip title={lockedHint}>
                <Dropdown menu={{ items: menuItems }} trigger={['click']}>
                  <Button size="small" icon={<MoreOutlined />} aria-label={t('field.actions')} />
                </Dropdown>
              </Tooltip>
            )}
            {r.status === 'paid' && (
              <CheckCircleOutlined style={{ color: 'var(--color-viz-positive)' }} />
            )}
          </Space>
        )
      },
    },
  ]

  const retryButton = (
    <Button size="small" loading={loading} onClick={() => void load()}>
      {t('error.retry')}
    </Button>
  )
  const hasItems = Boolean(schedule && schedule.items.length > 0)

  return (
    <Space direction="vertical" size="large" style={{ width: '100%' }}>
      {receiptProgress && receiptProgress.ordered > 0 && (
        <Alert
          type={receiptProgress.received >= receiptProgress.ordered ? 'success' : 'info'}
          showIcon
          message={t('contract.receipt_progress', {
            received: receiptProgress.received,
            ordered: receiptProgress.ordered,
          })}
        />
      )}
      {schedule && hasItems && (
        <>
           <Row gutter={16}>
            <Col xs={12} md={6}>
              <Statistic
                title={t('contract.contract_total')}
                value={Number(schedule.contract_total)}
                prefix={getCurrencySymbol(currency)}
                precision={2}
              />
            </Col>
            <Col xs={12} md={6}>
              <Statistic
                title={t('contract.planned_total')}
                value={Number(schedule.planned_total)}
                prefix={getCurrencySymbol(currency)}
                precision={2}
              />
            </Col>
            <Col xs={12} md={6}>
              <Statistic
                title={t('contract.paid_total')}
                value={Number(schedule.paid_total)}
                prefix={getCurrencySymbol(currency)}
                precision={2}
                valueStyle={{ color: 'var(--color-viz-positive)' }}
              />
            </Col>
            <Col xs={12} md={6}>
              <Statistic
                title={t('contract.remaining')}
                value={Number(schedule.remaining)}
                prefix={getCurrencySymbol(currency)}
                precision={2}
                valueStyle={{ color: 'var(--color-primary-500)' }}
              />
            </Col>
          </Row>
          {schedule.total_mismatch && (
            <Alert
              type="warning"
              showIcon
              message={t('contract.mismatch_warning')}
              description={t('contract.current_total_hint', { amount: schedule.contract_total })}
            />
          )}
        </>
      )}

      {/* A reader without access to approvals has nothing to lock. */}
      {schedule !== null && approvalsUnknown && (canWrite || approvalsError.status !== 403) && (
        <Alert
          type="error"
          showIcon
          message={t('pay.approvals_load_failed')}
          description={approvalsError.detail}
          action={retryButton}
        />
      )}

      <Card
        title={t('contract.schedule_details')}
        extra={
          canWrite && (
            <Space wrap>
              {selectedScheduleIds.length > 0 && !approvalsUnknown && (
                <>
                  <Button
                    icon={<ThunderboltOutlined />}
                    onClick={() => setLaunchScheduleIds(selectedScheduleIds)}
                  >
                    {t('feishu.payment.launch_merged', { count: selectedScheduleIds.length })}
                  </Button>
                  <Button
                    icon={<LinkOutlined />}
                    onClick={() => setLinkScheduleIds(selectedScheduleIds)}
                  >
                    {t('feishu.payment.link_existing')}
                  </Button>
                </>
              )}
              <Button
                type="primary"
                icon={<PlusOutlined />}
                // Saving a plan deletes the planned rows it replaces, so the buyer must
                // be able to see them first.
                disabled={schedule === null || approvalsUnknown}
                onClick={() => {
                  setEditingItem(null)
                  form.resetFields()
                  setDrawerOpen(true)
                }}
              >
                {t('contract.new_schedule')}
              </Button>
            </Space>
          )
        }
      >
        {loadError !== null ? (
          <Alert
            type="error"
            showIcon
            message={t('pay.schedule_load_failed')}
            description={loadError}
            action={retryButton}
          />
        ) : schedule === null ? (
          <Skeleton active />
        ) : hasItems ? (
          <Table
            rowKey="id"
            dataSource={schedule?.items}
            columns={columns}
            pagination={false}
            size="small"
            loading={loading}
            rowSelection={
              canWrite
                ? {
                    selectedRowKeys: selectedScheduleIds,
                    onChange: (keys) => setSelectedScheduleIds(keys as string[]),
                    getCheckboxProps: (r) => {
                      const appr = approvalByScheduleId.get(r.id)
                      const busy =
                        appr !== undefined &&
                        !['rejected', 'canceled'].includes(appr.business_stage)
                      return { disabled: r.status === 'paid' || approvalsUnknown || busy }
                    },
                  }
                : undefined
            }
          />
        ) : (
          <Typography.Text type="secondary">{t('contract.no_schedule_hint')}</Typography.Text>
        )}
      </Card>

      <FeishuPaymentApprovalModal
        open={launchScheduleIds.length > 0}
        scheduleIds={launchScheduleIds}
        onClose={() => setLaunchScheduleIds([])}
        onSubmitted={(created) => {
          setLaunchScheduleIds([])
          setSelectedScheduleIds([])
          setDetailApproval(created)
          void load()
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
          void load()
        }}
      />

      <FeishuApprovalDetailDrawer
        approval={detailApproval}
        open={detailApproval !== null}
        onClose={() => setDetailApproval(null)}
        onUpdated={(updated) => {
          setDetailApproval(updated)
          void load()
        }}
      />

      <PaymentExecuteModal
        open={executing !== null}
        item={executing}
        currency={currency}
        defaultTiming="postpaid"
        filed={executing && filedInvoices[executing.id]}
        onDiscardFiled={async () => {
          const filed = executing && filedInvoices[executing.id]
          if (filed) await discardFiled(executing, filed)
        }}
        onCancel={() => setExecuting(null)}
        onSubmit={submitExecution}
      />

      <Drawer
        title={
          editingItem
            ? t('contract.edit_schedule_title', { name: editingItem.label })
            : t('contract.new_schedule')
        }
        width={640}
        open={drawerOpen}
        onClose={closeDrawer}
        extra={
          <Space>
            <Button disabled={saving} onClick={closeDrawer}>
              {t('button.cancel')}
            </Button>
            <Button type="primary" loading={saving} onClick={() => void handleSave()}>
              {t('button.save')}
            </Button>
          </Space>
        }
      >
        <Alert
          type="info"
          showIcon
          message={
            editingItem ? t('contract.edit_schedule_help') : t('contract.schedule_form_help')
          }
          style={{ marginBottom: 16 }}
        />
        {!editingItem && (
          <div style={{ marginBottom: 16 }}>
            <Typography.Text type="secondary">{t('contract.tpl_title')}</Typography.Text>
            <Space wrap style={{ marginTop: 8, display: 'flex' }}>
              {SCHEDULE_TEMPLATES.map((template) => (
                <Button key={template.key} size="small" onClick={() => applyTemplate(template)}>
                  {t(template.labelKey)}
                </Button>
              ))}
            </Space>
          </div>
        )}
        <Form form={form} layout="vertical">
          <Form.List name="items" initialValue={[{}]}>
            {(fields, { add, remove }) => (
              <>
                {fields.map((field) => (
                  <Card
                    key={field.key}
                    size="small"
                    style={{ marginBottom: 12 }}
                    title={
                      editingItem
                        ? t('contract.installment_n', { n: editingItem.installment_no })
                        : t('contract.installment_n', { n: field.name + 1 })
                    }
                    extra={
                      !editingItem && fields.length > 1 ? (
                        <Button
                          size="small"
                          danger
                          icon={<DeleteOutlined />}
                          onClick={() => remove(field.name)}
                        />
                      ) : null
                    }
                  >
                    <Row gutter={12}>
                      <Col span={12}>
                        <Form.Item
                          {...field}
                          name={[field.name, 'label']}
                          label={t('contract.installment_label')}
                          rules={[{ required: true, message: t('validation.required') }]}
                        >
                          <Input placeholder={t('contract.label_placeholder')} />
                        </Form.Item>
                      </Col>
                      <Col span={12}>
                        <Form.Item
                          {...field}
                          name={[field.name, 'planned_amount']}
                          label={t('contract.planned_amount')}
                          rules={[{ required: true, message: t('validation.required') }]}
                        >
                          <InputNumber
                            style={{ width: '100%' }}
                            min={0}
                            // Order totals may carry fractions of a cent.
                            precision={baseAmount === null || isWholeCents(baseAmount) ? 2 : 4}
                            prefix={getCurrencySymbol(currency)}
                          />
                        </Form.Item>
                      </Col>
                    </Row>
                    <Row gutter={12}>
                      <Col span={12}>
                        <Form.Item
                          {...field}
                          name={[field.name, 'planned_date']}
                          label={t('contract.planned_date')}
                        >
                          <DatePicker style={{ width: '100%' }} />
                        </Form.Item>
                      </Col>
                      <Col span={12}>
                        <Form.Item
                          {...field}
                          name={[field.name, 'trigger_type']}
                          label={t('contract.trigger_type')}
                          initialValue="fixed_date"
                        >
                          <Select
                            options={[
                              { value: 'fixed_date', label: t('contract.trigger_fixed_date') },
                              { value: 'milestone', label: t('contract.trigger_milestone') },
                              { value: 'invoice_received', label: t('contract.trigger_invoice') },
                              { value: 'acceptance', label: t('contract.trigger_acceptance') },
                            ]}
                          />
                        </Form.Item>
                      </Col>
                    </Row>
                    <Form.Item
                      {...field}
                      name={[field.name, 'trigger_description']}
                      label={t('contract.trigger_desc')}
                    >
                      <Input placeholder={t('contract.trigger_desc_placeholder')} />
                    </Form.Item>
                  </Card>
                ))}
                {!editingItem && (
                  <Button type="dashed" onClick={() => add()} block icon={<PlusOutlined />}>
                    {t('contract.add_installment')}
                  </Button>
                )}
              </>
            )}
          </Form.List>
        </Form>
      </Drawer>
    </Space>
  )
}
