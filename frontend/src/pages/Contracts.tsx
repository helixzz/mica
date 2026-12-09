import { DeleteOutlined, DownloadOutlined, EditOutlined, PlusOutlined, RobotOutlined, ScanOutlined, SearchOutlined, StopOutlined, UploadOutlined } from '@ant-design/icons'
import {
  Badge,
  Button,
  Card,
  Dropdown,
  Input,
  Modal,
  Segmented,
  Space,
  Table,
  Tabs,
  Tag,
  Typography,
  Upload,
  message,
} from 'antd'
import type { ColumnsType } from 'antd/es/table'
import { useCallback, useEffect, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Link, useSearchParams } from 'react-router-dom'

import { api, type Contract, type ContractExpiring, type ContractSearchHit } from '@/api'
import { extractError } from '@/api/client'
import { useAuth } from '@/auth/useAuth'
import { MonthlyBillsWorkbench } from '@/components/Contract/MonthlyBillsWorkbench'
import { RecurringContractModal } from '@/components/Contract/RecurringContractModal'
import { ContractFormModal } from '@/components/ContractFormModal'
import { EmptyState } from '@/components/ui'
import { ExportDrawer, canExport } from '@/components/Export'
import { ResourcePreviewLink } from '@/components/ResourcePreview'
import { useTablePagination } from '@/hooks/useTablePagination'
import { fmtAmountNode } from '@/utils/format'
import { showUndoToast } from '@/utils/undo'
import { MonoId } from '@/components/ui/Mono'
import { StatusTag } from '@/components/ui/StatusTag'

export function ContractsPage() {
  const { t } = useTranslation()
  const [searchParams, setSearchParams] = useSearchParams()
  const user = useAuth((s) => s.user)
  const isItSpecialist = user?.role === 'it_specialist'
  const activeTab = searchParams.get('tab') === 'bills' || (isItSpecialist && !searchParams.get('tab'))
    ? 'bills'
    : 'list'
  const [contractKind, setContractKind] = useState<'po_linked' | 'recurring_service'>(
    isItSpecialist ? 'recurring_service' : 'po_linked',
  )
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
  const canDelete = Boolean(user && ['admin', 'procurement_mgr', 'it_buyer'].includes(user.role))
  const canTransition = Boolean(
    user && ['admin', 'procurement_mgr', 'it_buyer'].includes(user.role),
  )

  const load = useCallback(async () => {
    setLoading(true)
    try {
      const [a, b] = await Promise.all([
        api.listContracts().catch(() => []),
        api.listExpiringContracts(30).catch(() => [])
      ])
      setRows(a)
      setExpiring(b)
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
    // Without this the panel showed nothing at all when a search failed or
    // matched nothing, which read as "search is broken".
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
          showUndoToast(t('undo.deleted', { item: t('nav.contracts') }), async () => {
            await api.restoreFromRecycleBin('contract', contract.id)
            void load()
          }, 8000)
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
      title: t('contract.confirm_status_title', { status: t(`status.${next}` as 'status.active') }),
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

  const columns: ColumnsType<Contract> = [
    {
      title: t('field.contract_number'),
      dataIndex: 'contract_number',
      render: (v, r) => <ResourcePreviewLink type="contract" variant="primary" id={r.id} label={v} />,
    },
    { title: t('field.title'), dataIndex: 'title' },
    {
      title: t('field.po_number'),
      dataIndex: 'po_number',
      render: (v: string | null, r) =>
        v ? <ResourcePreviewLink type="po" id={r.po_id} label={v} /> : '-',
    },
    {
      title: t('field.status'),
      dataIndex: 'status',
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
      render: (_, r) => fmtAmountNode(r.total_amount, r.currency),
    },
    { title: t('field.signed_date'), dataIndex: 'signed_date' },
    { title: t('field.expiry_date'), dataIndex: 'expiry_date' },
    {
      title: t('field.actions'),
      key: 'actions',
      width: 200,
      render: (_, r) => {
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
      },
    },
  ]

  const displayedContracts = useMemo(() => {
    if (isItSpecialist || contractKind === 'recurring_service') {
      return rows.filter((c) => c.contract_type === 'recurring_service')
    }
    return rows.filter((c) => !c.contract_type || c.contract_type === 'po_linked')
  }, [rows, contractKind, isItSpecialist])

  const recurringCount = useMemo(
    () => rows.filter((c) => c.contract_type === 'recurring_service').length,
    [rows],
  )

  return (
    <Space direction="vertical" size="large" style={{ width: '100%' }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 12 }}>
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
                  if (result.error) { void message.error(result.error); return false }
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
        onChange={(key) => {
          setSearchParams(
            (prev) => {
              const next = new URLSearchParams(prev)
              if (key === 'bills') next.set('tab', 'bills')
              else next.set('tab', 'list')
              return next
            },
            { replace: true },
          )
        }}
        items={[
          {
            key: 'list',
            label: isItSpecialist ? t('recurring.tab_service_contracts') : t('recurring.tab_contract_ledger'),
            children: (
              <Space direction="vertical" size="large" style={{ width: '100%' }}>
                <Card>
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
                    size="large"
                  />
                  {searchedQuery && (
                    <Table
                      style={{ marginTop: 16 }}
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
                        { title: t('field.expiry_date'), dataIndex: 'expiry_date' },
                      ]}
                    />
                  )}
                </Card>

                <Card
                  title={
                    <Space wrap>
                      <span>{t('contract.all_title')}</span>
                      {!isItSpecialist && (
                        <Segmented<'po_linked' | 'recurring_service'>
                          size="small"
                          value={contractKind}
                          onChange={(v) => setContractKind(v)}
                          options={[
                            { label: t('recurring.kind_po_linked'), value: 'po_linked' },
                            {
                              label: `${t('recurring.kind_recurring')} (${recurringCount})`,
                              value: 'recurring_service',
                            },
                          ]}
                        />
                      )}
                    </Space>
                  }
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
                    dataSource={displayedContracts}
                    columns={columns}
                    loading={loading}
                    pagination={pagination}
                    scroll={{ x: 1100 }}
                  />
                </Card>
              </Space>
            ),
          },
          {
            key: 'bills',
            label: (
              <Space size={6}>
                <span>{t('recurring.tab_monthly_bills')}</span>
                {pendingBillsCount > 0 && <Badge count={pendingBillsCount} size="small" />}
              </Space>
            ),
            children: <MonthlyBillsWorkbench onCountChange={setPendingBillsCount} />,
          },
        ]}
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
          setContractKind('recurring_service')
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
        onClose={() => { setScanCreateOpen(false); setExtractedData(null) }}
        onSaved={() => {
          setScanCreateOpen(false)
          setExtractedData(null)
          void load()
        }}
      />
    </Space>
  )
}
