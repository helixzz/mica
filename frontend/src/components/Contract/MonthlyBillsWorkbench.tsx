import {
  CalendarOutlined,
  CheckOutlined,
  EditOutlined,
  FileExcelOutlined,
  LeftOutlined,
  MoreOutlined,
  PaperClipOutlined,
  RightOutlined,
  UploadOutlined,
} from '@ant-design/icons'
import {
  Button,
  Dropdown,
  Input,
  InputNumber,
  Modal,
  Segmented,
  Space,
  Table,
  Tag,
  Typography,
  Upload,
  message,
  theme,
} from 'antd'
import type { ColumnsType } from 'antd/es/table'
import dayjs from 'dayjs'
import { useCallback, useEffect, useId, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'

import { api, type MonthlyBill } from '@/api'
import { extractError } from '@/api/client'
import { useAuth } from '@/auth/useAuth'
import { DocumentPreview } from '@/components/DocumentPreview'
import { FeishuPaymentApprovalModal } from '@/components/FeishuPayment/FeishuPaymentApprovalModal'
import { ResourcePreviewLink } from '@/components/ResourcePreview'
import { MonoId, MonoNum } from '@/components/ui/Mono'
import { StatusTag } from '@/components/ui/StatusTag'
import { fmtAmount, fmtAmountNode } from '@/utils/format'
import { canGeneratePaymentForm, downloadFinancePaymentForm } from '@/utils/paymentForm'
import { showUndoToast } from '@/utils/undo'

const { Text } = Typography

export interface MonthlyBillsWorkbenchProps {
  /** Optional contract filter when embedded inside ContractDetail. */
  contractId?: string
  onCountChange?: (pendingCount: number) => void
}

/** Waits for its owner: not confirmed yet, or sent back by the exception approval. */
function needsAction(b: MonthlyBill): boolean {
  return (
    b.status !== 'paid' &&
    (!b.service_confirmed_at ||
      b.exception_status === 'returned' ||
      b.exception_status === 'rejected')
  )
}

/** Confirmed, cleared and not in a payment approval yet. */
function isPayable(b: MonthlyBill): boolean {
  return (
    b.status !== 'paid' &&
    !b.feishu_approval_stage &&
    Boolean(b.service_confirmed_at) &&
    !['pending_approval', 'rejected', 'returned'].includes(b.exception_status)
  )
}

function billSortWeight(b: MonthlyBill): number {
  if (b.exception_status === 'returned' || b.exception_status === 'rejected') return 0
  if (!b.service_confirmed_at && b.status !== 'paid') return 1
  if (b.exception_status === 'pending_approval') return 2
  if (b.status !== 'paid' && !b.feishu_approval_stage) return 3
  if (b.feishu_approval_stage && b.status !== 'paid') return 4
  return 5
}

export function MonthlyBillsWorkbench({
  contractId,
  onCountChange,
}: MonthlyBillsWorkbenchProps) {
  const { t } = useTranslation()
  const baseId = useId()
  const { token } = theme.useToken()
  const { user } = useAuth()
  const isProcurement = ['admin', 'it_buyer', 'procurement_mgr'].includes(user?.role ?? '')
  const canGenPaymentForm = canGeneratePaymentForm(user?.role)
  const canConfirmRow = useCallback(
    (b: MonthlyBill) =>
      isProcurement ||
      Boolean(
        user?.id &&
          (b.owner_id === user.id || (b.collaborator_ids ?? []).includes(user.id)),
      ),
    [isProcurement, user?.id],
  )

  const [month, setMonth] = useState<string>(() => dayjs().format('YYYY-MM'))
  const [filter, setFilter] = useState<'all' | 'pending' | 'exception'>('all')
  const [rows, setRows] = useState<MonthlyBill[]>([])
  const [loading, setLoading] = useState(false)
  const [selectedIds, setSelectedIds] = useState<string[]>([])
  const [busyId, setBusyId] = useState<string | null>(null)

  // Usage / Revise confirmation modal state
  const [confirmingBill, setConfirmingBill] = useState<MonthlyBill | null>(null)
  const [modalAmount, setModalAmount] = useState<number | null>(null)
  const [modalBillingPeriod, setModalBillingPeriod] = useState('')
  const [modalBillNumber, setModalBillNumber] = useState('')
  const [modalNote, setModalNote] = useState('')
  const [modalDocId, setModalDocId] = useState<string | null>(null)
  const [modalSaving, setModalSaving] = useState(false)

  // Standalone billing_period edit modal (works even after confirmation or in batch)
  const [editingPeriodBill, setEditingPeriodBill] = useState<MonthlyBill | null>(null)
  const [periodInput, setPeriodInput] = useState('')
  const [periodSaving, setPeriodSaving] = useState(false)

  // Preview & Feishu Payment modal
  const [previewDocId, setPreviewDocId] = useState<string | null>(null)
  const [feishuScheduleIds, setFeishuScheduleIds] = useState<string[]>([])

  const load = useCallback(async () => {
    setLoading(true)
    try {
      const data = await api.listRecurringBills(
        contractId ? { contract_id: contractId } : { billing_period: month },
      )
      setRows(data)
      if (onCountChange) {
        onCountChange(data.filter(needsAction).length)
      }
    } catch (e) {
      void message.error(extractError(e).detail || t('error.unexpected'))
    } finally {
      setLoading(false)
    }
  }, [contractId, month, onCountChange, t])

  useEffect(() => {
    void load()
  }, [load])

  const filtered = useMemo(() => {
    const list = rows.filter((b) => {
      if (filter === 'pending') {
        return needsAction(b)
      }
      if (filter === 'exception') {
        return ['pending_approval', 'rejected', 'returned', 'warn_only'].includes(
          b.exception_status,
        )
      }
      return true
    })
    return [...list].sort((a, b) => billSortWeight(a) - billSortWeight(b))
  }, [rows, filter])

  const confirmedCount = useMemo(
    () => rows.filter((r) => Boolean(r.service_confirmed_at) || r.status === 'paid').length,
    [rows],
  )

  const handleQuickConfirmFixed = async (bill: MonthlyBill) => {
    setBusyId(bill.schedule_id)
    try {
      await api.confirmServiceBill(bill.schedule_id, {})
      await load()
      showUndoToast(
        t('recurring.confirmed_undo_msg', { title: bill.contract_title }),
        () => {
          void api
            .unconfirmServiceBill(bill.schedule_id)
            .catch((e) => message.error(extractError(e).detail))
            // A refusal means the bill has moved on, so reload either way.
            .then(() => load())
        },
        5,
      )
    } catch (e) {
      void message.error(extractError(e).detail || t('error.unexpected'))
    } finally {
      setBusyId(null)
    }
  }

  const openConfirmModal = (bill: MonthlyBill) => {
    setConfirmingBill(bill)
    setModalAmount(Number(bill.confirmed_amount ?? bill.planned_amount) || null)
    setModalBillingPeriod(bill.billing_period || '')
    setModalBillNumber(bill.bill_number || '')
    setModalNote(bill.service_confirm_note || '')
    setModalDocId(bill.bill_document_id || null)
  }

  const openPeriodModal = (bill: MonthlyBill) => {
    setEditingPeriodBill(bill)
    setPeriodInput(bill.billing_period || '')
  }

  const submitPeriodModal = async () => {
    if (!editingPeriodBill) return
    const trimmed = periodInput.trim()
    if (!/^\d{4}(-\d{2}|-Q[1-4])?$/.test(trimmed)) {
      void message.warning(t('recurring.period_format_hint'))
      return
    }
    setPeriodSaving(true)
    try {
      await api.updateBillBillingPeriod(editingPeriodBill.schedule_id, trimmed)
      void message.success(t('recurring.period_updated'))
      setEditingPeriodBill(null)
      await load()
    } catch (e) {
      void message.error(extractError(e).detail || t('error.unexpected'))
    } finally {
      setPeriodSaving(false)
    }
  }

  const handleBatchShiftPeriod = async (offset: number) => {
    const editable = rows
      .filter((r) => selectedIds.includes(r.schedule_id) && r.status !== 'paid' && canConfirmRow(r))
      .map((r) => r.schedule_id)
    if (editable.length === 0) return
    try {
      await api.batchUpdateBillingPeriods({ schedule_ids: editable, month_offset: offset })
      void message.success(t('recurring.batch_period_shifted', { count: editable.length }))
      setSelectedIds([])
      await load()
    } catch (e) {
      void message.error(extractError(e).detail || t('error.unexpected'))
    }
  }

  const modalExceedsCap = useMemo(() => {
    if (!confirmingBill || modalAmount == null) return false
    const cap = confirmingBill.monthly_budget_cap ? Number(confirmingBill.monthly_budget_cap) : 0
    return cap > 0 && modalAmount > cap
  }, [confirmingBill, modalAmount])

  const submitConfirmModal = async () => {
    if (!confirmingBill) return
    if (modalAmount == null || modalAmount <= 0) {
      void message.warning(t('recurring.enter_valid_amount'))
      return
    }
    if (modalExceedsCap && !modalNote.trim()) {
      void message.warning(t('recurring.over_cap_note_required'))
      return
    }
    setModalSaving(true)
    try {
      const cleanPeriod = modalBillingPeriod.trim()
      if (cleanPeriod && !/^\d{4}(-\d{2}|-Q[1-4])?$/.test(cleanPeriod)) {
        void message.warning(t('recurring.period_format_hint'))
        setModalSaving(false)
        return
      }
      await api.confirmServiceBill(confirmingBill.schedule_id, {
        confirmed_amount: modalAmount,
        billing_period: cleanPeriod || null,
        bill_number: modalBillNumber.trim() || null,
        bill_document_id: modalDocId,
        note: modalNote.trim() || null,
      })
      void message.success(t('message.action_success'))
      setConfirmingBill(null)
      await load()
    } catch (e) {
      void message.error(extractError(e).detail || t('error.unexpected'))
    } finally {
      setModalSaving(false)
    }
  }

  const handleBatchConfirm = async () => {
    const fixedPending = rows
      .filter(
        (r) =>
          selectedIds.includes(r.schedule_id) &&
          canConfirmRow(r) &&
          r.billing_mode === 'fixed' &&
          !r.service_confirmed_at &&
          r.status !== 'paid',
      )
      .map((r) => r.schedule_id)
    if (fixedPending.length === 0) {
      void message.info(t('recurring.select_fixed_to_confirm'))
      return
    }
    try {
      await api.batchConfirmRecurringBills({ schedule_ids: fixedPending })
      void message.success(t('recurring.batch_confirmed', { count: fixedPending.length }))
      setSelectedIds([])
      await load()
    } catch (e) {
      void message.error(extractError(e).detail || t('error.unexpected'))
    }
  }

  const selectedPayableIds = useMemo(
    () =>
      rows
        .filter((r) => selectedIds.includes(r.schedule_id) && isPayable(r))
        .map((r) => r.schedule_id),
    [rows, selectedIds],
  )

  const renderLinearStatus = (b: MonthlyBill) => {
    if (b.status === 'paid') {
      return (
        <div>
          <StatusTag state="success" variant="dot">
            {t('status.paid')}
          </StatusTag>
          {!b.invoice_id && (
            <div style={{ fontSize: 11, color: token.colorWarning }}>
              {t('recurring.pending_invoice_tag')}
            </div>
          )}
        </div>
      )
    }
    if (b.feishu_approval_stage) {
      return (
        <div>
          <StatusTag state="progress" variant="dot">
            {t('recurring.status_paying')}
          </StatusTag>
          {b.feishu_approval_serial && (
            <div style={{ fontSize: 11 }}>
              <MonoId>{b.feishu_approval_serial}</MonoId>
            </div>
          )}
        </div>
      )
    }
    if (b.exception_status === 'pending_approval') {
      return (
        <StatusTag state="progress" variant="dot">
          {t('recurring.status_exc_pending')}
        </StatusTag>
      )
    }
    if (b.exception_status === 'returned' || b.exception_status === 'rejected') {
      return (
        <div>
          <StatusTag state="error" variant="dot">
            {b.exception_status === 'returned' ? t('status.returned') : t('status.rejected')}
          </StatusTag>
          {b.service_confirm_note && (
            <div
              style={{
                fontSize: 11,
                color: token.colorTextSecondary,
                maxWidth: 150,
                overflow: 'hidden',
                textOverflow: 'ellipsis',
                whiteSpace: 'nowrap',
              }}
            >
              {b.service_confirm_note}
            </div>
          )}
        </div>
      )
    }
    if (b.service_confirmed_at) {
      const isProxy =
        Boolean(b.service_confirmed_by_name && b.owner_name) &&
        b.service_confirmed_by_name !== b.owner_name
      return (
        <div>
          <StatusTag state="info" variant="dot">
            {t('recurring.status_ready_pay')}
          </StatusTag>
          {isProxy && (
            <div style={{ fontSize: 11, color: token.colorTextTertiary }}>
              {t('recurring.confirmed_by_proxy', { name: b.service_confirmed_by_name })}
            </div>
          )}
        </div>
      )
    }
    return (
      <StatusTag state="warning" variant="dot">
        {t('recurring.status_unconfirmed')}
      </StatusTag>
    )
  }

  const columns: ColumnsType<MonthlyBill> = [
    {
      title: t('recurring.col_service'),
      render: (_, b) => (
        <div>
          <Space size={6}>
            <ResourcePreviewLink
              type="contract"
              variant="primary"
              id={b.contract_id}
              label={b.contract_title}
              mono={false}
            />
            {b.service_category && (
              <Tag style={{ marginInlineEnd: 0, fontSize: 11 }}>
                {t(`recurring.cat_${b.service_category}` as 'recurring.cat_idc')}
              </Tag>
            )}
          </Space>
          <div style={{ fontSize: 12, color: token.colorTextTertiary }}>
            {b.supplier_name}
            {b.owner_name ? ` · ${b.owner_name}` : ''}
            {b.bill_number ? (
              <>
                {' · '}
                <MonoId>{b.bill_number}</MonoId>
              </>
            ) : null}
          </div>
        </div>
      ),
    },
      {
      title: t('recurring.col_period'),
      width: 130,
      render: (_, b) => (
        <div>
          <Space size={4}>
            <MonoNum>{b.billing_period || `#${b.installment_no}`}</MonoNum>
            {canConfirmRow(b) && b.status !== 'paid' && (
              <Button
                type="text"
                size="small"
                icon={<EditOutlined style={{ fontSize: 11 }} />}
                onClick={() => openPeriodModal(b)}
                aria-label={t('recurring.edit_billing_period')}
                style={{ padding: '0 4px', height: 20 }}
              />
            )}
          </Space>
          {b.planned_date && (
            <div style={{ fontSize: 11, color: token.colorTextTertiary }}>
              <MonoNum>{b.planned_date.slice(5)}</MonoNum>
            </div>
          )}
        </div>
      ),
    },
    {
      title: t('recurring.col_amount'),
      width: 175,
      align: 'right',
      render: (_, b) => {
        const cap = b.monthly_budget_cap ? Number(b.monthly_budget_cap) : 0
        const eff = Number(b.effective_amount || 0)
        const overCap = cap > 0 && eff > cap
        return (
          <div>
            <div style={{ fontWeight: b.service_confirmed_at ? 500 : 400 }}>
              {fmtAmountNode(b.effective_amount, b.currency)}
            </div>
            <div
              style={{
                fontSize: 11,
                color: overCap ? token.colorError : token.colorTextTertiary,
              }}
            >
              {overCap
                ? t('recurring.over_cap_diff', {
                    diff: fmtAmount(eff - cap, b.currency),
                  })
                : b.billing_mode === 'fixed'
                  ? t('recurring.mode_fixed')
                  : cap > 0
                    ? `${t('recurring.cap_short')} ${fmtAmount(cap, b.currency)}`
                    : t('recurring.mode_usage')}
            </div>
          </div>
        )
      },
    },
    {
      title: t('field.status'),
      width: 155,
      render: (_, b) => renderLinearStatus(b),
    },
    {
      title: t('recurring.col_docs'),
      width: 86,
      render: (_, b) =>
        b.bill_document_id ? (
          <Button
            type="link"
            size="small"
            icon={<PaperClipOutlined />}
            style={{ padding: 0 }}
            onClick={() => setPreviewDocId(b.bill_document_id)}
          >
            {t('recurring.doc_bill')}
          </Button>
        ) : (
          <Text type="secondary">—</Text>
        ),
    },
    {
      title: t('field.actions'),
      width: 150,
      render: (_, b) => {
        const rowCanConfirm = canConfirmRow(b)
        const canConfirm = rowCanConfirm && !b.feishu_approval_stage && needsAction(b)
        const canPay = isProcurement && isPayable(b)

        const moreItems = [
          ...(canGenPaymentForm
            ? [
                {
                  key: 'payment_form',
                  icon: <FileExcelOutlined />,
                  label: t('contract.generate_payment_form'),
                  onClick: () => void downloadFinancePaymentForm(b.schedule_id, t),
                },
              ]
            : []),
          ...(rowCanConfirm && b.status !== 'paid'
            ? [
                {
                  key: 'edit_period',
                  icon: <CalendarOutlined />,
                  label: t('recurring.edit_billing_period'),
                  onClick: () => openPeriodModal(b),
                },
              ]
            : []),
          ...(canConfirm && b.billing_mode === 'fixed'
            ? [
                {
                  key: 'adjust',
                  icon: <EditOutlined />,
                  label: t('recurring.adjust_and_confirm'),
                  onClick: () => openConfirmModal(b),
                },
              ]
            : []),
          ...(b.service_confirmed_at && b.status !== 'paid' && !b.feishu_approval_stage && rowCanConfirm
            ? [
                {
                  key: 'unconfirm',
                  label: t('recurring.undo_confirm'),
                  onClick: () =>
                    void api
                      .unconfirmServiceBill(b.schedule_id)
                      .then(() => load())
                      .catch((e) => message.error(extractError(e).detail)),
                },
              ]
            : []),
        ]

        return (
          <Space size={4}>
            {canPay ? (
              <Button
                type="primary"
                size="small"
                onClick={() => setFeishuScheduleIds([b.schedule_id])}
              >
                {t('recurring.btn_pay')}
              </Button>
            ) : canConfirm ? (
              b.billing_mode === 'fixed' && !b.service_confirmed_at ? (
                <Button
                  type="primary"
                  size="small"
                  icon={<CheckOutlined />}
                  loading={busyId === b.schedule_id}
                  onClick={() => void handleQuickConfirmFixed(b)}
                >
                  {t('recurring.btn_confirm')}
                </Button>
              ) : (
                <Button type="primary" size="small" onClick={() => openConfirmModal(b)}>
                  {b.exception_status === 'returned' || b.exception_status === 'rejected'
                    ? t('recurring.btn_resubmit')
                    : t('recurring.btn_verify_amount')}
                </Button>
              )
            ) : (
              <Text type="secondary" style={{ fontSize: 12 }}>
                —
              </Text>
            )}
            {moreItems.length > 0 && (
              <Dropdown menu={{ items: moreItems }} trigger={['click']}>
                <Button type="text" size="small" icon={<MoreOutlined />} />
              </Dropdown>
            )}
          </Space>
        )
      },
    },
  ]

  return (
    <Space direction="vertical" size={12} style={{ width: '100%' }}>
      {/* Single-line toolbar (no giant KPI cards) */}
      <div
        style={{
          display: 'flex',
          justifyContent: 'space-between',
          alignItems: 'center',
          flexWrap: 'wrap',
          gap: 10,
        }}
      >
        <Space wrap>
          {!contractId && (
            <Space size={4}>
              <Button
                size="small"
                icon={<LeftOutlined />}
                onClick={() =>
                  setMonth((m) => dayjs(`${m}-01`).subtract(1, 'month').format('YYYY-MM'))
                }
              />
              <MonoNum style={{ fontSize: 14, fontWeight: 600, padding: '0 6px' }}>{month}</MonoNum>
              <Button
                size="small"
                icon={<RightOutlined />}
                onClick={() => setMonth((m) => dayjs(`${m}-01`).add(1, 'month').format('YYYY-MM'))}
              />
            </Space>
          )}
          <Segmented
            size="small"
            value={filter}
            onChange={(v) => setFilter(v as 'all' | 'pending' | 'exception')}
            options={[
              { label: `${t('insights.filter_all')} (${rows.length})`, value: 'all' },
              { label: t('recurring.filter_pending'), value: 'pending' },
              { label: t('recurring.filter_exception'), value: 'exception' },
            ]}
          />
        </Space>

        <Space wrap>
          <Text type="secondary" style={{ fontSize: 12 }}>
            <MonoNum>
              {t('recurring.confirmed_progress', { done: confirmedCount, total: rows.length })}
            </MonoNum>
          </Text>
          {selectedIds.length > 0 &&
            rows.some((r) => selectedIds.includes(r.schedule_id) && canConfirmRow(r) && r.status !== 'paid') && (
              <Button size="small" icon={<CalendarOutlined />} onClick={() => void handleBatchShiftPeriod(-1)}>
                {t('recurring.btn_shift_period_minus1')}
              </Button>
            )}
          {selectedIds.length > 0 &&
            rows.some((r) => selectedIds.includes(r.schedule_id) && canConfirmRow(r)) && (
            <Button size="small" onClick={() => void handleBatchConfirm()}>
              {t('recurring.btn_batch_confirm', { count: selectedIds.length })}
            </Button>
          )}
          {selectedPayableIds.length > 0 && isProcurement && (
            <Button
              type="primary"
              size="small"
              onClick={() => setFeishuScheduleIds(selectedPayableIds)}
            >
              {t('recurring.btn_merge_pay', { count: selectedPayableIds.length })}
            </Button>
          )}
        </Space>
      </div>

      <Table
        rowKey="schedule_id"
        size="small"
        loading={loading}
        dataSource={filtered}
        columns={columns}
        pagination={false}
        rowSelection={{
          selectedRowKeys: selectedIds,
          onChange: (keys) => setSelectedIds(keys.map(String)),
        }}
      />

      {/* Usage / Revise confirmation modal */}
      <Modal
        open={confirmingBill !== null}
        width={480}
        title={
          confirmingBill
            ? `${confirmingBill.contract_title} · ${confirmingBill.billing_period || ''}`
            : ''
        }
        onCancel={() => setConfirmingBill(null)}
        onOk={() => void submitConfirmModal()}
        confirmLoading={modalSaving}
        okText={t('recurring.btn_confirm')}
        cancelText={t('button.cancel')}
        destroyOnHidden
      >
        {confirmingBill && (
          <Space direction="vertical" size={12} style={{ width: '100%', marginTop: 8 }}>
            <div>
              <div style={{ fontSize: 12, marginBottom: 4 }}>
                <label htmlFor={`${baseId}-amount`}>{t('recurring.confirmed_amount_label')}</label> (
                {confirmingBill.currency}) *
              </div>
              <InputNumber
                id={`${baseId}-amount`}
                style={{ width: '100%' }}
                min={0}
                value={modalAmount ?? undefined}
                onChange={(v) => setModalAmount(v != null ? Number(v) : null)}
              />
              {modalExceedsCap && (
                <Text type="danger" style={{ fontSize: 12, display: 'block', marginTop: 4 }}>
                  {t('recurring.live_over_cap_hint', {
                    cap: fmtAmount(confirmingBill.monthly_budget_cap, confirmingBill.currency),
                  })}
                </Text>
              )}
            </div>

            <div>
              <div style={{ fontSize: 12, marginBottom: 4 }}>
                <label htmlFor={`${baseId}-period`}>{t('recurring.billing_period_label')}</label>
              </div>
              <Input
                id={`${baseId}-period`}
                value={modalBillingPeriod}
                onChange={(e) => setModalBillingPeriod(e.target.value)}
                placeholder="2026-11"
              />
              <Text type="secondary" style={{ fontSize: 12, display: 'block', marginTop: 2 }}>
                {t('recurring.billing_period_hint')}
              </Text>
            </div>

            <div>
              <div style={{ fontSize: 12, marginBottom: 4 }}>
                <label htmlFor={`${baseId}-number`}>{t('recurring.bill_number_label')}</label>
              </div>
              <Input
                id={`${baseId}-number`}
                value={modalBillNumber}
                onChange={(e) => setModalBillNumber(e.target.value)}
                placeholder={t('recurring.bill_number_auto_hint')}
              />
            </div>

            <div>
              <div style={{ fontSize: 12, marginBottom: 4 }}>
                {t('recurring.bill_doc_upload')}
              </div>
              <Upload
                accept=".pdf,.jpg,.jpeg,.png,.xlsx,.csv"
                showUploadList={false}
                beforeUpload={async (file) => {
                  try {
                    const doc = await api.uploadDocument(file, 'general')
                    setModalDocId(doc.id)
                    void message.success(t('recurring.bill_doc_uploaded'))
                  } catch (e) {
                    void message.error(extractError(e).detail || t('error.unexpected'))
                  }
                  return false
                }}
              >
                <Button size="small" icon={<UploadOutlined />}>
                  {modalDocId ? t('recurring.bill_doc_replace') : t('recurring.bill_doc_choose')}
                </Button>
              </Upload>
            </div>

            <div>
              <div style={{ fontSize: 12, marginBottom: 4 }}>
                <label htmlFor={`${baseId}-note`}>{t('recurring.confirm_note_label')}</label>
                {modalExceedsCap ? ' *' : ''}
              </div>
              <Input.TextArea
                id={`${baseId}-note`}
                rows={2}
                value={modalNote}
                onChange={(e) => setModalNote(e.target.value)}
                placeholder={t('recurring.confirm_note_placeholder')}
              />
            </div>
          </Space>
        )}
      </Modal>

      <Modal
        open={editingPeriodBill !== null}
        width={420}
        title={
          editingPeriodBill
            ? `${t('recurring.edit_billing_period')} · ${editingPeriodBill.contract_title}`
            : ''
        }
        onCancel={() => setEditingPeriodBill(null)}
        onOk={() => void submitPeriodModal()}
        confirmLoading={periodSaving}
        okText={t('button.save')}
        cancelText={t('button.cancel')}
        destroyOnHidden
      >
        {editingPeriodBill && (
          <Space direction="vertical" size={8} style={{ width: '100%', marginTop: 8 }}>
            <label htmlFor={`${baseId}-new-period`} style={{ fontSize: 12 }}>
              {t('recurring.billing_period_label')}
            </label>
            <Input
              id={`${baseId}-new-period`}
              value={periodInput}
              onChange={(e) => setPeriodInput(e.target.value)}
              placeholder="2026-11"
              onPressEnter={() => void submitPeriodModal()}
            />
            <Text type="secondary" style={{ fontSize: 12 }}>
              {t('recurring.billing_period_hint')}
            </Text>
          </Space>
        )}
      </Modal>

      <DocumentPreview
        documentId={previewDocId}
        title={t('recurring.doc_bill')}
        open={previewDocId !== null}
        onClose={() => setPreviewDocId(null)}
      />

      <FeishuPaymentApprovalModal
        open={feishuScheduleIds.length > 0}
        scheduleIds={feishuScheduleIds}
        onClose={() => setFeishuScheduleIds([])}
        onSubmitted={() => {
          setFeishuScheduleIds([])
          setSelectedIds([])
          void load()
        }}
      />
    </Space>
  )
}
