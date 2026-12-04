import { ExportOutlined, FileTextOutlined, ShoppingOutlined } from '@ant-design/icons'
import { Button, Divider, Popover, Progress, Space, Tag, Typography } from 'antd'
import { useTranslation } from 'react-i18next'

import type { EntityPreviewData } from '@/api/feishuPayment'
import { MonoId } from '@/components/ui/Mono'
import { fmtAmountNode, fmtQtyNode } from '@/utils/format'

export interface EntityPreviewLinkProps {
  entity: EntityPreviewData
  currency?: string
}

export function EntityPreviewLink({ entity, currency = 'CNY' }: EntityPreviewLinkProps) {
  const { t } = useTranslation()

  const hasContract = Boolean(entity.contract_id && entity.contract_number)
  const hasPO = Boolean(entity.po_id && entity.po_number)

  if (!hasContract && !hasPO) {
    return <Typography.Text type="secondary">—</Typography.Text>
  }

  const contractHref = hasContract ? `/contracts/${entity.contract_id}` : null
  const poHref = hasPO ? `/purchase-orders/${entity.po_id}` : null
  const primaryHref = contractHref || poHref || '#'
  const primaryLabel = hasContract ? entity.contract_number! : entity.po_number!
  const title = entity.contract_title || entity.pr_title || primaryLabel
  const status = hasContract ? entity.contract_status : entity.po_status

  const totalNum = Number(entity.contract_total || entity.po_total || 0)
  const paidNum = Number(entity.po_amount_paid || 0)
  const paidPct = totalNum > 0 ? Math.min(100, Math.round((paidNum / totalNum) * 100)) : 0

  const qtyOrdered = Number(entity.po_qty_ordered || 0)
  const qtyReceived = Number(entity.po_qty_received || 0)

  const content = (
    <div style={{ width: 320 }}>
      <Space direction="vertical" size={8} style={{ width: '100%' }}>
        <div
          style={{
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'flex-start',
            gap: 8,
          }}
        >
          <Typography.Text strong style={{ fontSize: 13, lineHeight: 1.4 }}>
            {title}
          </Typography.Text>
          {status && (
            <Tag style={{ marginInlineEnd: 0, flexShrink: 0 }}>
              {t(`status.${status}` as 'status.active', status)}
            </Tag>
          )}
        </div>

        <Space size={6} wrap>
          {hasContract && (
            <Tag icon={<FileTextOutlined />} style={{ marginInlineEnd: 0 }}>
              <MonoId>{entity.contract_number}</MonoId>
            </Tag>
          )}
          {hasPO && (
            <Tag icon={<ShoppingOutlined />} style={{ marginInlineEnd: 0 }}>
              <MonoId>{entity.po_number}</MonoId>
            </Tag>
          )}
          {entity.pr_number && (
            <Tag style={{ marginInlineEnd: 0 }}>
              <MonoId>{entity.pr_number}</MonoId>
            </Tag>
          )}
        </Space>

        {totalNum > 0 && (
          <div
            style={{
              background: 'var(--color-bg-subtle, #f7f6f5)',
              borderRadius: 6,
              padding: '8px 10px',
            }}
          >
            <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 12 }}>
              <Typography.Text type="secondary">
                {hasContract
                  ? t('feishu.payment.preview_contract_total')
                  : t('feishu.payment.preview_po_total')}
              </Typography.Text>
              <span>{fmtAmountNode(String(totalNum), currency)}</span>
            </div>
            {entity.po_amount_paid !== null && entity.po_amount_paid !== undefined && (
              <>
                <div
                  style={{
                    display: 'flex',
                    justifyContent: 'space-between',
                    fontSize: 12,
                    marginTop: 2,
                  }}
                >
                  <Typography.Text type="secondary">
                    {t('feishu.payment.preview_paid')}
                  </Typography.Text>
                  <span>{fmtAmountNode(entity.po_amount_paid, currency)}</span>
                </div>
                <Progress
                  percent={paidPct}
                  size="small"
                  style={{ marginTop: 4, marginBottom: 0 }}
                />
              </>
            )}
          </div>
        )}

        <Space direction="vertical" size={3} style={{ width: '100%', fontSize: 12 }}>
          {entity.company_name && (
            <div style={{ display: 'flex', justifyContent: 'space-between', gap: 12 }}>
              <Typography.Text type="secondary" style={{ flexShrink: 0 }}>
                {t('feishu.payment.contract_entity')}
              </Typography.Text>
              <Typography.Text ellipsis style={{ textAlign: 'right' }}>
                {entity.company_name}
              </Typography.Text>
            </div>
          )}
          {entity.supplier_name && (
            <div style={{ display: 'flex', justifyContent: 'space-between', gap: 12 }}>
              <Typography.Text type="secondary" style={{ flexShrink: 0 }}>
                {t('field.supplier')}
              </Typography.Text>
              <Typography.Text ellipsis style={{ textAlign: 'right' }}>
                {entity.supplier_name}
              </Typography.Text>
            </div>
          )}
          {entity.contract_signed_date && (
            <div style={{ display: 'flex', justifyContent: 'space-between', gap: 12 }}>
              <Typography.Text type="secondary">
                {t('feishu.payment.preview_signed_date')}
              </Typography.Text>
              <Typography.Text>{entity.contract_signed_date}</Typography.Text>
            </div>
          )}
          {qtyOrdered > 0 && (
            <div style={{ display: 'flex', justifyContent: 'space-between', gap: 12 }}>
              <Typography.Text type="secondary">
                {t('feishu.payment.preview_receipt_progress')}
              </Typography.Text>
              <span>
                {fmtQtyNode(String(qtyReceived))} / {fmtQtyNode(String(qtyOrdered))}
              </span>
            </div>
          )}
        </Space>

        <Divider style={{ margin: '4px 0' }} />

        <Space wrap size={8}>
          {contractHref && (
            <Button
              size="small"
              type="primary"
              icon={<ExportOutlined />}
              href={contractHref}
              target="_blank"
              rel="noopener noreferrer"
            >
              {t('feishu.payment.preview_open_contract')}
            </Button>
          )}
          {poHref && (
            <Button
              size="small"
              type={contractHref ? 'default' : 'primary'}
              icon={<ExportOutlined />}
              href={poHref}
              target="_blank"
              rel="noopener noreferrer"
            >
              {t('feishu.payment.preview_open_po')}
            </Button>
          )}
        </Space>
      </Space>
    </div>
  )

  return (
    <Popover
      content={content}
      trigger="hover"
      placement="rightTop"
      mouseEnterDelay={0.25}
      mouseLeaveDelay={0.15}
    >
      <a
        href={primaryHref}
        target="_blank"
        rel="noopener noreferrer"
        style={{
          color: 'inherit',
          textDecoration: 'underline',
          textDecorationStyle: 'dashed',
          textUnderlineOffset: 3,
          textDecorationColor: 'var(--color-border-strong, #b8b2aa)',
          display: 'inline-flex',
          alignItems: 'center',
          gap: 4,
        }}
      >
        <MonoId>{primaryLabel}</MonoId>
        <ExportOutlined style={{ fontSize: 11, color: 'var(--color-text-tertiary)' }} />
      </a>
    </Popover>
  )
}
