import {
  DownloadOutlined,
  ExportOutlined,
  EyeOutlined,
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
  Timeline,
  Typography,
  message,
} from 'antd'
import type { ColumnsType } from 'antd/es/table'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'

import { extractError } from '@/api/client'
import {
  feishuPaymentApi,
  type FeishuPaymentApproval,
  type FeishuPaymentApprovalItemOut,
} from '@/api/feishuPayment'
import { DocumentPreview } from '@/components/DocumentPreview'
import {
  ResourcePreviewLink,
  buildInitialEntityPreview,
} from '@/components/ResourcePreview'
import { MonoId } from '@/components/ui/Mono'
import { StatusTag, type SemanticState } from '@/components/ui/StatusTag'
import { fmtAmountNode, fmtDateNode } from '@/utils/format'

import { FeishuApprovalStageTag } from './FeishuApprovalStageTag'

export interface FeishuApprovalDetailDrawerProps {
  approval: FeishuPaymentApproval | null
  open: boolean
  onClose: () => void
  onUpdated?: (approval: FeishuPaymentApproval) => void
}

const TIMELINE_TYPE_STATE: Record<string, SemanticState> = {
  START: 'info',
  PASS: 'success',
  REJECT: 'error',
  CANCEL: 'neutral',
  CC: 'info',
  TRANSFER: 'progress',
  ROLLBACK_SELECTED: 'warning',
}

const TIMELINE_DOT_COLOR: Record<SemanticState, string> = {
  info: 'var(--color-state-info-500)',
  progress: 'var(--color-state-progress-500)',
  success: 'var(--color-state-success-500)',
  warning: 'var(--color-state-warning-500)',
  error: 'var(--color-state-error-500)',
  neutral: 'var(--color-state-neutral-500)',
}

