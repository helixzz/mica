import { useEffect, useMemo, useState } from 'react'
import { Empty, Segmented, Skeleton, Space, Table, Typography } from 'antd'
import type { ColumnsType } from 'antd/es/table'
import dayjs from 'dayjs'
import { useTranslation } from 'react-i18next'

import { api, type PRListItem, type PurchaseOrderListItem, type Shipment } from '@/api'
import { ResourcePreviewLink } from '@/components/ResourcePreview'
import { StatusTag } from '@/components/ui/StatusTag'
import { fmtDateNode } from '@/utils/format'

import { type PanelProps } from '../PanelRegistry'

const { Text } = Typography

interface DeliveryCalendarPanelProps extends PanelProps {
  maxItems?: number
}

type CalendarFilter = 'all' | 'attention' | 'active' | 'delivered'

interface AggregatedDelivery {
  key: string
  pr: PRListItem
  po?: PurchaseOrderListItem
  latestShipment?: Shipment
  expectedDate?: string
  actualDate?: string
  daysStatus: 'early' | 'close' | 'late' | 'none'
  daysDiff?: number
}

export default function DeliveryCalendarPanel({
  maxItems = 30,
  refreshKey = 0,
  onHeaderExtra,
}: DeliveryCalendarPanelProps) {
  const { t } = useTranslation()
  const [loading, setLoading] = useState(true)
  const [data, setData] = useState<AggregatedDelivery[]>([])
  const [filter, setFilter] = useState<CalendarFilter>('all')

  useEffect(() => {
    let cancelled = false
    async function fetchData() {
      try {
        setLoading(true)
        const [prs, pos, shipments] = await Promise.all([
          api.listPRs().catch(() => [] as PRListItem[]),
          api.listPOs().catch(() => [] as PurchaseOrderListItem[]),
          api.listShipments().catch(() => [] as Shipment[]),
        ])
        if (cancelled) return

        const activePRs = prs
          .filter((pr) => !['draft', 'cancelled'].includes(pr.status))
          .sort((a, b) => dayjs(b.created_at).valueOf() - dayjs(a.created_at).valueOf())
          .slice(0, maxItems)

        const aggregated: AggregatedDelivery[] = activePRs.map((pr) => {
          const po = pos.find((p) => p.pr_id === pr.id)
          const poShipments = po ? shipments.filter((s) => s.po_id === po.id) : []
          const latestShipment = poShipments[0]

          let expectedDate: string | undefined
          let actualDate: string | undefined

          if (poShipments.length > 0) {
            const expectedDates = poShipments
              .map((s) => s.expected_date)
              .filter(Boolean)
              .sort((a, b) => dayjs(a).valueOf() - dayjs(b).valueOf())
            if (expectedDates.length > 0) expectedDate = expectedDates[0] as string

            const actualDates = poShipments
              .map((s) => s.actual_date)
              .filter(Boolean)
              .sort((a, b) => dayjs(b).valueOf() - dayjs(a).valueOf())
            if (actualDates.length > 0) actualDate = actualDates[0] as string
          }

          let daysStatus: 'early' | 'close' | 'late' | 'none' = 'none'
          let daysDiff: number | undefined

          if (expectedDate && !actualDate) {
            daysDiff = dayjs(expectedDate).diff(dayjs().startOf('day'), 'day')
            if (daysDiff < 0) daysStatus = 'late'
            else if (daysDiff <= 3) daysStatus = 'close'
            else daysStatus = 'early'
          }

          return {
            key: pr.id,
            pr,
            po,
            latestShipment,
            expectedDate,
            actualDate,
            daysStatus,
            daysDiff,
          }
        })

        setData(aggregated)
      } catch (error) {
        console.error('Failed to fetch delivery calendar data:', error)
      } finally {
        if (!cancelled) setLoading(false)
      }
    }

    void fetchData()
    return () => {
      cancelled = true
    }
  }, [maxItems, refreshKey])

  const counts = useMemo(() => {
    const attention = data.filter((d) => d.daysStatus === 'late' || d.daysStatus === 'close').length
    const delivered = data.filter((d) => Boolean(d.actualDate)).length
    const active = data.length - delivered
    return { all: data.length, attention, active, delivered }
  }, [data])

  useEffect(() => {
    if (!onHeaderExtra) return
    onHeaderExtra(
      <Segmented
        size="small"
        value={filter}
        onChange={(v) => setFilter(v as CalendarFilter)}
        options={[
          { label: `${t('insights.filter_all')} (${counts.all})`, value: 'all' },
          { label: `${t('insights.filter_attention')} (${counts.attention})`, value: 'attention' },
          { label: `${t('insights.filter_active')} (${counts.active})`, value: 'active' },
          { label: `${t('insights.delivered')} (${counts.delivered})`, value: 'delivered' },
        ]}
      />,
    )
    return () => onHeaderExtra(null)
  }, [onHeaderExtra, filter, counts, t])

  const filteredData = useMemo(() => {
    if (filter === 'attention') {
      return data.filter((d) => d.daysStatus === 'late' || d.daysStatus === 'close')
    }
    if (filter === 'active') {
      return data.filter((d) => !d.actualDate)
    }
    if (filter === 'delivered') {
      return data.filter((d) => Boolean(d.actualDate))
    }
    return data
  }, [data, filter])

  if (loading) {
    return <Skeleton active paragraph={{ rows: 5 }} />
  }

  if (filteredData.length === 0) {
    return (
      <Empty
        image={Empty.PRESENTED_IMAGE_SIMPLE}
        description={t('insights.no_active_prs')}
      />
    )
  }

  const columns: ColumnsType<AggregatedDelivery> = [
    {
      title: t('field.pr_number'),
      dataIndex: ['pr', 'pr_number'],
      key: 'pr_number',
      width: 145,
      render: (text: string, record) => (
        <ResourcePreviewLink type="pr" id={record.pr.id} label={text} />
      ),
    },
    {
      title: t('field.title'),
      dataIndex: ['pr', 'title'],
      key: 'title',
      ellipsis: true,
    },
    {
      title: t('field.po_number'),
      key: 'po_number',
      width: 150,
      render: (_, record) =>
        record.po ? (
          <ResourcePreviewLink type="po" id={record.po.id} label={record.po.po_number} />
        ) : (
          <Text type="secondary">—</Text>
        ),
    },
    {
      title: t('field.shipment_number'),
      key: 'shipment_number',
      width: 150,
      render: (_, record) =>
        record.latestShipment ? (
          <ResourcePreviewLink
            type="shipment"
            id={record.latestShipment.id}
            label={record.latestShipment.shipment_number}
          />
        ) : (
          <Text type="secondary">—</Text>
        ),
    },
    {
      title: t('field.status'),
      key: 'status',
      width: 120,
      render: (_, record) => {
        const status = record.po ? record.po.status : record.pr.status
        return (
          <StatusTag
            status={status}
            domain={record.po ? 'po' : undefined}
            variant="dot"
          />
        )
      },
    },
    {
      title: t('field.expected_date'),
      dataIndex: 'expectedDate',
      key: 'expectedDate',
      width: 115,
      render: (text?: string) => (text ? fmtDateNode(text) : <Text type="secondary">—</Text>),
    },
    {
      title: t('field.actual_date'),
      dataIndex: 'actualDate',
      key: 'actualDate',
      width: 115,
      render: (text?: string) => (text ? fmtDateNode(text) : <Text type="secondary">—</Text>),
    },
    {
      title: t('insights.days_remaining'),
      key: 'days',
      width: 125,
      align: 'right',
      render: (_, record) => {
        if (record.actualDate) {
          return <StatusTag state="success">{t('insights.delivered')}</StatusTag>
        }
        if (record.daysStatus === 'none' || record.daysDiff === undefined) {
          return <Text type="secondary">—</Text>
        }
        const label =
          record.daysDiff < 0
            ? t('insights.days_late', { days: Math.abs(record.daysDiff) })
            : record.daysDiff === 0
              ? t('insights.today')
              : t('insights.days_left', { days: record.daysDiff })

        if (record.daysStatus === 'late') {
          return <StatusTag state="error">{label}</StatusTag>
        }
        if (record.daysStatus === 'close') {
          return <StatusTag state="warning">{label}</StatusTag>
        }
        return (
          <Space size={4}>
            <Text type="secondary" style={{ fontSize: 12 }}>
              {label}
            </Text>
          </Space>
        )
      },
    },
  ]

  return (
    <Table<AggregatedDelivery>
      columns={columns}
      dataSource={filteredData}
      pagination={filteredData.length > 10 ? { pageSize: 10, size: 'small', showSizeChanger: false } : false}
      size="small"
      scroll={{ x: 'max-content' }}
    />
  )
}
