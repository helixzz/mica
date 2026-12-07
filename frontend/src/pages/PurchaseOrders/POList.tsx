import { DownloadOutlined } from '@ant-design/icons'
import { Button, Input, Segmented, Space, Table, Tag, Typography } from 'antd'
import type { ColumnsType } from 'antd/es/table'
import { useEffect, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useSearchParams } from 'react-router-dom'

import { ColumnSettings, type ColumnOption } from '@/components/ColumnSettings'
import { usePersistedColumns } from '@/hooks/usePersistedColumns'
import { api, type PurchaseOrderListItem } from '@/api'
import { useAuth } from '@/auth/useAuth'
import { ExportDrawer, canExport } from '@/components/Export'
import { ResourcePreviewLink } from '@/components/ResourcePreview'
import { StatusTag } from '@/components/ui/StatusTag'
import { useTablePagination } from '@/hooks/useTablePagination'
import { fmtAmount, fmtAmountNode, fmtQty, fmtQtyNode } from '@/utils/format'
import { MonoId } from '@/components/ui/Mono'

const PO_STATUSES = [
  'draft',
  'confirmed',
  'partially_received',
  'fully_received',
  'closed',
  'cancelled',
]

const COLUMN_KEYS = {
  poNumber: 'po_number',
  prNumber: 'pr_number',
  prTitle: 'pr_title',
  supplier: 'supplier',
  status: 'status',
  totalAmount: 'total_amount',
  amountPaid: 'amount_paid',
  amountInvoiced: 'amount_invoiced',
  qtyReceived: 'qty_received',
  currency: 'currency',
  sourceType: 'source_type',
  createdAt: 'created_at',
} as const

const DEFAULT_VISIBLE: string[] = [
  COLUMN_KEYS.poNumber,
  COLUMN_KEYS.supplier,
  COLUMN_KEYS.status,
  COLUMN_KEYS.totalAmount,
  COLUMN_KEYS.amountPaid,
  COLUMN_KEYS.createdAt,
]

