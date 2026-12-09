import {
  DeleteOutlined,
  DownloadOutlined,
  EditOutlined,
  PlusOutlined,
  ScanOutlined,
  SearchOutlined,
  StopOutlined,
} from '@ant-design/icons'
import {
  Button,
  Card,
  Dropdown,
  Input,
  Modal,
  Space,
  Table,
  Tabs,
  Tag,
  Typography,
  Upload,
  message,
  theme,
} from 'antd'
import type { ColumnsType } from 'antd/es/table'
import dayjs from 'dayjs'
import { useCallback, useEffect, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useSearchParams } from 'react-router-dom'

import { api, type Contract, type ContractExpiring, type ContractSearchHit } from '@/api'
import { extractError } from '@/api/client'
import { useAuth } from '@/auth/useAuth'
import { MonthlyBillsWorkbench } from '@/components/Contract/MonthlyBillsWorkbench'
import { RecurringContractModal } from '@/components/Contract/RecurringContractModal'
import { ContractFormModal } from '@/components/ContractFormModal'
import { ExportDrawer, canExport } from '@/components/Export'
import { ResourcePreviewLink } from '@/components/ResourcePreview'
import { EmptyState } from '@/components/ui'
import { MonoNum } from '@/components/ui/Mono'
import { StatusTag } from '@/components/ui/StatusTag'
import { useTablePagination } from '@/hooks/useTablePagination'
import { fmtAmount, fmtAmountNode } from '@/utils/format'
import { showUndoToast } from '@/utils/undo'

type ContractsTabKey = 'po' | 'recurring' | 'bills'

