import {
  DownloadOutlined,
  FileImageOutlined,
  PaperClipOutlined,
  SyncOutlined,
} from '@ant-design/icons'
import {
  Alert,
  Button,
  Card,
  Descriptions,
  Drawer,
  Space,
  Table,
  Tag,
  Timeline,
  Typography,
  message,
} from 'antd'
import type { ColumnsType } from 'antd/es/table'
import dayjs from 'dayjs'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'

import { extractError } from '@/api/client'
import {
  feishuPaymentApi,
  type FeishuPaymentApproval,
  type FeishuPaymentApprovalItemOut,
} from '@/api/feishuPayment'
import { MonoId } from '@/components/ui/Mono'
import { fmtAmountNode } from '@/utils/format'

import { FeishuApprovalStageTag } from './FeishuApprovalStageTag'

export interface FeishuApprovalDetailDrawerProps {
  approval: FeishuPaymentApproval | null
  open: boolean
  onClose: () => void
  onUpdated?: (approval: FeishuPaymentApproval) => void
}

export function FeishuApprovalDetailDrawer({
  approval,
  open,
  onClose,
  onUpdated,
}: FeishuApprovalDetailDrawerProps) {
  const { t } = useTranslation()
  const [syncing, setSyncing] = useState(false)

  const handleSync = async () => {
    if (!approval) return
    setSyncing(true)
    try {
      const updated = await feishuPaymentApi.syncApproval(approval.id)
      void message.success(t('feishu.payment.sync_success'))
      onUpdated?.(updated)
    } catch (e) {
      void message.error(extractError(e).detail)
    } finally {
      setSyncing(false)
    }
  }

  const itemColumns: ColumnsType<FeishuPaymentApprovalItemOut> = [
    {
      title: t('feishu.payment.contract_number'),
      render: (_, r) =>
        r.contract_number ? <MonoId>{r.contract_number}</MonoId> : r.po_number ? <MonoId>{r.po_number}</MonoId> : '—',
    },
    {
      title: t('feishu.payment.project_name'),
      dataIndex: 'project_name',
      ellipsis: true,
    },
    {
      title: t('feishu.payment.amount'),
      align: 'right',
      render: (_, r) => fmtAmountNode(r.amount, r.currency),
    },
    {
      title: t('field.payment_number'),
      render: (_, r) => (r.payment_number ? <MonoId>{r.payment_number}</MonoId> : '—'),
    },
  ]

  const fmtDt = (iso?: string | null) => (iso ? dayjs(iso).format('YYYY-MM-DD HH:mm') : '—')

  return (
    <Drawer
      open={open}
      onClose={onClose}
      width={680}
      title={t('feishu.payment.detail_drawer_title')}
      extra={
        approval && (
          <Button icon={<SyncOutlined spin={syncing} />} loading={syncing} onClick={handleSync}>
            {t('feishu.payment.sync_now')}
          </Button>
        )
      }
    >
      {approval && (
        <Space direction="vertical" size="middle" style={{ width: '100%' }}>
          {approval.sync_error && (
            <Alert type="warning" showIcon message={approval.sync_error} />
          )}

          <Descriptions column={2} size="small" bordered>
            <Descriptions.Item label={t('feishu.payment.serial_number')}>
              {approval.serial_number ? (
                <MonoId>{approval.serial_number}</MonoId>
              ) : (
                <MonoId>{approval.instance_code}</MonoId>
              )}
            </Descriptions.Item>
            <Descriptions.Item label={t('field.status')}>
              <Space size={4}>
                <FeishuApprovalStageTag stage={approval.business_stage} />
                <Tag>{t(`feishu.payment.source_${approval.source}` as 'feishu.payment.source_mica')}</Tag>
              </Space>
            </Descriptions.Item>
            <Descriptions.Item label={t('feishu.payment.current_node')}>
              {approval.current_node_name || '—'}
            </Descriptions.Item>
            <Descriptions.Item label={t('feishu.payment.initiator')}>
              {approval.initiator_name || '—'}
            </Descriptions.Item>
            <Descriptions.Item label={t('feishu.payment.paid_at')}>
              {fmtDt(approval.paid_at)}
            </Descriptions.Item>
            <Descriptions.Item label={t('feishu.payment.completed_at')}>
              {fmtDt(approval.completed_at)}
            </Descriptions.Item>
            <Descriptions.Item label={t('feishu.payment.deadline')}>
              {approval.payment_deadline || '—'}
            </Descriptions.Item>
            <Descriptions.Item label={t('feishu.payment.last_synced_at')}>
              {fmtDt(approval.last_synced_at)}
            </Descriptions.Item>
            <Descriptions.Item label={t('feishu.payment.reason')} span={2}>
              <Typography.Paragraph style={{ margin: 0, whiteSpace: 'pre-wrap' }}>
                {approval.reason || '—'}
              </Typography.Paragraph>
            </Descriptions.Item>
          </Descriptions>

          <Card size="small" title={t('feishu.payment.items_section')}>
            <Table
              rowKey="id"
              size="small"
              pagination={false}
              columns={itemColumns}
              dataSource={approval.items}
            />
          </Card>

          <Card
            size="small"
            title={
              <Space>
                <FileImageOutlined />
                <span>{t('feishu.payment.receipt_section')}</span>
              </Space>
            }
          >
            {approval.receipt_documents.length === 0 ? (
              <Typography.Text type="secondary" style={{ fontSize: 12 }}>
                {t('feishu.payment.no_receipts')}
              </Typography.Text>
            ) : (
              <Space wrap>
                {approval.receipt_documents.map((doc) => (
                  <Button
                    key={doc.document_id}
                    size="small"
                    icon={<DownloadOutlined />}
                    onClick={() => void feishuPaymentApi.openDocument(doc.document_id)}
                  >
                    {doc.filename}
                  </Button>
                ))}
              </Space>
            )}
          </Card>

          {approval.supplement_invoice_documents.length > 0 && (
            <Card
              size="small"
              title={
                <Space>
                  <PaperClipOutlined />
                  <span>{t('feishu.payment.supplement_invoice_section')}</span>
                </Space>
              }
            >
              <Space wrap>
                {approval.supplement_invoice_documents.map((doc) => (
                  <Button
                    key={doc.document_id}
                    size="small"
                    icon={<DownloadOutlined />}
                    onClick={() => void feishuPaymentApi.openDocument(doc.document_id)}
                  >
                    {doc.filename}
                  </Button>
                ))}
              </Space>
            </Card>
          )}

          {approval.timeline.length > 0 && (
            <Card size="small" title={t('feishu.payment.timeline_section')}>
              <Timeline
                items={approval.timeline.map((entry, idx) => ({
                  key: `${entry.time || idx}-${idx}`,
                  color:
                    entry.type === 'REJECT' || entry.type === 'CANCEL'
                      ? 'red'
                      : entry.type === 'PASS'
                        ? 'green'
                        : 'blue',
                  children: (
                    <div>
                      <Space size={6} wrap>
                        <Tag>{entry.type}</Tag>
                        <Typography.Text strong>{entry.user || '—'}</Typography.Text>
                        <Typography.Text type="secondary" style={{ fontSize: 12 }}>
                          {fmtDt(entry.time)}
                        </Typography.Text>
                      </Space>
                      {entry.comment && (
                        <Typography.Paragraph style={{ margin: '2px 0 0', fontSize: 12 }}>
                          {entry.comment}
                        </Typography.Paragraph>
                      )}
                      {entry.files.length > 0 && (
                        <div style={{ marginTop: 4 }}>
                          {entry.files.map((f, fIdx) => (
                            <Tag key={fIdx} icon={<PaperClipOutlined />}>
                              {f.title}
                            </Tag>
                          ))}
                        </div>
                      )}
                    </div>
                  ),
                }))}
              />
            </Card>
          )}
        </Space>
      )}
    </Drawer>
  )
}