export function POListPage() {
  const { t } = useTranslation()
  const user = useAuth((s) => s.user)
  const [searchParams, setSearchParams] = useSearchParams()
  const [rows, setRows] = useState<PurchaseOrderListItem[]>([])
  const [loading, setLoading] = useState(false)
  const [exportOpen, setExportOpen] = useState(false)
  const [statusFilter, setStatusFilter] = useState<string[]>(() => {
    const s = searchParams.get('status')
    return s ? s.split(',').filter(Boolean) : []
  })
  const query = searchParams.get('q') || ''
  const quickStatus = searchParams.get('quick') || 'all'
  const { pagination } = useTablePagination()
  const cols = usePersistedColumns('po-list', DEFAULT_VISIBLE)

  const setUrlParam = (key: string, val: string) => {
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

  const filteredRows = useMemo(() => {
    const q = query.trim().toLowerCase()
    return rows.filter((r) => {
      if (quickStatus === 'confirmed' && r.status !== 'confirmed') return false
      if (quickStatus === 'in_delivery' && !['shipped', 'partially_received'].includes(r.status)) {
        return false
      }
      if (quickStatus === 'done' && !['fully_received', 'closed'].includes(r.status)) return false
      if (!q) return true
      const hay = [r.po_number, r.pr_number || '', r.pr_title || '', r.supplier_name || '']
        .join(' ')
        .toLowerCase()
      return hay.includes(q)
    })
  }, [rows, query, quickStatus])

  const canExportLedger = canExport(user?.role)

  useEffect(() => {
    setLoading(true)
    api.listPOs().then(setRows).finally(() => setLoading(false))
  }, [])

  const allColumns: ColumnsType<PurchaseOrderListItem> = useMemo(
    () => [
      {
        key: COLUMN_KEYS.poNumber,
        title: t('field.po_number'),
        dataIndex: 'po_number',
        render: (v, r) => <ResourcePreviewLink type="po" variant="primary" id={r.id} label={v} />,
        fixed: 'left' as const,
      },
      {
        key: COLUMN_KEYS.prNumber,
        title: t('field.pr_number'),
        dataIndex: 'pr_number',
        render: (v: string | null, r) =>
          v ? <ResourcePreviewLink type="pr" id={r.pr_id} label={v} /> : '-',
      },
      {
        key: COLUMN_KEYS.prTitle,
        title: t('field.pr_title'),
        dataIndex: 'pr_title',
        render: (v: string | null) => v || '-',
      },
      {
        key: COLUMN_KEYS.supplier,
        title: t('field.supplier'),
        dataIndex: 'supplier_name',
        render: (v: string | null, r) =>
          v ? (
            <Space size={4}>
              <ResourcePreviewLink type="supplier" id={r.supplier_id} label={v} mono={false} />
              {r.supplier_code && (
                <Typography.Text type="secondary" style={{ fontSize: 12 }}>
                  ({r.supplier_code})
                </Typography.Text>
              )}
            </Space>
          ) : (
            '-'
          ),
      },
      {
        key: COLUMN_KEYS.status,
        title: t('field.status'),
        dataIndex: 'status',
        filters: PO_STATUSES.map((s) => ({
          text: t(`status.${s}` as 'status.confirmed'),
          value: s,
        })),
        onFilter: (value, record) => record.status === value,
        render: (s) => <StatusTag status={s} domain="po" variant="dot" />,
      },
      {
        key: COLUMN_KEYS.totalAmount,
        title: t('field.total_amount'),
        render: (_, r) => fmtAmountNode(r.total_amount, r.currency),
        align: 'right' as const,
        sorter: (a, b) => Number(a.total_amount) - Number(b.total_amount),
      },
      {
        key: COLUMN_KEYS.amountPaid,
        title: t('field.amount_paid'),
        render: (_, r) => fmtAmountNode(r.amount_paid ?? '0', r.currency),
        align: 'right' as const,
        sorter: (a, b) => Number(a.amount_paid ?? 0) - Number(b.amount_paid ?? 0),
      },
      {
        key: COLUMN_KEYS.amountInvoiced,
        title: t('field.amount_invoiced'),
        render: (_, r) => fmtAmountNode(r.amount_invoiced ?? '0', r.currency),
        align: 'right' as const,
        sorter: (a, b) => Number(a.amount_invoiced ?? 0) - Number(b.amount_invoiced ?? 0),
      },
      {
        key: COLUMN_KEYS.qtyReceived,
        title: t('field.qty_received'),
        render: (_, r) => fmtQtyNode(r.qty_received ?? '0'),
        align: 'right' as const,
      },
      {
        key: COLUMN_KEYS.currency,
        title: t('field.currency'),
        dataIndex: 'currency',
      },
      {
        key: COLUMN_KEYS.sourceType,
        title: t('field.source_type'),
        dataIndex: 'source_type',
        render: (v: string) => <Tag>{v}</Tag>,
      },
      {
        key: COLUMN_KEYS.createdAt,
        title: t('field.created_at'),
        dataIndex: 'created_at',
        render: (v: string) => new Date(v).toLocaleString(),
        sorter: (a, b) => new Date(a.created_at).getTime() - new Date(b.created_at).getTime(),
        defaultSortOrder: 'descend' as const,
      },
    ],
    [t],
  )

  const columnOptions: ColumnOption[] = useMemo(
    () =>
      allColumns.map((c) => ({
        key: c.key as string,
        label: typeof c.title === 'string' ? c.title : (c.key as string),
        alwaysVisible: c.key === COLUMN_KEYS.poNumber,
      })),
    [allColumns],
  )

  const visibleColumns = useMemo(
    () =>
      allColumns.filter(
        (c) => c.key === COLUMN_KEYS.poNumber || cols.isVisible(c.key as string),
      ),
    [allColumns, cols],
  )

  return (
    <Space direction="vertical" size="large" style={{ width: '100%' }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 12 }}>
        <Typography.Title level={3} style={{ margin: 0 }}>
          {t('nav.purchase_orders')}
        </Typography.Title>
        <Space wrap>
          <Input.Search
            allowClear
            placeholder={t('po.search_placeholder', '搜索 PO 号 / PR 号 / 标题 / 供应商')}
            value={query}
            onChange={(e) => setUrlParam('q', e.target.value)}
            style={{ width: 250 }}
          />
          <Segmented
            value={quickStatus}
            onChange={(v) => setUrlParam('quick', String(v))}
            options={[
              { label: t('insights.filter_all'), value: 'all' },
              { label: t('status.confirmed'), value: 'confirmed' },
              { label: t('po.quick_in_delivery', '在途/部分收货'), value: 'in_delivery' },
              { label: t('status.fully_received'), value: 'done' },
            ]}
          />
          {canExportLedger && (
            <Button icon={<DownloadOutlined />} onClick={() => setExportOpen(true)}>
              {t('button.export_ledger')}
            </Button>
          )}
          <ColumnSettings
            options={columnOptions}
            visibleKeys={cols.visibleKeys}
            onToggle={cols.toggle}
            onReset={cols.reset}
          />
        </Space>
      </div>
      <Table<PurchaseOrderListItem>
        rowKey="id"
        dataSource={filteredRows}
        columns={visibleColumns}
        loading={loading}
        onChange={(_, filters) => {
          const next = (filters[COLUMN_KEYS.status] ?? []).map(String)
          setStatusFilter(next)
          setUrlParam('status', next.join(','))
        }}
        pagination={pagination}
        size="small"
        scroll={{ x: 'max-content' }}
      />
      <ExportDrawer
        datasetKey="procurement_ledger"
        open={exportOpen}
        onClose={() => setExportOpen(false)}
        pageFilters={{ status: statusFilter }}
      />
    </Space>
  )
}