export function FeishuApprovalDetailDrawer({
  approval,
  open,
  onClose,
  onUpdated,
}: FeishuApprovalDetailDrawerProps) {
  const { t } = useTranslation()
  const [syncing, setSyncing] = useState(false)
  const [previewDoc, setPreviewDoc] = useState<{
    document_id: string
    filename: string
    content_type?: string | null
  } | null>(null)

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

  const handleOpenDoc = async (documentId: string) => {
    try {
      await feishuPaymentApi.openDocument(documentId)
    } catch (e) {
      void message.error(extractError(e).detail)
    }
  }

  const itemColumns: ColumnsType<FeishuPaymentApprovalItemOut> = [
    {
      title: t('feishu.payment.col_contract_or_po'),
      render: (_, r) => {
        const preview = buildInitialEntityPreview(r, r.currency)
        if (!preview) return <Typography.Text type="secondary">—</Typography.Text>
        return (
          <ResourcePreviewLink
            type={preview.type}
            id={preview.id}
            label={preview.label}
            initialData={preview.initialData}
            placement="bottomLeft"
          />
        )
      },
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

  return (
    <Drawer
      open={open}
      onClose={onClose}
      width={720}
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
          {/* Summary anchor strip */}
          <div
            style={{
              background: 'var(--color-bg-subtle)',
              border: '1px solid var(--color-border-hairline)',
              borderRadius: 'var(--radius-md)',
              padding: '12px 16px',
              display: 'flex',
              justifyContent: 'space-between',
              alignItems: 'center',
              gap: 12,
              flexWrap: 'wrap',
            }}
          >
            <Space direction="vertical" size={4}>
              <Space size={8} wrap>
                <MonoId>{approval.serial_number || approval.instance_code}</MonoId>
                <FeishuApprovalStageTag stage={approval.business_stage} />
                <StatusTag state="neutral">
                  {t(`feishu.payment.source_${approval.source}` as 'feishu.payment.source_mica')}
                </StatusTag>
              </Space>
              {approval.current_node_name && (
                <Typography.Text type="secondary" style={{ fontSize: 12 }}>
                  {t('feishu.payment.current_node')}: {approval.current_node_name}
                </Typography.Text>
              )}
            </Space>
            <Space direction="vertical" size={2} align="end">
              {Object.entries(approval.totals_by_currency).map(([cur, amt]) => (
                <Typography.Text key={cur} strong style={{ fontSize: 16 }}>
                  {fmtAmountNode(amt, cur)}
                </Typography.Text>
              ))}
            </Space>
          </div>

          {approval.business_stage === 'paid_pending_invoice' && (() => {
            const pendingPaymentId = approval.items.find(
              (it) => it.payment_record_id && !it.invoice_id,
            )?.payment_record_id
            const attachHref = pendingPaymentId
              ? `/payments?attach_payment_id=${pendingPaymentId}`
              : '/payments'
            return (
              <Alert
                type="warning"
                showIcon
                message={t('feishu.payment.pending_invoice_banner')}
                action={
                  <Button
                    size="small"
                    type="link"
                    icon={<ExportOutlined />}
                    href={attachHref}
                    target="_blank"
                    rel="noopener noreferrer"
                  >
                    {t('pay.attach_invoice')}
                  </Button>
                }
              />
            )
          })()}

          {approval.sync_error && (
            <Alert type="warning" showIcon message={approval.sync_error} />
          )}

          <Descriptions column={2} size="small" bordered>
            <Descriptions.Item label={t('feishu.payment.initiator')}>
              {approval.initiator_name || '—'}
            </Descriptions.Item>
            <Descriptions.Item label={t('feishu.payment.deadline')}>
              {approval.payment_deadline ? fmtDateNode(approval.payment_deadline) : '—'}
            </Descriptions.Item>
            <Descriptions.Item label={t('feishu.payment.paid_at')}>
              {approval.paid_at ? fmtDateNode(approval.paid_at, true) : '—'}
            </Descriptions.Item>
            <Descriptions.Item label={t('feishu.payment.completed_at')}>
              {approval.completed_at ? fmtDateNode(approval.completed_at, true) : '—'}
            </Descriptions.Item>
            <Descriptions.Item label={t('feishu.payment.last_synced_at')} span={2}>
              {approval.last_synced_at ? fmtDateNode(approval.last_synced_at, true) : '—'}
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
                  <Space.Compact key={doc.document_id} size="small">
                    <Button
                      size="small"
                      icon={<EyeOutlined />}
                      onClick={() => setPreviewDoc(doc)}
                    >
                      {doc.filename}
                    </Button>
                    <Button
                      size="small"
                      icon={<DownloadOutlined />}
                      onClick={() => void handleOpenDoc(doc.document_id)}
                      aria-label={t('common.download')}
                    />
                  </Space.Compact>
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
                  <Space.Compact key={doc.document_id} size="small">
                    <Button
                      size="small"
                      icon={<EyeOutlined />}
                      onClick={() => setPreviewDoc(doc)}
                    >
                      {doc.filename}
                    </Button>
                    <Button
                      size="small"
                      icon={<DownloadOutlined />}
                      onClick={() => void handleOpenDoc(doc.document_id)}
                      aria-label={t('common.download')}
                    />
                  </Space.Compact>
                ))}
              </Space>
            </Card>
          )}

          {approval.timeline.length > 0 && (
            <Card size="small" title={t('feishu.payment.timeline_section')}>
              <Timeline
                items={approval.timeline.map((entry, idx) => {
                  const st = TIMELINE_TYPE_STATE[entry.type] || 'neutral'
                  return {
                    key: `${entry.time || idx}-${idx}`,
                    color: TIMELINE_DOT_COLOR[st],
                    children: (
                      <div>
                        <Space size={8} wrap>
                          <StatusTag state={st}>
                            {t(
                              `feishu.payment.timeline_type.${entry.type}` as 'feishu.payment.timeline_type.PASS',
                              entry.type,
                            )}
                          </StatusTag>
                          <Typography.Text strong>{entry.user || '—'}</Typography.Text>
                          {entry.time && (
                            <Typography.Text type="secondary" style={{ fontSize: 12 }}>
                              {fmtDateNode(entry.time, true)}
                            </Typography.Text>
                          )}
                        </Space>
                        {entry.comment && (
                          <Typography.Paragraph style={{ margin: '2px 0 0', fontSize: 12 }}>
                            {entry.comment}
                          </Typography.Paragraph>
                        )}
                        {entry.files.length > 0 && (
                          <div style={{ marginTop: 4 }}>
                            <Space size={6} wrap>
                              {entry.files.map((f, fIdx) => (
                                <Typography.Text
                                  key={fIdx}
                                  type="secondary"
                                  style={{ fontSize: 12 }}
                                >
                                  <PaperClipOutlined /> {f.title}
                                </Typography.Text>
                              ))}
                            </Space>
                          </div>
                        )}
                      </div>
                    ),
                  }
                })}
              />
            </Card>
          )}
        </Space>
      )}
      <DocumentPreview
        open={previewDoc !== null}
        documentId={previewDoc?.document_id}
        title={previewDoc?.filename || ''}
        contentType={previewDoc?.content_type}
        onClose={() => setPreviewDoc(null)}
      />
    </Drawer>
  )
}
