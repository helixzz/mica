import {
  CheckOutlined,
  CopyOutlined,
  ExportOutlined,
  PushpinFilled,
  PushpinOutlined,
  ReloadOutlined,
} from '@ant-design/icons'
import { Button, Divider, Popover, Progress, Skeleton, Space, Tag, Tooltip, Typography } from 'antd'
import type { TooltipPlacement } from 'antd/es/tooltip'
import { useEffect, useRef, useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { Link } from 'react-router-dom'

import {
  defaultEntityHref,
  fetchResourcePreview,
  getCachedResourcePreview,
  type PreviewEntityType,
  type ResourcePreview,
} from '@/api/preview'
import { MonoId, MonoNum } from '@/components/ui/Mono'
import { StatusTag } from '@/components/ui/StatusTag'
import { fmtAmountNode, fmtDateNode, fmtQtyNode } from '@/utils/format'

export interface ResourcePreviewLinkProps {
  type: PreviewEntityType
  id?: string | null
  label?: string | null
  /**
   * - `primary`: Main entity identifier column in its own list page. Uses SPA
   *   in-tab `<Link>` navigation, zero visual noise (no dashed line / icon),
   *   and disables hover preview by default unless `preview` is explicitly true.
   * - `reference` (default): Cross-entity reference link. Opens in a new tab
   *   so filters/selections are preserved, with hover/focus preview and a quiet
   *   hover-revealed external icon.
   */
  variant?: 'primary' | 'reference'
  /** Override whether hover/focus preview popover is enabled. */
  preview?: boolean
  /** Pre-loaded preview payload (skips API fetch and skeleton completely). */
  initialData?: ResourcePreview | null
  mono?: boolean
  showIcon?: boolean
  openInNewTab?: boolean
  placement?: TooltipPlacement
  children?: ReactNode
}

function isTouchOnlyDevice(): boolean {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
    return false
  }
  return window.matchMedia('(hover: none)').matches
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
  variant = 'reference',
  preview,
  initialData = null,
  mono,
  showIcon,
  openInNewTab,
  placement = 'rightTop',
  children,
}: ResourcePreviewLinkProps) {
  const { t } = useTranslation()
  const mountedRef = useRef(true)
  const [data, setData] = useState<ResourcePreview | null>(initialData)
  const [loading, setLoading] = useState(false)
  const [failed, setFailed] = useState(false)
  const [pinned, setPinned] = useState(false)
  const [popoverOpen, setPopoverOpen] = useState(false)
  const [copiedCode, setCopiedCode] = useState(false)

  useEffect(() => {
    mountedRef.current = true
    return () => {
      mountedRef.current = false
    }
  }, [])

  useEffect(() => {
    if (initialData) {
      setData(initialData)
      setFailed(false)
    }
  }, [initialData])

  useEffect(() => {
    if (!pinned) return
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setPinned(false)
        setPopoverOpen(false)
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [pinned])

  const handleCopyCode = (text: string) => {
    void navigator.clipboard?.writeText(text).then(() => {
      if (!mountedRef.current) return
      setCopiedCode(true)
      window.setTimeout(() => {
        if (mountedRef.current) setCopiedCode(false)
      }, 1500)
    })
  }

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

  const isPrimary = variant === 'primary'
  const resolvedOpenNewTab = openInNewTab ?? !isPrimary
  const resolvedPreview = (preview ?? true) && !isTouchOnlyDevice()
  const resolvedShowIcon = showIcon ?? (!isPrimary && resolvedOpenNewTab)
  const useMono = mono ?? type !== 'supplier'
  const href = initialData?.href || defaultEntityHref(type, id)
  const displayLabel = label || id.slice(0, 8)

  const loadPreview = (force = false) => {
    if (initialData && !force) return
    if (!force) {
      const cached = getCachedResourcePreview(type, id)
      if (cached) {
        setData(cached)
        setFailed(false)
        return
      }
    }
    setLoading(true)
    setFailed(false)
    fetchResourcePreview(type, id, { force })
      .then((res) => {
        if (mountedRef.current) {
          setData(res)
          setFailed(false)
        }
      })
      .catch(() => {
        if (mountedRef.current) setFailed(true)
      })
      .finally(() => {
        if (mountedRef.current) setLoading(false)
      })
  }

  const handleOpenChange = (visible: boolean) => {
    if (!visible && pinned) return
    setPopoverOpen(visible)
    if (!visible || loading || initialData) return
    loadPreview(false)
  }

  const linkClass = `mica-resource-link mica-resource-link--${variant}`
  const innerContent = (
    <>
      {children ?? (useMono ? <MonoId>{displayLabel}</MonoId> : <span>{displayLabel}</span>)}
      {resolvedShowIcon && <ExportOutlined className="mica-resource-link__ext" />}
    </>
  )

  const anchor = resolvedOpenNewTab ? (
    <a
      href={href}
      target="_blank"
      rel="noopener noreferrer"
      className={linkClass}
      onClick={(e) => e.stopPropagation()}
    >
      {innerContent}
    </a>
  ) : (
    <Link to={href} className={linkClass} onClick={(e) => e.stopPropagation()}>
      {innerContent}
    </Link>
  )

  if (!resolvedPreview) {
    return anchor
  }

  const renderCardContent = () => {
    if (loading) {
      return (
        <div style={{ width: 320, minHeight: 168, padding: '4px 0' }}>
          <Skeleton active title={{ width: '70%' }} paragraph={{ rows: 3 }} />
        </div>
      )
    }

    if (failed || !data) {
      return (
        <div style={{ width: 320 }}>
          <Space direction="vertical" size={8} style={{ width: '100%' }}>
            <Typography.Text type="secondary" style={{ fontSize: 12 }}>
              {t('preview.unavailable')}
            </Typography.Text>
            <Space size={8}>
              <Button
                size="small"
                icon={<ExportOutlined />}
                href={href}
                target="_blank"
                rel="noopener noreferrer"
              >
                {t(`preview.open_${type}` as 'preview.open_contract')}
              </Button>
              <Button size="small" type="text" icon={<ReloadOutlined />} onClick={() => loadPreview(true)}>
                {t('button.refresh')}
              </Button>
            </Space>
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
            <Typography.Text strong style={{ fontSize: 13, lineHeight: 1.4, flex: 1 }}>
              {data.title || data.code}
            </Typography.Text>
            <Space size={4} style={{ flexShrink: 0 }}>
              {data.status && (
                <StatusTag status={data.status} domain={type === 'po' ? 'po' : undefined} />
              )}
              <Tooltip title={pinned ? t('preview.unpin', '取消固定') : t('preview.pin', '固定对照')}>
                <Button
                  type="text"
                  size="small"
                  icon={
                    pinned ? (
                      <PushpinFilled style={{ color: 'var(--color-primary-500)' }} />
                    ) : (
                      <PushpinOutlined />
                    )
                  }
                  onClick={() => {
                    const next = !pinned
                    setPinned(next)
                    if (!next) setPopoverOpen(false)
                  }}
                  aria-label={pinned ? t('preview.unpin', '取消固定') : t('preview.pin', '固定对照')}
                />
              </Tooltip>
            </Space>
          </div>

          <Space size={6} wrap align="center">
            <Tag style={{ marginInlineEnd: 0, display: 'inline-flex', alignItems: 'center', gap: 4 }}>
              <MonoId>{data.code}</MonoId>
              <Tooltip title={copiedCode ? t('common.copied', '已复制') : t('common.copy', '复制')}>
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation()
                    handleCopyCode(data.code)
                  }}
                  style={{
                    border: 'none',
                    background: 'transparent',
                    padding: 0,
                    cursor: 'pointer',
                    color: copiedCode
                      ? 'var(--color-state-success-600)'
                      : 'var(--color-text-tertiary)',
                    display: 'inline-flex',
                    alignItems: 'center',
                  }}
                  aria-label={t('common.copy', '复制')}
                >
                  {copiedCode ? <CheckOutlined style={{ fontSize: 12 }} /> : <CopyOutlined style={{ fontSize: 12 }} />}
                </button>
              </Tooltip>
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
                background: 'var(--color-bg-subtle)',
                borderRadius: 'var(--radius-md)',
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
                  {type === 'po' &&
                    data.amount_invoiced !== null &&
                    data.amount_invoiced !== undefined &&
                    Number(data.amount_invoiced) > 0 && (
                      <div
                        style={{
                          display: 'flex',
                          justifyContent: 'space-between',
                          fontSize: 12,
                          marginTop: 2,
                        }}
                      >
                        <Typography.Text type="secondary">
                          {t('preview.invoiced_amount', '已开票')}
                        </Typography.Text>
                        <span>{fmtAmountNode(data.amount_invoiced, currency)}</span>
                      </div>
                    )}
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
              <RowField label={t('preview.item_count')} value={<MonoNum>{data.item_count}</MonoNum>} />
            )}
            <RowField
              label={t('preview.signed_date')}
              value={data.signed_date ? fmtDateNode(data.signed_date) : null}
            />
            <RowField
              label={t('field.effective_date')}
              value={data.effective_date ? fmtDateNode(data.effective_date) : null}
            />
            <RowField
              label={t('preview.delivery_contact', '收货联系人')}
              value={data.delivery_contact_name}
            />
            <RowField label={t('feishu.payment.payee_name')} value={data.payee_name} />
            <RowField
              label={t('preview.expiry_date')}
              value={data.expiry_date ? fmtDateNode(data.expiry_date) : null}
            />
            <RowField
              label={t('preview.invoice_date')}
              value={data.invoice_date ? fmtDateNode(data.invoice_date) : null}
            />
            <RowField
              label={t('preview.due_date')}
              value={data.due_date ? fmtDateNode(data.due_date) : null}
            />
            <RowField
              label={t('preview.expected_delivery')}
              value={data.expected_delivery_date ? fmtDateNode(data.expected_delivery_date) : null}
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
            <RowField
              label={t('preview.phone')}
              value={data.contact_phone ? <MonoNum>{data.contact_phone}</MonoNum> : null}
            />
            <RowField
              label={t('preview.tax_number')}
              value={data.tax_number ? <MonoId>{data.tax_number}</MonoId> : null}
            />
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
              <RowField label={t('preview.quote_count')} value={<MonoNum>{data.quote_count}</MonoNum>} />
            )}
            <RowField
              label={t('preview.deadline')}
              value={data.deadline ? fmtDateNode(data.deadline) : null}
            />
            <RowField label={t('preview.category')} value={data.category_name} />
            <RowField label={t('preview.specification')} value={data.specification} />
            <RowField label={t('preview.uom')} value={data.uom} />
            <RowField label={t('preview.carrier')} value={data.carrier} />
            <RowField
              label={t('preview.tracking_number')}
              value={data.tracking_number ? <MonoId>{data.tracking_number}</MonoId> : null}
            />
            <RowField
              label={t('preview.actual_date')}
              value={data.actual_date ? fmtDateNode(data.actual_date) : null}
            />
            {data.reference_price && (
              <RowField
                label={t('preview.latest_price')}
                value={fmtAmountNode(data.reference_price, currency)}
              />
            )}
          </Space>

          {data.shipment_items && data.shipment_items.length > 0 && (
            <div
              style={{
                background: 'var(--color-bg-subtle)',
                borderRadius: 'var(--radius-md)',
                padding: '6px 10px',
                fontSize: 12,
              }}
            >
              <Typography.Text type="secondary" style={{ fontSize: 12 }}>
                {t('preview.shipment_items')}
              </Typography.Text>
              <Space direction="vertical" size={2} style={{ width: '100%', marginTop: 4 }}>
                {data.shipment_items.map((line, i) => (
                  <div
                    key={`${line.item_name}-${i}`}
                    style={{ display: 'flex', justifyContent: 'space-between', gap: 8 }}
                  >
                    <Typography.Text ellipsis style={{ flex: 1 }}>
                      {line.item_name}
                    </Typography.Text>
                    <span style={{ flexShrink: 0 }}>
                      {fmtQtyNode(line.qty_received)} / {fmtQtyNode(line.qty_shipped)}
                    </span>
                  </div>
                ))}
              </Space>
            </div>
          )}

          <Divider style={{ margin: '4px 0' }} />

          <Space wrap size={8}>
            {type !== 'shipment' && (
              <Button
                size="small"
                icon={<ExportOutlined />}
                href={data.href || href}
                target="_blank"
                rel="noopener noreferrer"
              >
                {t(`preview.open_${type}` as 'preview.open_contract')}
              </Button>
            )}
            {(type === 'po' || type === 'shipment') && data.contract_id && (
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
            {(type === 'contract' || type === 'shipment') && data.po_id && (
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
      open={popoverOpen}
      content={renderCardContent}
      trigger={['hover', 'focus']}
      placement={placement}
      mouseEnterDelay={isPrimary ? 0.42 : 0.28}
      mouseLeaveDelay={0.15}
      onOpenChange={handleOpenChange}
    >
      {anchor}
    </Popover>
  )
}
