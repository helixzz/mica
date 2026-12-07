import { CopyOutlined, DownloadOutlined, PlusOutlined, SearchOutlined } from '@ant-design/icons'
import { Button, Input, Segmented, Space, Table, Typography } from 'antd'
import type { ColumnsType } from 'antd/es/table'
import { useEffect, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Link, useNavigate, useSearchParams } from 'react-router-dom'

import { api, type PRListItem } from '@/api'
import { useAuth } from '@/auth/useAuth'
import { ExportDrawer, canExport } from '@/components/Export'
import { useTablePagination } from '@/hooks/useTablePagination'
import { fmtAmount, fmtAmountNode } from '@/utils/format'
import { MonoId } from '@/components/ui/Mono'
import { ResourcePreviewLink } from '@/components/ResourcePreview'
import { StatusTag } from '@/components/ui/StatusTag'

const STATUS_OPTIONS = [
  'draft',
  'submitted',
  'approved',
  'rejected',
  'returned',
  'partially_converted',
  'converted',
]

export function PRListPage() {
  const { t } = useTranslation()
  const navigate = useNavigate()
  const [searchParams, setSearchParams] = useSearchParams()
  const user = useAuth((s) => s.user)
  const [rows, setRows] = useState<PRListItem[]>([])
  const [loading, setLoading] = useState(false)
  const [exportOpen, setExportOpen] = useState(false)
  const { pagination } = useTablePagination()
  const searchInput = useRef<any>(null)

  const query = searchParams.get('q') || ''
  const quickFilter = searchParams.get('quick') || 'all'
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

  const canExportData = canExport(user?.role)

  const load = () => {
    setLoading(true)
    api.listPRs().then(setRows).finally(() => setLoading(false))
  }

  useEffect(load, [])

  const readyToConvertCount = useMemo(
    () => rows.filter((r) => r.status === 'approved' || r.status === 'partially_converted').length,
    [rows],
  )

  const filteredRows = useMemo(() => {
    const q = query.trim().toLowerCase()
    return rows.filter((r) => {
      if (quickFilter === 'draft' && !['draft', 'returned'].includes(r.status)) return false
      if (quickFilter === 'submitted' && r.status !== 'submitted') return false
      if (quickFilter === 'to_po' && !['approved', 'partially_converted'].includes(r.status)) {
        return false
      }
      if (!q) return true
      return `${r.pr_number} ${r.title}`.toLowerCase().includes(q)
    })
  }, [rows, query, quickFilter])

  const getColumnSearchProps = (dataIndex: string) => ({
    filterDropdown: ({ setSelectedKeys, selectedKeys, confirm, clearFilters }: any) => (
      <div style={{ padding: 8 }}>
        <Input
          ref={searchInput}
          placeholder={t('button.search')}
          value={selectedKeys[0]}
          onChange={(e) => setSelectedKeys(e.target.value ? [e.target.value] : [])}
          onPressEnter={() => confirm()}
          style={{ marginBottom: 8, display: 'block' }}
        />
        <Space>
          <Button type="primary" onClick={() => confirm()} icon={<SearchOutlined />} size="small">{t('button.search')}</Button>
          <Button onClick={() => { clearFilters?.(); confirm() }} size="small">{t('button.reset')}</Button>
        </Space>
      </div>
    ),
    filterIcon: (filtered: boolean) => <SearchOutlined style={{ color: filtered ? 'var(--color-primary-500)' : undefined }} />,
    onFilter: (value: any, record: any) =>
      record[dataIndex]?.toString().toLowerCase().includes(value.toLowerCase()),
  })

  const columns: ColumnsType<PRListItem> = [
    {
      title: t('field.pr_number'),
      dataIndex: 'pr_number',
      render: (v, row) => <ResourcePreviewLink type="pr" variant="primary" id={row.id} label={v} />,
      ...getColumnSearchProps('pr_number'),
    },
    {
      title: t('field.title'),
      dataIndex: 'title',
      ...getColumnSearchProps('title'),
    },
    {
      title: t('field.status'),
      dataIndex: 'status',
      filters: STATUS_OPTIONS.map((s) => ({ text: t(`status.${s}` as 'status.draft'), value: s })),
      onFilter: (value, record) => record.status === value,
      render: (s: string) => <StatusTag status={s} variant="dot" />,
    },
    {
      title: t('field.total_amount'),
      render: (_, r) => fmtAmountNode(r.total_amount, r.currency),
      align: 'right',
      sorter: (a, b) => Number(a.total_amount) - Number(b.total_amount),
    },
    {
      title: t('field.created_at'),
      dataIndex: 'created_at',
      render: (v: string) => new Date(v).toLocaleString(),
      sorter: (a, b) => new Date(a.created_at).getTime() - new Date(b.created_at).getTime(),
      defaultSortOrder: 'descend',
    },
    {
      title: t('field.actions'),
      width: 100,
      render: (_: unknown, record: PRListItem) => (
        <Button
          type="link"
          size="small"
          icon={<CopyOutlined />}
          onClick={() => navigate(`/purchase-requisitions/new/${record.id}`)}
        >
          {t('button.copy')}
        </Button>
      ),
    },
  ]

  return (
    <Space direction="vertical" size="large" style={{ width: '100%' }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 12 }}>
        <Typography.Title level={3} style={{ margin: 0 }}>
          {t('nav.purchase_requisitions')}
        </Typography.Title>
        <Space wrap>
          <Input.Search
            allowClear
            placeholder={t('pr.search_placeholder', '搜索 PR 单号 / 标题')}
            value={query}
            onChange={(e) => setParam('q', e.target.value)}
            style={{ width: 220 }}
          />
          <Segmented
            value={quickFilter}
            onChange={(v) => setParam('quick', String(v))}
            options={[
              { label: t('insights.filter_all'), value: 'all' },
              { label: t('status.draft'), value: 'draft' },
              { label: t('status.submitted'), value: 'submitted' },
              { label: `${t('pr.ready_to_convert', '待转订单')} (${readyToConvertCount})`, value: 'to_po' },
            ]}
          />
          {canExportData && (
            <Button icon={<DownloadOutlined />} onClick={() => setExportOpen(true)}>
              {t('button.export')}
            </Button>
          )}
          <Button type="primary" icon={<PlusOutlined />} onClick={() => navigate('/purchase-requisitions/new')}>
            {t('button.create')}
          </Button>
        </Space>
      </div>
      <ExportDrawer
        datasetKey="purchase_requisitions"
        open={exportOpen}
        onClose={() => setExportOpen(false)}
      />
      <Table<PRListItem>
        rowKey="id"
        dataSource={filteredRows}
        columns={columns}
        loading={loading}
        pagination={pagination}
        size="small"
        scroll={{ x: 'max-content' }}
      />
    </Space>
  )
}
