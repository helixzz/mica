import { CheckCircleTwoTone, DownloadOutlined, WarningTwoTone } from '@ant-design/icons'
import { Button, Input, Segmented, Space, Table, Typography } from 'antd'
import type { ColumnsType } from 'antd/es/table'
import { useEffect, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useSearchParams } from 'react-router-dom'

import { api, type InvoiceListRow } from '@/api'
import { useAuth } from '@/auth/useAuth'
import { ExportDrawer, canExport } from '@/components/Export'
import { ResourcePreviewLink } from '@/components/ResourcePreview'
import { MonoId } from '@/components/ui/Mono'
import { StatusTag } from '@/components/ui/StatusTag'
import { useTablePagination } from '@/hooks/useTablePagination'
import { fmtAmountNode, fmtDateNode } from '@/utils/format'

type MatchFilter = 'all' | 'unmatched' | 'matched'

export function InvoicesPage() {
  const { t } = useTranslation()
  const user = useAuth((s) => s.user)
  const [searchParams, setSearchParams] = useSearchParams()
  const [rows, setRows] = useState<InvoiceListRow[]>([])
  const [loading, setLoading] = useState(false)
  const { pagination } = useTablePagination()
  const [exportOpen, setExportOpen] = useState(false)

  const query = searchParams.get('q') || ''
  const matchFilter = (searchParams.get('match') as MatchFilter) || 'all'
  const canExportData = canExport(user?.role)

  const setParam = (key: string, val: string) => {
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

  useEffect(() => {
    setLoading(true)
    api.listInvoices().then(setRows).catch(() => setRows([])).finally(() => setLoading(false))
  }, [])

  const unmatchedCount = useMemo(() => rows.filter((r) => !r.is_fully_matched).length, [rows])

  const filteredRows = useMemo(() => {
    const q = query.trim().toLowerCase()
    return rows.filter((r) => {
      if (matchFilter === 'unmatched' && r.is_fully_matched) return false
      if (matchFilter === 'matched' && !r.is_fully_matched) return false
      if (!q) return true
      const hay = [
        r.internal_number,
        r.invoice_number,
        r.supplier_name || '',
        ...(r.po_numbers || []),
      ]
        .join(' ')
        .toLowerCase()
      return hay.includes(q)
    })
  }, [rows, query, matchFilter])

  const columns: ColumnsType<InvoiceListRow> = [
    {
      title: t('field.internal_number'),
      dataIndex: 'internal_number',
      render: (v, r) => (
        <ResourcePreviewLink type="invoice" variant="primary" id={r.id} label={v} />
      ),
    },
    {
      title: t('field.invoice_number'),
      dataIndex: 'invoice_number',
      render: (v: string) => <MonoId>{v}</MonoId>,
    },
    {
      title: t('field.supplier'),
      dataIndex: 'supplier_name',
      ellipsis: true,
      render: (v: string | null, r) => (
        <ResourcePreviewLink
          type="supplier"
          id={r.supplier_id}
          label={v || r.supplier_id.slice(0, 8)}
          mono={false}
        />
      ),
    },
    {
      title: t('field.po_number'),
      dataIndex: 'po_numbers',
      render: (nums: string[] | undefined) =>
        nums && nums.length > 0 ? (
          <Space size={4} wrap>
            {nums.map((p) => (
              <MonoId key={p}>{p}</MonoId>
            ))}
          </Space>
        ) : (
          <Typography.Text type="secondary">—</Typography.Text>
        ),
    },
    {
      title: t('field.invoice_date'),
      dataIndex: 'invoice_date',
      render: (v: string) => fmtDateNode(v),
    },
    {
      title: t('field.subtotal'),
      dataIndex: 'subtotal',
      align: 'right',
      render: (v: string, r) => fmtAmountNode(v, r.currency),
    },
    {
      title: t('field.tax_amount'),
      dataIndex: 'tax_amount',
      align: 'right',
      render: (v: string, r) => fmtAmountNode(v, r.currency),
    },
    {
      title: t('field.total_amount'),
      dataIndex: 'total_amount',
      align: 'right',
      render: (v: string, r) => fmtAmountNode(v, r.currency),
    },
    {
      title: t('invoice.match_col', '三单匹配'),
      dataIndex: 'is_fully_matched',
      width: 90,
      align: 'center',
      render: (v: boolean) =>
        v ? (
          <CheckCircleTwoTone twoToneColor="var(--color-state-success-500)" />
        ) : (
          <WarningTwoTone twoToneColor="var(--color-state-warning-500)" />
        ),
    },
    {
      title: t('field.status'),
      dataIndex: 'status',
      filters: [
        { text: t('status.draft'), value: 'draft' },
        { text: t('status.pending_match'), value: 'pending_match' },
        { text: t('status.matched'), value: 'matched' },
        { text: t('status.approved'), value: 'approved' },
        { text: t('status.paid'), value: 'paid' },
        { text: t('status.cancelled'), value: 'cancelled' },
      ],
      onFilter: (value: unknown, record: InvoiceListRow) => record.status === value,
      render: (s: string) => <StatusTag status={s} variant="dot" />,
    },
  ]

  return (
    <Space direction="vertical" size="middle" style={{ width: '100%' }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 12 }}>
        <Typography.Title level={3} style={{ margin: 0 }}>{t('nav.invoices')}</Typography.Title>
        <Space wrap>
          <Input.Search
            allowClear
            placeholder={t('invoice.search_placeholder', '搜索内部号 / 发票号 / 供应商 / PO')}
            value={query}
            onChange={(e) => setParam('q', e.target.value)}
            style={{ width: 260 }}
          />
          <Segmented
            value={matchFilter}
            onChange={(v) => setParam('match', String(v))}
            options={[
              { label: `${t('insights.filter_all')} (${rows.length})`, value: 'all' },
              { label: `${t('invoice.unmatched_only', '未匹配')} (${unmatchedCount})`, value: 'unmatched' },
              { label: t('status.matched'), value: 'matched' },
            ]}
          />
          {canExportData && (
            <Button icon={<DownloadOutlined />} onClick={() => setExportOpen(true)}>
              {t('button.export')}
            </Button>
          )}
        </Space>
      </div>
      <ExportDrawer datasetKey="invoices" open={exportOpen} onClose={() => setExportOpen(false)} />
      <Table<InvoiceListRow>
        rowKey="id"
        dataSource={filteredRows}
        columns={columns}
        loading={loading}
        pagination={pagination}
        scroll={{ x: 'max-content' }}
      />
    </Space>
  )
}
