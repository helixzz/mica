import { ExportOutlined } from '@ant-design/icons'
import { Button, Divider, Popover, Progress, Skeleton, Space, Tag, Typography } from 'antd'
import type { TooltipPlacement } from 'antd/es/tooltip'
import { useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'

import {
  defaultEntityHref,
  fetchResourcePreview,
  type PreviewEntityType,
  type ResourcePreview,
} from '@/api/preview'
import { MonoId } from '@/components/ui/Mono'
import { fmtAmountNode, fmtQtyNode } from '@/utils/format'

export interface ResourcePreviewLinkProps {
  type: PreviewEntityType
  id?: string | null
  label?: string | null
  mono?: boolean
  showIcon?: boolean
  openInNewTab?: boolean
  placement?: TooltipPlacement
  children?: ReactNode
}

function RowField({ label, value }: { label: string; value?: ReactNode }) {
  if (value === null || value === undefined || value === '') return null
  return (
    <div style={{ display: 'flex', justifyContent: 'space-between', gap: 12 }}>
      <Typography.Text type="secondary" style={{ flexShrink: 0 }}>
        {label}
      </Typography.Text>
      <Typography.Text ellipsis style={{ textAlign: 'right' }}>
        {value}
      </Typography.Text>
    </div>
  )
}

export function ResourcePreviewLink({
  type,
  id,
  label,
  mono,
  showIcon = true,
  openInNewTab = true,
  placement = 'rightTop',
  children,
}: ResourcePreviewLinkProps) {
  const { t } = useTranslation()
  const [data, setData] = useState<ResourcePreview | null>(null)
  const [loading, setLoading] = useState(false)
  const [failed, setFailed] = useState(false)

  if (!id) {
    if (children) return <>{children}</>
    return label ? (
      mono === false ? (
        <span>{label}</span>
      ) : (
        <MonoId>{label}</MonoId>
      )
    ) : (
      <Typography.Text type="secondary">—</Typography.Text>
    )
  }

  const useMono = mono ?? type !== 'supplier'
  const href = defaultEntityHref(type, id)
  const displayLabel = label || id.slice(0, 8)

  const handleOpenChange = (visible: boolean) => {
    if (!visible || data || loading) return
    setLoading(true)
    setFailed(false)
    fetchResourcePreview(type, id)
      .then((res) => setData(res))
      .catch(() => setFailed(true))
      .finally(() => setLoading(false))
  }

  const renderCardContent = () => {
    if (loading) {
      return (
        <div style={{ width: 310, padding: '4px 0' }}>
          <Skeleton active title={{ width: '70%' }} paragraph={{ rows: 3 }} />
        </div>
      )
    }

    if (failed || !data) {
      return (
        <div style={{ width: 260 }}>
          <Space direction="vertical" size={8} style={{ width: '100%' }}>
            <Typography.Text type="secondary" style={{ fontSize: 12 }}>
              {t('preview.unavailable')}
            </Typography.Text>
            <Button
              size="small"
              type="primary"
              icon={<ExportOutlined />}
              href={href}
              target="_blank"
              rel="noopener noreferrer"
            >
              {t(`preview.open_${type}` as 'preview.open_contract')}
            </Button>
          </Space>
        </div>
      )
    }

    const currency = data.currency || 'CNY'
    const totalNum = Number(data.total_amount || 0)
    const paidNum = Number(data.amount_paid || 0)
    const hasPaidBar =
      (type === 'po' || type === 'contract') &&
      totalNum > 0 &&
      data.amount_paid !== null &&
      data.amount_paid !== undefined
    const paidPct = hasPaidBar ? Math.min(100, Math.round((paidNum / totalNum) * 100)) : 0
    const qtyOrdered = Number(data.qty_ordered || 0)
    const qtyReceived = Number(data.qty_received || 0)

    return (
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
              {data.title || data.code}
            </Typography.Text>
            {data.status && (
              <Tag style={{ marginInlineEnd: 0, flexShrink: 0 }}>
                {t(`status.${data.status}` as 'status.active', data.status)}
              </Tag>
            )}
          </div>

          <Space size={6} wrap>
            <Tag style={{ marginInlineEnd: 0 }}>
              <MonoId>{data.code}</MonoId>
            </Tag>
            {data.secondary_code && (
              <Tag style={{ marginInlineEnd: 0 }}>
                <MonoId>{data.secondary_code}</MonoId>
              </Tag>
            )}
            {type !== 'contract' && data.contract_number && (
              <Tag style={{ marginInlineEnd: 0 }}>
                <MonoId>{data.contract_number}</MonoId>
              </Tag>
            )}
            {type !== 'po' && data.po_number && (
              <Tag style={{ marginInlineEnd: 0 }}>
                <MonoId>{data.po_number}</MonoId>
              </Tag>
            )}
            {type !== 'pr' && data.pr_number && (
              <Tag style={{ marginInlineEnd: 0 }}>
                <MonoId>{data.pr_number}</MonoId>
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
                  {t(`preview.total_${type}` as 'preview.total_contract', t('field.total_amount'))}
                </Typography.Text>
                <span>{fmtAmountNode(data.total_amount!, currency)}</span>
              </div>
              {hasPaidBar && (
                <>
                  <div
                    style={{
                      display: 'flex',
                      justifyContent: 'space-between',
                      fontSize: 12,
                      marginTop: 2,
                    }}
                  >
                    <Typography.Text type="secondary">{t('preview.paid_amount')}</Typography.Text>
                    <span>{fmtAmountNode(data.amount_paid!, currency)}</span>
                  </div>
                  <Progress
                    percent={paidPct}
                    size="small"
                    style={{ marginTop: 4, marginBottom: 0 }}
                  />
                </>
              )}
              {type === 'invoice' && data.tax_amount && Number(data.tax_amount) > 0 && (
                <div
                  style={{
                    display: 'flex',
                    justifyContent: 'space-between',
                    fontSize: 12,
                    marginTop: 2,
                  }}
                >
                  <Typography.Text type="secondary">{t('preview.tax_amount')}</Typography.Text>
                  <span>{fmtAmountNode(data.tax_amount, currency)}</span>
                </div>
              )}
            </div>
          )}

          <Space direction="vertical" size={3} style={{ width: '100%', fontSize: 12 }}>
            <RowField label={t('preview.company')} value={data.company_name} />
            <RowField label={t('field.supplier')} value={data.supplier_name} />
            <RowField label={t('preview.requester')} value={data.requester_name} />
            <RowField label={t('preview.department')} value={data.department_name} />
            <RowField label={t('preview.cost_center')} value={data.cost_center} />
            {data.item_count !== null && data.item_count !== undefined && (
              <RowField label={t('preview.item_count')} value={String(data.item_count)} />
            )}
            <RowField label={t('preview.signed_date')} value={data.signed_date} />
            <RowField label={t('preview.expiry_date')} value={data.expiry_date} />
            <RowField label={t('preview.invoice_date')} value={data.invoice_date} />
            <RowField label={t('preview.due_date')} value={data.due_date} />
            <RowField
              label={t('preview.expected_delivery')}
              value={data.expected_delivery_date}
            />
            {qtyOrdered > 0 && (
              <RowField
                label={t('preview.receipt_progress')}
                value={
                  <span>
                    {fmtQtyNode(String(qtyReceived))} / {fmtQtyNode(String(qtyOrdered))}
                  </span>
                }
              />
            )}
            <RowField label={t('preview.contact')} value={data.contact_name} />
            <RowField label={t('preview.phone')} value={data.contact_phone} />
            <RowField label={t('preview.tax_number')} value={data.tax_number} />
            <RowField label={t('preview.bank')} value={data.payee_bank} />
            <RowField
              label={t('preview.bank_account')}
              value={data.payee_bank_account ? <MonoId>{data.payee_bank_account}</MonoId> : null}
            />
            {data.default_invoice_timing && (
              <RowField
                label={t('preview.invoice_timing')}
                value={
                  data.default_invoice_timing === 'prepaid'
                    ? t('preview.timing_prepaid')
                    : t('preview.timing_postpaid')
                }
              />
            )}
            {data.quote_count !== null && data.quote_count !== undefined && (
              <RowField label={t('preview.quote_count')} value={String(data.quote_count)} />
            )}
            <RowField label={t('preview.deadline')} value={data.deadline} />
            <RowField label={t('preview.category')} value={data.category_name} />
            <RowField label={t('preview.specification')} value={data.specification} />
            <RowField label={t('preview.uom')} value={data.uom} />
            {data.reference_price && (
              <RowField
                label={t('preview.latest_price')}
                value={fmtAmountNode(data.reference_price, currency)}
              />
            )}
          </Space>

          <Divider style={{ margin: '4px 0' }} />

          <Space wrap size={8}>
            <Button
              size="small"
              type="primary"
              icon={<ExportOutlined />}
              href={data.href || href}
              target="_blank"
              rel="noopener noreferrer"
            >
              {t(`preview.open_${type}` as 'preview.open_contract')}
            </Button>
            {type === 'po' && data.contract_id && (
              <Button
                size="small"
                icon={<ExportOutlined />}
                href={`/contracts/${data.contract_id}`}
                target="_blank"
                rel="noopener noreferrer"
              >
                {t('preview.open_contract')}
              </Button>
            )}
            {type === 'contract' && data.po_id && (
              <Button
                size="small"
                icon={<ExportOutlined />}
                href={`/purchase-orders/${data.po_id}`}
                target="_blank"
                rel="noopener noreferrer"
              >
                {t('preview.open_po')}
              </Button>
            )}
            {(type === 'po' || type === 'rfq') && data.pr_id && (
              <Button
                size="small"
                icon={<ExportOutlined />}
                href={`/purchase-requisitions/${data.pr_id}`}
                target="_blank"
                rel="noopener noreferrer"
              >
                {t('preview.open_pr')}
              </Button>
            )}
          </Space>
        </Space>
      </div>
    )
  }

  return (
    <Popover
      content={renderCardContent}
      trigger="hover"
      placement={placement}
      mouseEnterDelay={0.25}
      mouseLeaveDelay={0.15}
      onOpenChange={handleOpenChange}
    >
      <a
        href={href}
        target={openInNewTab ? '_blank' : undefined}
        rel={openInNewTab ? 'noopener noreferrer' : undefined}
        onClick={(e) => e.stopPropagation()}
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
        {children ?? (useMono ? <MonoId>{displayLabel}</MonoId> : <span>{displayLabel}</span>)}
        {showIcon && (
          <ExportOutlined style={{ fontSize: 11, color: 'var(--color-text-tertiary)' }} />
        )}
      </a>
    </Popover>
  )
}
