import { DeleteOutlined, DownloadOutlined, EditOutlined, PlusOutlined, SplitCellsOutlined } from '@ant-design/icons'
import { Button, Card, Col, DatePicker, Input, Popconfirm, Progress, Row, Select, Space, Table, Tag, Tooltip, Typography, message, theme } from 'antd'
import dayjs from 'dayjs'
import { useEffect, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'

import { api, Contract, DeliveryPlan, DeliveryPlanOverview, PurchaseOrderListItem } from '@/api'
import { useAuth } from '@/auth/useAuth'
import { DeliveryPlanModal } from '@/components/DeliveryPlanModal'
import { ExportDrawer, canExport } from '@/components/Export'
import { ResourcePreviewLink } from '@/components/ResourcePreview'
import { EmptyState } from '@/components/ui/EmptyState'
import { PageHeader } from '@/components/ui/PageHeader'
import { StatCard } from '@/components/ui/StatCard'
import { StatusTag } from '@/components/ui/StatusTag'

const { Text } = Typography

export function DeliveryPlansPage() {
  const { t } = useTranslation()
  const { user } = useAuth()
  const isRequester = user?.role === 'requester'
  const { token } = theme.useToken()
  const [loading, setLoading] = useState(false)
  const [rawOverview, setRawOverview] = useState<DeliveryPlanOverview | null>(null)
  const [pos, setPos] = useState<PurchaseOrderListItem[]>([])
  const [contracts, setContracts] = useState<Contract[]>([])
  const [modalOpen, setModalOpen] = useState(false)
  const [editingPlan, setEditingPlan] = useState<DeliveryPlan | undefined>()
  const [exportOpen, setExportOpen] = useState(false)

  const canExportData = canExport(user?.role)

  const [filters, setFilters] = useState<{
    po_id?: string
    contract_id?: string
    status?: string
    dateRange?: [dayjs.Dayjs, dayjs.Dayjs]
    search?: string
  }>({})

  useEffect(() => {
    void loadOptions()
    void loadData()
  }, [])

  const loadOptions = async () => {
    try {
      const [poData, contractData] = await Promise.all([
        api.listPOs().catch(() => []),
        api.listContracts().catch(() => []),
      ])
      setPos(poData)
      setContracts(contractData)
    } catch (err) {
      console.error(err)
    }
  }

  const loadData = async () => {
    setLoading(true)
    try {
      const data = await api.getDeliveryPlansOverview()
      setRawOverview(data)
    } catch {
      setRawOverview({ total_planned: 0, total_actual: 0, completion_pct: 0, plans: [] })
    } finally {
      setLoading(false)
    }
  }

  const overview = useMemo<DeliveryPlanOverview | null>(() => {
    if (!rawOverview) return null
    let filteredPlans = rawOverview.plans
    if (filters.po_id) filteredPlans = filteredPlans.filter((p) => p.po_id === filters.po_id)
    if (filters.contract_id) {
      filteredPlans = filteredPlans.filter((p) => p.contract_id === filters.contract_id)
    }
    if (filters.status) filteredPlans = filteredPlans.filter((p) => p.status === filters.status)
    if (filters.search) {
      const q = filters.search.toLowerCase()
      filteredPlans = filteredPlans.filter(
        (p) => p.plan_name.toLowerCase().includes(q) || p.item_name.toLowerCase().includes(q),
      )
    }
    if (filters.dateRange) {
      const [start, end] = filters.dateRange
      filteredPlans = filteredPlans.filter((p) => {
        const d = dayjs(p.planned_date)
        return d.isAfter(start.subtract(1, 'day')) && d.isBefore(end.add(1, 'day'))
      })
    }
    return { ...rawOverview, plans: filteredPlans }
  }, [rawOverview, filters])

  const handleDelete = async (id: string) => {
    try {
      await api.deleteDeliveryPlan(id)
      void loadData()
    } catch (err: unknown) {
      const detail = (err as { response?: { data?: { detail?: string } } })?.response?.data?.detail
      void message.error(detail || t('error.delete_failed'))
    }
  }

  const handleSplit = (plan: DeliveryPlan) => {
    // Seed a new split batch with the parent plan's PO/contract/item context.
    setEditingPlan({
      ...plan,
      id: '',
      plan_name: `${plan.plan_name} (2)`,
      planned_qty: Math.max(1, Math.floor((plan.planned_qty - plan.actual_qty) / 2) || 1),
      actual_qty: 0,
      status: 'planned',
    })
    setModalOpen(true)
  }

  const getStatusColor = (status: string) => {
    switch (status) {
      case 'planned': return 'blue'
      case 'in_transit': return 'orange'
      case 'partial': return 'gold'
      case 'complete': return 'green'
      default: return 'default'
    }
  }

  const getProgressColor = (status: string) => {
    switch (status) {
      case 'complete': return token.colorSuccess
      case 'partial': return token.colorWarning
      case 'in_transit': return token.colorWarning
      default: return token.colorPrimary
    }
  }

  const columns = [
    {
      title: t('delivery_plan.planned_date'),
      dataIndex: 'planned_date',
      key: 'planned_date',
      width: 120,
      render: (val: string) => dayjs(val).format('YYYY-MM-DD'),
    },
    {
      title: t('nav.purchase_orders'),
      dataIndex: 'po_id',
      key: 'po_id',
      width: 160,
      render: (val: string | null) => {
        if (!val) return '-'
        const poNum = pos.find(p => p.id === val)?.po_number || val.slice(0, 8)
        return <ResourcePreviewLink type="po" id={val} label={poNum} />
      },
    },
    {
      title: t('nav.contracts'),
      dataIndex: 'contract_id',
      key: 'contract_id',
      width: 170,
      render: (val: string | null) => {
        if (!val) return '-'
        const cNum = contracts.find(c => c.id === val)?.contract_number || val.slice(0, 8)
        return <ResourcePreviewLink type="contract" id={val} label={cNum} />
      },
    },
    {
      title: t('nav.items'),
      dataIndex: 'item_name',
      key: 'item_name',
      width: 160,
      render: (val: string, record: DeliveryPlan) =>
        record.item_id ? (
          <ResourcePreviewLink type="item" id={record.item_id} label={val} mono={false} />
        ) : (
          val
        ),
    },
    {
      title: t('delivery_plan.plan_name'),
      dataIndex: 'plan_name',
      key: 'plan_name',
      render: (val: string, record: DeliveryPlan) => (
        isRequester
          ? <>{val}</>
          : <a onClick={() => { setEditingPlan(record); setModalOpen(true) }}>{val}</a>
      )
    },
    {
      title: t('delivery_plan.status'),
      dataIndex: 'status',
      key: 'status',
      width: 200,
      render: (val: string, record: DeliveryPlan) => {
        const pct = record.planned_qty > 0
          ? Math.round((record.actual_qty / record.planned_qty) * 100)
          : 0
        return (
          <Tooltip title={t('delivery_plan.progress', { actual: record.actual_qty, planned: record.planned_qty })}>
            <Space direction="vertical" size={0} style={{ width: '100%' }}>
              <StatusTag status={val} variant="dot" />
              <Progress
                percent={pct}
                size="small"
                strokeColor={getProgressColor(val)}
                format={() => `${record.actual_qty}/${record.planned_qty}`}
                style={{ margin: 0 }}
              />
            </Space>
          </Tooltip>
        )
      },
    },
    {
      title: t('delivery_plan.notes'),
      dataIndex: 'notes',
      key: 'notes',
      ellipsis: true,
    },
    ...(isRequester ? [] : [
    {
      title: t('delivery_plan.actions'),
      key: 'actions',
      width: 160,
      render: (_: any, record: DeliveryPlan) => (
        <Space size="small">
          <Tooltip title={t('delivery_plan.edit')}>
            <Button
              type="text"
              size="small"
              icon={<EditOutlined />}
              onClick={() => { setEditingPlan(record); setModalOpen(true) }}
            />
          </Tooltip>
          <Tooltip title={t('delivery_plan.split')}>
            <Button
              type="text"
              size="small"
              icon={<SplitCellsOutlined />}
              onClick={() => handleSplit(record)}
            />
          </Tooltip>
          <Popconfirm
            title={t('delivery_plan.delete_confirm')}
            onConfirm={() => handleDelete(record.id)}
            okText={t('button.confirm')}
            cancelText={t('button.cancel')}
          >
            <Tooltip title={t('delivery_plan.delete')}>
              <Button
                type="text"
                size="small"
                danger
                icon={<DeleteOutlined />}
              />
            </Tooltip>
          </Popconfirm>
        </Space>
      ),
    },
  ]),
  ]

  const hasPlans = overview && overview.plans.length > 0

  return (
    <Space direction="vertical" size="large" style={{ width: '100%' }}>
      <PageHeader
        title={t('delivery_plan.title')}
        actions={
          <Space>
            {canExportData && (
              <Button icon={<DownloadOutlined />} onClick={() => setExportOpen(true)}>
                {t('button.export')}
              </Button>
            )}
            {!isRequester && (
              <Button type="primary" icon={<PlusOutlined />} onClick={() => { setEditingPlan(undefined); setModalOpen(true) }}>
                {t('delivery_plan.new_plan')}
              </Button>
            )}
          </Space>
        }
      />

      <Row gutter={[16, 16]}>
        <Col xs={24} sm={8}>
          <StatCard
            label={t('delivery_plan.total_planned')}
            value={overview?.total_planned || 0}
          />
        </Col>
        <Col xs={24} sm={8}>
          <StatCard
            label={t('delivery_plan.total_actual')}
            value={overview?.total_actual || 0}
          />
        </Col>
        <Col xs={24} sm={8}>
          <StatCard
            label={t('delivery_plan.completion')}
            value={`${overview?.completion_pct || 0}%`}
          />
        </Col>
      </Row>

      <Card>
        <Space direction="vertical" size="middle" style={{ width: '100%' }}>
          <Space wrap>
            <Select
              placeholder={t('nav.purchase_orders')}
              allowClear
              style={{ width: 200 }}
              onChange={(val) => setFilters(f => ({ ...f, po_id: val }))}
            >
              {pos.map(p => <Select.Option key={p.id} value={p.id}>{p.po_number}</Select.Option>)}
            </Select>
            <Select
              placeholder={t('nav.contracts')}
              allowClear
              style={{ width: 200 }}
              onChange={(val) => setFilters(f => ({ ...f, contract_id: val }))}
            >
              {contracts.map(c => <Select.Option key={c.id} value={c.id}>{c.contract_number}</Select.Option>)}
            </Select>
            <Select
              placeholder={t('delivery_plan.status')}
              allowClear
              style={{ width: 150 }}
              onChange={(val) => setFilters(f => ({ ...f, status: val }))}
            >
              <Select.Option value="planned">{t('status.planned')}</Select.Option>
              <Select.Option value="in_transit">{t('status.in_transit')}</Select.Option>
              <Select.Option value="partial">{t('status.partial')}</Select.Option>
              <Select.Option value="complete">{t('status.complete')}</Select.Option>
            </Select>
            <DatePicker.RangePicker
              onChange={(dates) => {
                if (dates?.[0] && dates?.[1]) {
                  setFilters(f => ({ ...f, dateRange: [dates[0]!, dates[1]!] }))
                } else {
                  setFilters(f => ({ ...f, dateRange: undefined }))
                }
              }}
            />
            <Input.Search
              placeholder={t('common.search')}
              allowClear
              onSearch={(val) => setFilters(f => ({ ...f, search: val }))}
              style={{ width: 200 }}
            />
          </Space>

          {!hasPlans && !loading ? (
            <EmptyState
              illustration="empty"
              title={t('delivery_plan.no_plans')}
              description={t('delivery_plan.create_first')}
              action={
                !isRequester && (
                  <Button type="primary" icon={<PlusOutlined />} onClick={() => { setEditingPlan(undefined); setModalOpen(true) }}>
                    {t('delivery_plan.new_plan')}
                  </Button>
                )
              }
            />
          ) : (
            <Table
              columns={columns}
              dataSource={overview?.plans || []}
              rowKey="id"
              loading={loading}
              pagination={{ pageSize: 10 }}
              scroll={{ x: 1100 }}
            />
          )}

          {hasPlans && (
            <div style={{ marginTop: token.marginLG }}>
              <Text type="secondary">{t('delivery_plan.completion')}</Text>
              <Progress percent={overview!.completion_pct} status="active" />
            </div>
          )}
        </Space>
      </Card>

      <ExportDrawer
        datasetKey="delivery_plans"
        open={exportOpen}
        onClose={() => setExportOpen(false)}
        pageFilters={{
          status: filters.status ? [filters.status] : undefined,
          keyword: filters.search,
          dateFrom: filters.dateRange?.[0]?.format('YYYY-MM-DD'),
          dateTo: filters.dateRange?.[1]?.format('YYYY-MM-DD'),
        }}
      />

      <DeliveryPlanModal
        open={modalOpen}
        onClose={() => setModalOpen(false)}
        onSuccess={loadData}
        plan={editingPlan}
      />
    </Space>
  )
}