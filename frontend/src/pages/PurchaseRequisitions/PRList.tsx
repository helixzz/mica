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
import { MonoId, MonoNum } from '@/components/ui/Mono'
import { ResourcePreviewLink } from '@/components/ResourcePreview'
import { StatusTag } from '@/components/ui/StatusTag'

const STATUS_OPTIONS = [
  'draft',
  'pending_it_review',
  'pending_procurement_review',
  'submitted',
  'approved',
  'rejected',
  'returned',
  'fulfilled_internally',
  'partially_converted',
  'converted',
  'cancelled',
]

export function PRListPage() {
  const { t } = useTranslation()
  const navigate = useNavigate()
  const [searchParams, setSearchParams] = useSearchParams()
  const user = useAuth((s) => s.user)
  const isRequester = user?.role === 'requester'
  const isItSpecialist = user?.role === 'it_specialist'
  const isProcurement = ['admin', 'it_buyer', 'procurement_mgr'].includes(user?.role ?? '')
  const [rows, setRows] = useState<PRListItem[]>([])
  const [canItTriage, setCanItTriage] = useState(false)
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
    api
      .getMyITTriageAccess()
      .then((res) => setCanItTriage(Boolean(res.can_it_triage)))
      .catch(() => setCanItTriage(false))
  }

  useEffect(load, [])

  const readyToConvertCount = useMemo(
    () => rows.filter((r) => r.status === 'approved' || r.status === 'partially_converted').length,
    [rows],
  )
  const pendingItCount = useMemo(
    () => rows.filter((r) => r.status === 'pending_it_review').length,
    [rows],
  )
  const pendingProcCount = useMemo(
    () => rows.filter((r) => r.status === 'pending_procurement_review').length,
    [rows],
  )
  const employeeActionCount = useMemo(
    () => rows.filter((r) => ['draft', 'returned'].includes(r.status)).length,
    [rows],
  )

  const filteredRows = useMemo(() => {
    const q = query.trim().toLowerCase()
    return rows.filter((r) => {
      if (quickFilter === 'draft' && !['draft', 'returned'].includes(r.status)) return false
      if (quickFilter === 'in_progress' && !['pending_it_review', 'pending_procurement_review', 'submitted', 'approved', 'partially_converted'].includes(r.status)) return false
      if (quickFilter === 'done' && !['converted', 'fulfilled_internally', 'rejected', 'cancelled'].includes(r.status)) return false
      if (quickFilter === 'pending_it' && r.status !== 'pending_it_review') return false
      if (quickFilter === 'pending_proc' && r.status !== 'pending_procurement_review') return false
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

  const columns: ColumnsType<PRListItem> = isRequester
    ? [
        {
          title: t('field.title'),
          dataIndex: 'title',
          render: (_: string, row: PRListItem) => (
            <div>
              <Link to={`/purchase-requisitions/${row.id}`} style={{ fontWeight: 500 }}>
                {row.title}
              </Link>
              <div style={{ fontSize: 12 }}>
                <MonoId>{row.pr_number}</MonoId>
              </div>
            </div>
          ),
        },
        {
          title: t('field.status'),
          dataIndex: 'status',
          render: (s: string) => <StatusTag status={s} variant="dot" />,
        },
        {
          title: t('field.total_amount'),
          align: 'right',
          render: (_, r) =>
            Number(r.total_amount) > 0 ? (
              fmtAmountNode(r.total_amount, r.currency)
            ) : (
              <Typography.Text type="secondary">{t('employee_pr.tbd_price')}</Typography.Text>
            ),
        },
        {
          title: t('field.created_at'),
          dataIndex: 'created_at',
          render: (v: string) => <MonoNum>{v.slice(0, 10)}</MonoNum>,
          sorter: (a, b) => new Date(a.created_at).getTime() - new Date(b.created_at).getTime(),
          defaultSortOrder: 'descend',
        },
        {
          title: t('field.actions'),
          width: 110,
          render: (_: unknown, record: PRListItem) =>
            record.status === 'pending_it_review' && canItTriage ? (
              <Button
                type="link"
                size="small"
                onClick={() => navigate(`/purchase-requisitions/${record.id}`)}
              >
                {t('journey.it_review')}
              </Button>
            ) : ['draft', 'returned'].includes(record.status) ? (
              <Button
                type="link"
                size="small"
                onClick={() => navigate(`/purchase-requisitions/${record.id}/edit`)}
              >
                {t('button.edit')}
              </Button>
            ) : (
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
    : [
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
          render: (v: string) => <MonoNum>{new Date(v).toLocaleString()}</MonoNum>,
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

  const quickOptions = isRequester
    ? [
        { label: t('insights.filter_all'), value: 'all' },
        ...(canItTriage
          ? [
              {
                label: `${t('status.pending_it_review')} (${pendingItCount})`,
                value: 'pending_it',
              },
            ]
          : []),
        { label: t('employee_pr.filter_in_progress'), value: 'in_progress' },
        {
          label: `${t('employee_pr.filter_action_needed')} (${employeeActionCount})`,
          value: 'draft',
        },
        { label: t('employee_pr.filter_done'), value: 'done' },
      ]
    : isItSpecialist
      ? [
          { label: t('insights.filter_all'), value: 'all' },
          ...(canItTriage
            ? [
                {
                  label: `${t('status.pending_it_review')} (${pendingItCount})`,
                  value: 'pending_it',
                },
              ]
            : []),
          { label: t('status.draft'), value: 'draft' },
          { label: t('status.submitted'), value: 'submitted' },
        ]
      : [
          { label: t('insights.filter_all'), value: 'all' },
          ...(canItTriage
            ? [
                {
                  label: `${t('status.pending_it_review')} (${pendingItCount})`,
                  value: 'pending_it',
                },
              ]
            : []),
          ...(isProcurement
            ? [
                {
                  label: `${t('status.pending_procurement_review')} (${pendingProcCount})`,
                  value: 'pending_proc',
                },
              ]
            : []),
          { label: t('status.draft'), value: 'draft' },
          { label: t('status.submitted'), value: 'submitted' },
          { label: `${t('pr.ready_to_convert', '待转订单')} (${readyToConvertCount})`, value: 'to_po' },
        ]

  return (
    <Space direction="vertical" size="large" style={{ width: '100%' }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 12 }}>
        <Typography.Title level={3} style={{ margin: 0 }}>
          {isRequester ? t('employee_pr.my_requests') : t('nav.purchase_requisitions')}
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
            options={quickOptions}
          />
          {canExportData && !isRequester && (
            <Button icon={<DownloadOutlined />} onClick={() => setExportOpen(true)}>
              {t('button.export')}
            </Button>
          )}
          <Button type="primary" icon={<PlusOutlined />} onClick={() => navigate('/purchase-requisitions/new')}>
            {isRequester ? t('employee_pr.new_btn') : t('button.create')}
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
