import { CheckCircleTwoTone, DownloadOutlined, WarningTwoTone } from '@ant-design/icons'
import { Button, Space, Table, Typography } from 'antd'
import type { ColumnsType } from 'antd/es/table'
import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'

import { api, type InvoiceListRow } from '@/api'
import { useAuth } from '@/auth/useAuth'
import { ExportDrawer, canExport } from '@/components/Export'
import { ResourcePreviewLink } from '@/components/ResourcePreview'
import { MonoId } from '@/components/ui/Mono'
import { StatusTag } from '@/components/ui/StatusTag'
import { useTablePagination } from '@/hooks/useTablePagination'
import { fmtAmountNode, fmtDateNode } from '@/utils/format'

export function InvoicesPage() {
  const { t } = useTranslation()
  const user = useAuth((s) => s.user)
  const [rows, setRows] = useState<InvoiceListRow[]>([])
  const [loading, setLoading] = useState(false)
  const { pagination } = useTablePagination()
  const [exportOpen, setExportOpen] = useState(false)

  const canExportData = canExport(user?.role)

  useEffect(() => {
    setLoading(true)
    api.listInvoices().then(setRows).catch(() => setRows([])).finally(() => setLoading(false))
  }, [])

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
      title: t('field.invoice_date'),
      dataIndex: 'invoice_date',
      render: (v: string) => fmtDateNode(v),
    },
    { title: t('field.subtotal'), dataIndex: 'subtotal', align: 'right', render: (v: string, r) => fmtAmountNode(v, r.currency) },
    { title: t('field.tax_amount'), dataIndex: 'tax_amount', align: 'right', render: (v: string, r) => fmtAmountNode(v, r.currency) },
    { title: t('field.total_amount'), dataIndex: 'total_amount', align: 'right', render: (v: string, r) => fmtAmountNode(v, r.currency) },
    {
      title: 'Match',
      dataIndex: 'is_fully_matched',
      width: 80,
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
    <Space direction="vertical" size="large" style={{ width: '100%' }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
        <Typography.Title level={3} style={{ margin: 0 }}>{t('nav.invoices')}</Typography.Title>
        {canExportData && (
          <Button icon={<DownloadOutlined />} onClick={() => setExportOpen(true)}>{t('button.export')}</Button>
        )}
      </div>
      <ExportDrawer
        datasetKey="invoices"
        open={exportOpen}
        onClose={() => setExportOpen(false)}
      />
      <Table<InvoiceListRow> rowKey="id" dataSource={rows} columns={columns} loading={loading} pagination={pagination} scroll={{ x: 'max-content' }} />
    </Space>
  )
}
