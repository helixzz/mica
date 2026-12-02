import { LinkOutlined } from '@ant-design/icons'
import { Input, Modal, Space, Switch, Table, Typography, message } from 'antd'
import type { ColumnsType } from 'antd/es/table'
import dayjs from 'dayjs'
import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'

import { extractError } from '@/api/client'
import {
  feishuPaymentApi,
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

export function LinkFeishuApprovalModal({
  open,
  scheduleIds,
  onClose,
  onLinked,
}: LinkFeishuApprovalModalProps) {
  const { t } = useTranslation()
  const [onlyMine, setOnlyMine] = useState(true)
  const [loading, setLoading] = useState(false)
  const [submitting, setSubmitting] = useState(false)
  const [rows, setRows] = useState<UnlinkedRemoteApproval[]>([])
  const [selectedCode, setSelectedCode] = useState('')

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
  }, [open, onlyMine])

  const handleOk = async () => {
    const code = selectedCode.trim()
    if (!code) {
      void message.warning(t('feishu.payment.link_select_required'))
      return
    }
    setSubmitting(true)
    try {
      const linked = await feishuPaymentApi.linkExisting(code, scheduleIds)
      void message.success(t('feishu.payment.link_success'))
      setSelectedCode('')
      onLinked(linked)
    } catch (e) {
      void message.error(extractError(e).detail)
    } finally {
      setSubmitting(false)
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
              <Typography.Text type="secondary" style={{ fontSize: 11 }}>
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
      onCancel={onClose}
      onOk={handleOk}
      confirmLoading={submitting}
      okText={t('feishu.payment.link_btn')}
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
            onChange={(e) => setSelectedCode(e.target.value)}
            placeholder={t('feishu.payment.link_manual_code')}
          />
        </div>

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
            onChange: (keys) => setSelectedCode(String(keys[0] || '')),
          }}
        />
      </Space>
    </Modal>
  )
}
