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
import { useTablePagination } from '@/hooks/useTablePagination'
import { fmtAmountNode } from '@/utils/format'

const invoiceStatusStateClass: Record<string, string> = {
  draft: 'tag-state tag-state--neutral',
  pending_match: 'tag-state tag-state--warning',
  matched: 'tag-state tag-state--info',
  approved: 'tag-state tag-state--success',
  paid: 'tag-state tag-state--success',
  cancelled: 'tag-state tag-state--error',
}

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
    { title: t('field.invoice_date'), dataIndex: 'invoice_date' },
    { title: t('field.subtotal'), dataIndex: 'subtotal', align: 'right', render: (v: string, r) => fmtAmountNode(v, r.currency) },
    { title: t('field.tax_amount'), dataIndex: 'tax_amount', align: 'right', render: (v: string, r) => fmtAmountNode(v, r.currency) },
    { title: t('field.total_amount'), dataIndex: 'total_amount', align: 'right', render: (v: string, r) => fmtAmountNode(v, r.currency) },
    {
      title: 'Match',
      dataIndex: 'is_fully_matched',
      width: 80,
      render: (v: boolean) =>
        v ? <CheckCircleTwoTone twoToneColor="#2F8F69" /> : <WarningTwoTone twoToneColor="#C97B3F" />,
    },
    { title: t('field.status'), dataIndex: 'status',
      filters: [{text:'draft',value:'draft'},{text:'pending_match',value:'pending_match'},{text:'matched',value:'matched'},{text:'approved',value:'approved'},{text:'paid',value:'paid'},{text:'cancelled',value:'cancelled'}],
      onFilter: (value: any, record: any) => record.status === value, render: (s) => <span className={invoiceStatusStateClass[s] ?? 'tag-state tag-state--neutral'}>{t(`status.${s}` as 'status.draft')}</span> },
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