export function ContractsPage() {
  const { t } = useTranslation()
  const { token } = theme.useToken()
  const [searchParams, setSearchParams] = useSearchParams()
  const user = useAuth((s) => s.user)
  const isItSpecialist = user?.role === 'it_specialist' || user?.role === 'requester'

  const activeTab: ContractsTabKey = useMemo(() => {
    const raw = searchParams.get('tab')
    if (raw === 'bills') return 'bills'
    if (raw === 'recurring') return 'recurring'
    if (raw === 'po' && !isItSpecialist) return 'po'
    return isItSpecialist ? 'bills' : 'po'
  }, [searchParams, isItSpecialist])

  const [recurringModalOpen, setRecurringModalOpen] = useState(false)
  const [pendingBillsCount, setPendingBillsCount] = useState(0)
  const [rows, setRows] = useState<Contract[]>([])
  const [expiring, setExpiring] = useState<ContractExpiring[]>([])
  const [query, setQuery] = useState('')
  const [searchHits, setSearchHits] = useState<ContractSearchHit[]>([])
  const [searchedQuery, setSearchedQuery] = useState('')
  const [searching, setSearching] = useState(false)
  const [loading, setLoading] = useState(false)
  const [editing, setEditing] = useState<Contract | null>(null)
  const [scanCreateOpen, setScanCreateOpen] = useState(false)
  const [extractedData, setExtractedData] = useState<Record<string, unknown> | null>(null)
  const [exportOpen, setExportOpen] = useState(false)

  const { pagination } = useTablePagination()

  const canExportData = canExport(user?.role)
  const canWrite = Boolean(
    user && ['admin', 'procurement_mgr', 'it_buyer'].includes(user.role),
  )
  const canDelete = canWrite
  const canTransition = canWrite

  const setActiveTab = useCallback(
    (key: ContractsTabKey) => {
      setSearchParams(
        (prev) => {
          const next = new URLSearchParams(prev)
          next.set('tab', key)
          return next
        },
        { replace: true },
      )
    },
    [setSearchParams],
  )

  const load = useCallback(async () => {
    setLoading(true)
    try {
      const currentMonth = dayjs().format('YYYY-MM')
      const [a, b, bills] = await Promise.all([
        api.listContracts().catch(() => []),
        api.listExpiringContracts(30).catch(() => []),
        api.listRecurringBills
          ? api.listRecurringBills({ billing_period: currentMonth }).catch(() => [])
          : Promise.resolve([]),
      ])
      setRows(a)
      setExpiring(b)
      const actionable = bills.filter(
        (item) =>
          item.status !== 'paid' &&
          (!item.service_confirmed_at ||
            item.exception_status === 'returned' ||
            item.exception_status === 'rejected'),
      ).length
      setPendingBillsCount(actionable)
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    void load()
  }, [load])

  const doSearch = async () => {
    const term = query.trim()
    if (!term) {
      setSearchHits([])
      setSearchedQuery('')
      return
    }
    setSearching(true)
    setSearchedQuery(term)
    try {
      setSearchHits(await api.searchContracts(term))
    } catch (err) {
      setSearchHits([])
      void message.error(extractError(err).detail)
    } finally {
      setSearching(false)
    }
  }

  const handleDelete = (contract: Contract) => {
    Modal.confirm({
      title: t('contract.confirm_delete_title', { number: contract.contract_number }),
      content: t('contract.confirm_delete_body'),
      okText: t('button.delete'),
      okType: 'danger',
      cancelText: t('button.cancel'),
      onOk: async () => {
        try {
          await api.deleteContract(contract.id)
          showUndoToast(
            t('undo.deleted', { item: t('nav.contracts') }),
            async () => {
              await api.restoreFromRecycleBin('contract', contract.id)
              void load()
            },
            8000,
          )
          void load()
        } catch (e) {
          void message.error(extractError(e).detail)
        }
      },
    })
  }

  const handleStatusChange = (
    contract: Contract,
    next: 'superseded' | 'terminated' | 'expired',
  ) => {
    Modal.confirm({
      title: t('contract.confirm_status_title', {
        status: t(`status.${next}` as 'status.active'),
      }),
      content: t('contract.confirm_status_body'),
      okText: t('button.confirm'),
      cancelText: t('button.cancel'),
      onOk: async () => {
        try {
          await api.updateContractStatus(contract.id, next)
          void message.success(t('contract.status_changed_ok'))
          void load()
        } catch (e) {
          void message.error(extractError(e).detail)
        }
      },
    })
  }

  const renderActions = (r: Contract) => {
    const isActive = r.status === 'active'
    const canEdit = canWrite && isActive
    const statusMenu = {
      items: [
        {
          key: 'terminated',
          label: t('contract.transition_to_terminated'),
          disabled: !isActive,
        },
        {
          key: 'superseded',
          label: t('contract.transition_to_superseded'),
          disabled: !isActive,
        },
        {
          key: 'expired',
          label: t('contract.transition_to_expired'),
          disabled: !isActive,
        },
      ],
      onClick: ({ key }: { key: string }) =>
        handleStatusChange(r, key as 'superseded' | 'terminated' | 'expired'),
    }
    return (
      <Space size="small">
        <Button
          size="small"
          icon={<EditOutlined />}
          disabled={!canEdit}
          onClick={() => setEditing(r)}
        >
          {t('button.edit')}
        </Button>
        {canTransition && (
          <Dropdown menu={statusMenu} disabled={!isActive} trigger={['click']}>
            <Button size="small" icon={<StopOutlined />}>
              {t('contract.change_status')}
            </Button>
          </Dropdown>
        )}
        {canDelete && (
          <Button
            size="small"
            danger
            icon={<DeleteOutlined />}
            onClick={() => handleDelete(r)}
          >
            {t('button.delete')}
          </Button>
        )}
      </Space>
    )
  }

  const poColumns: ColumnsType<Contract> = [
    {
      title: t('field.contract_number'),
      dataIndex: 'contract_number',
      width: 175,
      render: (v, r) => (
        <ResourcePreviewLink type="contract" variant="primary" id={r.id} label={v} />
      ),
    },
    { title: t('field.title'), dataIndex: 'title' },
    {
      title: t('field.po_number'),
      dataIndex: 'po_number',
      width: 165,
      render: (v: string | null, r) =>
        v && r.po_id ? <ResourcePreviewLink type="po" id={r.po_id} label={v} /> : '-',
    },
    {
      title: t('field.status'),
      dataIndex: 'status',
      width: 100,
      filters: [
        { text: t('status.active'), value: 'active' },
        { text: t('status.superseded'), value: 'superseded' },
        { text: t('status.terminated'), value: 'terminated' },
        { text: t('status.expired'), value: 'expired' },
      ],
      onFilter: (value, record) => record.status === value,
      render: (s: string) => <StatusTag status={s} variant="dot" />,
    },
    {
      title: t('field.total_amount'),
      align: 'right',
      width: 150,
      render: (_, r) => fmtAmountNode(r.total_amount, r.currency),
    },
    {
      title: t('field.signed_date'),
      dataIndex: 'signed_date',
      width: 112,
      render: (v: string | null) =>
        v ? <MonoNum style={{ whiteSpace: 'nowrap' }}>{v}</MonoNum> : '-',
    },
    {
      title: t('field.expiry_date'),
      dataIndex: 'expiry_date',
      width: 112,
      render: (v: string | null) =>
        v ? <MonoNum style={{ whiteSpace: 'nowrap' }}>{v}</MonoNum> : '-',
    },
    {
      title: t('field.actions'),
      key: 'actions',
      width: 220,
      render: (_, r) => renderActions(r),
    },
  ]

  const recurringColumns: ColumnsType<Contract> = [
    {
      title: t('field.contract_number'),
      dataIndex: 'contract_number',
      width: 185,
      render: (v, r) => (
        <ResourcePreviewLink type="contract" variant="primary" id={r.id} label={v} />
      ),
    },
    {
      title: t('recurring.col_service'),
      render: (_, r) => (
        <div>
          <Space size={6} wrap>
            <span style={{ fontWeight: 500 }}>{r.title}</span>
            {r.service_category && (
              <Tag style={{ marginInlineEnd: 0, fontSize: 11 }}>
                {t(`recurring.cat_${r.service_category}` as 'recurring.cat_idc')}
              </Tag>
            )}
          </Space>
          <div style={{ fontSize: 12, color: token.colorTextTertiary }}>
            {[r.supplier_name, r.company_name, r.owner_name].filter(Boolean).join(' · ') || '-'}
          </div>
        </div>
      ),
    },
    {
      title: t('recurring.billing_cycle'),
      width: 145,
      render: (_, r) => {
        const cycleLabel = r.billing_cycle
          ? t(`recurring.cycle_${r.billing_cycle}` as 'recurring.cycle_monthly')
          : '-'
        const modeLabel =
          r.billing_mode === 'fixed'
            ? t('recurring.mode_fixed')
            : r.billing_mode === 'usage_based'
              ? t('recurring.mode_usage')
              : ''
        return (
          <div>
            <div>{cycleLabel}</div>
            {modeLabel && (
              <div style={{ fontSize: 11, color: token.colorTextTertiary }}>{modeLabel}</div>
            )}
          </div>
        )
      },
    },
    {
      title: t('recurring.col_period_amount'),
      align: 'right',
      width: 165,
      render: (_, r) => (
        <div>
          <div>{fmtAmountNode(r.estimated_period_amount ?? r.total_amount, r.currency)}</div>
          {r.monthly_budget_cap && (
            <div style={{ fontSize: 11, color: token.colorTextTertiary }}>
              {t('recurring.cap_short')} {fmtAmount(r.monthly_budget_cap, r.currency)}
            </div>
          )}
        </div>
      ),
    },
    {
      title: t('field.status'),
      dataIndex: 'status',
      width: 96,
      filters: [
        { text: t('status.active'), value: 'active' },
        { text: t('status.superseded'), value: 'superseded' },
        { text: t('status.terminated'), value: 'terminated' },
        { text: t('status.expired'), value: 'expired' },
      ],
      onFilter: (value, record) => record.status === value,
      render: (s: string) => <StatusTag status={s} variant="dot" />,
    },
    {
      title: t('field.expiry_date'),
      dataIndex: 'expiry_date',
      width: 112,
      render: (v: string | null) =>
        v ? <MonoNum style={{ whiteSpace: 'nowrap' }}>{v}</MonoNum> : '-',
    },
    ...(canWrite
      ? [
          {
            title: t('field.actions'),
            key: 'actions',
            width: 220,
            render: (_: unknown, r: Contract) => renderActions(r),
          },
        ]
      : []),
  ]

  const poContracts = useMemo(
    () => rows.filter((c) => !c.contract_type || c.contract_type === 'po_linked'),
    [rows],
  )

  const recurringContracts = useMemo(
    () => rows.filter((c) => c.contract_type === 'recurring_service'),
    [rows],
  )

  const renderCountPill = (count: number, emphasize = false) =>
    count > 0 ? (
      <span
        style={{
          marginInlineStart: 6,
          padding: '0 6px',
          borderRadius: 10,
          fontSize: 11,
          lineHeight: '18px',
          display: 'inline-block',
          fontFamily: 'var(--font-mono)',
          background: emphasize ? 'var(--color-primary-500)' : token.colorFillSecondary,
          color: emphasize ? '#fff' : token.colorTextSecondary,
        }}
      >
        {count}
      </span>
    ) : null

  const searchSection = (
    <Card size="small">
      <Input.Search
        placeholder={t('contract.search_placeholder')}
        enterButton={
          <Button icon={<SearchOutlined />} type="primary">
            {t('contract.search_btn')}
          </Button>
        }
        value={query}
        onChange={(e) => setQuery(e.target.value)}
        onSearch={doSearch}
      />
      {searchedQuery && (
        <Table
          style={{ marginTop: 12 }}
          rowKey="id"
          dataSource={searchHits}
          loading={searching}
          pagination={false}
          size="small"
          locale={{
            emptyText: (
              <EmptyState
                illustration="search"
                size="compact"
                title={t('contract.search_no_results', { query: searchedQuery })}
                description={t('contract.search_no_results_hint')}
              />
            ),
          }}
          columns={[
            {
              title: t('field.contract_number'),
              dataIndex: 'contract_number',
              render: (v, r) => <ResourcePreviewLink type="contract" id={r.id} label={v} />,
            },
            { title: t('field.title'), dataIndex: 'title' },
            {
              title: t('contract.match_col'),
              dataIndex: 'matched_in',
              render: (v: string[]) => v.map((m, i) => <Tag key={i}>{m.slice(0, 60)}</Tag>),
            },
            {
              title: t('field.expiry_date'),
              dataIndex: 'expiry_date',
              width: 112,
              render: (v: string | null) =>
                v ? <MonoNum style={{ whiteSpace: 'nowrap' }}>{v}</MonoNum> : '-',
            },
          ]}
        />
      )}
    </Card>
  )

  const poTabItem = {
    key: 'po' as const,
    label: (
      <span>
        {t('recurring.kind_po_linked')}
        {renderCountPill(poContracts.length)}
      </span>
    ),
    children: (
      <Space direction="vertical" size="middle" style={{ width: '100%' }}>
        {searchSection}
        <Card
          styles={{ body: { padding: 0 } }}
          extra={
            expiring.length > 0 ? (
              <Typography.Text type="warning" style={{ fontSize: 12 }}>
                {t('contract.expiring_title', { count: expiring.length })}
              </Typography.Text>
            ) : null
          }
        >
          <Table<Contract>
            rowKey="id"
            dataSource={poContracts}
            columns={poColumns}
            loading={loading}
            pagination={pagination}
            scroll={{ x: 1050 }}
          />
        </Card>
      </Space>
    ),
  }

  const recurringTabItem = {
    key: 'recurring' as const,
    label: (
      <span>
        {t('recurring.kind_recurring')}
        {renderCountPill(recurringContracts.length)}
      </span>
    ),
    children: (
      <Space direction="vertical" size="middle" style={{ width: '100%' }}>
        {searchSection}
        <Card styles={{ body: { padding: 0 } }}>
          <Table<Contract>
            rowKey="id"
            dataSource={recurringContracts}
            columns={recurringColumns}
            loading={loading}
            pagination={pagination}
            scroll={{ x: 1050 }}
          />
        </Card>
      </Space>
    ),
  }

  const billsTabItem = {
    key: 'bills' as const,
    label: (
      <span>
        {t('recurring.tab_monthly_bills')}
        {renderCountPill(pendingBillsCount, true)}
      </span>
    ),
    children: <MonthlyBillsWorkbench onCountChange={setPendingBillsCount} />,
  }

  const tabItems = isItSpecialist
    ? [billsTabItem, recurringTabItem]
    : [poTabItem, recurringTabItem, billsTabItem]

  return (
    <Space direction="vertical" size="middle" style={{ width: '100%' }}>
      <div
        style={{
          display: 'flex',
          justifyContent: 'space-between',
          alignItems: 'center',
          flexWrap: 'wrap',
          gap: 12,
        }}
      >
        <Typography.Title level={3} style={{ margin: 0 }}>
          {isItSpecialist ? t('recurring.nav_bills') : t('nav.contracts')}
        </Typography.Title>
        <Space wrap>
          {canWrite && (
            <Button
              type="primary"
              icon={<PlusOutlined />}
              onClick={() => setRecurringModalOpen(true)}
            >
              {t('recurring.create_contract_btn')}
            </Button>
          )}
          {canExportData && !isItSpecialist && (
            <Button icon={<DownloadOutlined />} onClick={() => setExportOpen(true)}>
              {t('button.export')}
            </Button>
          )}
          {canWrite && (
            <Upload
              accept=".pdf,.jpg,.jpeg,.png"
              showUploadList={false}
              beforeUpload={async (file) => {
                const hideLoading = message.loading(t('contract.extracting'), 0)
                try {
                  const doc = await api.uploadDocument(file, 'contract')
                  const result = await api.extractContract(doc.id)
                  hideLoading()
                  if (result.error) {
                    void message.error(result.error)
                    return false
                  }
                  setExtractedData(result as unknown as Record<string, unknown>)
                  setScanCreateOpen(true)
                } catch (e) {
                  hideLoading()
                  void message.error(extractError(e).detail)
                }
                return false
              }}
            >
              <Button icon={<ScanOutlined />}>{t('contract.scan_create')}</Button>
            </Upload>
          )}
        </Space>
      </div>

      <Tabs
        activeKey={activeTab}
        onChange={(key) => setActiveTab(key as ContractsTabKey)}
        items={tabItems}
      />

      <ExportDrawer
        datasetKey="contracts"
        open={exportOpen}
        onClose={() => setExportOpen(false)}
        pageFilters={{ keyword: query }}
      />

      <RecurringContractModal
        open={recurringModalOpen}
        onClose={() => setRecurringModalOpen(false)}
        onCreated={() => {
          setActiveTab('recurring')
          void load()
        }}
      />

      <ContractFormModal
        open={editing !== null}
        mode="edit"
        contract={editing}
        onClose={() => setEditing(null)}
        onSaved={() => {
          setEditing(null)
          void load()
        }}
      />
      <ContractFormModal
        open={scanCreateOpen}
        mode="create"
        initialValues={extractedData || undefined}
        onClose={() => {
          setScanCreateOpen(false)
          setExtractedData(null)
        }}
        onSaved={() => {
          setScanCreateOpen(false)
          setExtractedData(null)
          void load()
        }}
      />
    </Space>
  )
}
