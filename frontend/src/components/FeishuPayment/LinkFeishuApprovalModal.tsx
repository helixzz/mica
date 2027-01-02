import { LinkOutlined } from '@ant-design/icons'
import { Alert, Input, Modal, Space, Switch, Table, Typography, message } from 'antd'
import type { ColumnsType } from 'antd/es/table'
import { isAxiosError } from 'axios'
import dayjs from 'dayjs'
import { useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'

import { extractError } from '@/api/client'
import {
  feishuPaymentApi,
  type FeishuApprovalLinkCheck,
  type FeishuPaymentApproval,
  type UnlinkedRemoteApproval,
} from '@/api/feishuPayment'
import { MonoId } from '@/components/ui/Mono'
import { fmtAmountNode } from '@/utils/format'

import { FeishuApprovalStageTag } from './FeishuApprovalStageTag'

export interface LinkFeishuApprovalModalProps {
  open: boolean
  scheduleIds: string[]
  onClose: () => void
  onLinked: (approval: FeishuPaymentApproval) => void
}

/** The backend links an approval that differs only after the user has seen the differences. */
function needsConfirmation(e: unknown): boolean {
  return (
    isAxiosError<{ code?: string }>(e) &&
    e.response?.data?.code === 'feishu.link_confirmation_required'
  )
}

function Totals({ totals }: { totals: Record<string, string> }) {
  return (
    <Space size={8} wrap>
      {Object.entries(totals).map(([currency, amount]) => (
        <span key={currency}>{fmtAmountNode(amount, currency)}</span>
      ))}
    </Space>
  )
}

export function LinkFeishuApprovalModal({
  open,
  scheduleIds,
  onClose,
  onLinked,
}: LinkFeishuApprovalModalProps) {
  const { t } = useTranslation()
  const [onlyMine, setOnlyMine] = useState(true)
  const [loading, setLoading] = useState(false)
  // 'linking' cannot be abandoned, the approval is being bound. 'checking' asks what differs.
  const [step, setStep] = useState<'idle' | 'checking' | 'linking'>('idle')
  const [rows, setRows] = useState<UnlinkedRemoteApproval[]>([])
  const [selectedCode, setSelectedCode] = useState('')
  const [differences, setDifferences] = useState<FeishuApprovalLinkCheck | null>(null)
  // Goes up with every new target or choice, so an answer to an older one is dropped.
  const choiceRef = useRef(0)
  const target = scheduleIds.join(',')

  const choose = (code: string) => {
    choiceRef.current += 1
    setSelectedCode(code)
    setDifferences(null)
    setStep('idle')
  }

  // An approval chosen for one instalment must never be offered for the next one.
  useEffect(() => {
    choose('')
    setRows([])
  }, [open, target])

  useEffect(() => {
    if (!open) return
    let cancelled = false
    setLoading(true)
    feishuPaymentApi
      .listUnlinkedRemote({ days: 90, only_mine: onlyMine, limit: 40 })
      .then((data) => {
        if (!cancelled) setRows(data)
      })
      .catch((e) => {
        if (!cancelled) void message.error(extractError(e).detail)
      })
      .finally(() => {
        if (!cancelled) setLoading(false)
      })
    return () => {
      cancelled = true
    }
  }, [open, onlyMine, target])

  const handleOk = async () => {
    if (step !== 'idle') return
    const code = selectedCode.trim()
    if (!code) {
      void message.warning(t('feishu.payment.link_select_required'))
      return
    }
    const choice = choiceRef.current
    const isCurrent = () => choiceRef.current === choice
    setStep('linking')
    try {
      const linked = differences
        ? await feishuPaymentApi.linkExisting(code, scheduleIds, true)
        : await feishuPaymentApi.linkExisting(code, scheduleIds)
      void message.success(t('feishu.payment.link_success'))
      onLinked(linked)
    } catch (e) {
      try {
        if (!needsConfirmation(e)) throw e
        setStep('checking')
        const check = await feishuPaymentApi.checkLink(code, scheduleIds)
        if (isCurrent()) setDifferences(check)
      } catch (reason) {
        if (isCurrent()) void message.error(extractError(reason).detail)
      }
    } finally {
      if (isCurrent()) setStep('idle')
    }
  }

  const columns: ColumnsType<UnlinkedRemoteApproval> = [
    {
      title: t('feishu.payment.serial_number'),
      width: 140,
      render: (_, r) => <MonoId>{r.serial_number || r.instance_code.slice(0, 12)}</MonoId>,
    },
    {
      title: t('feishu.payment.reason'),
      dataIndex: 'reason',
      ellipsis: true,
    },
    {
      title: t('feishu.payment.amount'),
      width: 140,
      align: 'right',
      render: (_, r) => {
        const first = r.rows[0]
        if (!first) return '—'
        return (
          <Space direction="vertical" size={0} align="end">
            {fmtAmountNode(first.amount, first.currency)}
            {r.rows.length > 1 && (
              <Typography.Text type="secondary" style={{ fontSize: 12 }}>
                +{r.rows.length - 1}
              </Typography.Text>
            )}
          </Space>
        )
      },
    },
    {
      title: t('field.status'),
      width: 130,
      render: (_, r) => <FeishuApprovalStageTag stage={r.business_stage} />,
    },
    {
      title: t('field.created_at'),
      width: 110,
      render: (_, r) => (r.started_at ? dayjs(r.started_at).format('MM-DD HH:mm') : '—'),
    },
  ]

  return (
    <Modal
      open={open}
      onCancel={step === 'linking' ? undefined : onClose}
      onOk={handleOk}
      confirmLoading={step !== 'idle'}
      cancelButtonProps={{ disabled: step === 'linking' }}
      okButtonProps={{ danger: differences !== null }}
      okText={t(differences ? 'feishu.payment.link_diff_confirm' : 'feishu.payment.link_btn')}
      cancelText={t('button.cancel')}
      width={820}
      title={
        <Space>
          <LinkOutlined />
          <span>{t('feishu.payment.link_modal_title')}</span>
        </Space>
      }
    >
      <Space direction="vertical" size="middle" style={{ width: '100%' }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 12 }}>
          <Space>
            <Switch size="small" checked={onlyMine} onChange={setOnlyMine} />
            <Typography.Text>{t('feishu.payment.link_only_mine')}</Typography.Text>
          </Space>
          <Input
            style={{ maxWidth: 360 }}
            value={selectedCode}
            onChange={(e) => choose(e.target.value)}
            disabled={step === 'linking'}
            placeholder={t('feishu.payment.link_manual_code')}
          />
        </div>

        {differences && (
          <Alert
            type="warning"
            showIcon
            message={t('feishu.payment.link_diff_title')}
            description={
              <Space direction="vertical" size={2}>
                {differences.amount_differs && (
                  <>
                    <div>
                      {t('feishu.payment.link_diff_approval_amount')}{' '}
                      <Totals totals={differences.approval_totals} />
                    </div>
                    <div>
                      {t('feishu.payment.link_diff_schedule_amount')}{' '}
                      <Totals totals={differences.schedule_totals} />
                    </div>
                    <div>
                      {t('feishu.payment.link_diff_recorded_amount')}{' '}
                      <Totals totals={differences.recorded_totals} />
                    </div>
                  </>
                )}
                {differences.payee_differs && (
                  <>
                    <div>
                      {t('feishu.payment.link_diff_approval_payee')}{' '}
                      {differences.approval_payees.join(', ')}
                    </div>
                    <div>
                      {t('feishu.payment.link_diff_schedule_payee')}{' '}
                      {differences.schedule_payees.join(', ')}
                    </div>
                  </>
                )}
              </Space>
            }
          />
        )}

        <Table
          rowKey="instance_code"
          size="small"
          loading={loading}
          columns={columns}
          dataSource={rows}
          pagination={{ pageSize: 8 }}
          rowSelection={{
            type: 'radio',
            selectedRowKeys: selectedCode ? [selectedCode] : [],
            onChange: (keys) => choose(String(keys[0] || '')),
            getCheckboxProps: () => ({ disabled: step === 'linking' }),
          }}
        />
      </Space>
    </Modal>
  )
}
