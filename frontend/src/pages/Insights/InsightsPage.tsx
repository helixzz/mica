import { useEffect, useMemo, useState } from 'react'
import { Button, Col, Empty, Row, Segmented, Skeleton, Space, Tooltip, Typography, message, theme } from 'antd'
import {
  CloseOutlined,
  EditOutlined,
  PlusOutlined,
  ReloadOutlined,
  SaveOutlined,
  UndoOutlined,
} from '@ant-design/icons'
import { useTranslation } from 'react-i18next'
import {
  DndContext,
  KeyboardSensor,
  PointerSensor,
  closestCenter,
  useSensor,
  useSensors,
  type DragEndEvent,
} from '@dnd-kit/core'
import {
  SortableContext,
  arrayMove,
  rectSortingStrategy,
  sortableKeyboardCoordinates,
} from '@dnd-kit/sortable'

import { api, type PanelConfig } from '../../api'
import otterWelcome from '../../assets/illustrations/otter-welcome.svg'
import { getAllPanels, getPanel, type InsightsCategory } from './PanelRegistry'
import PanelWrapper from './PanelWrapper'

const { Title } = Typography

export default function InsightsPage() {
  const { t } = useTranslation()
  const { token } = theme.useToken()
  const [panels, setPanels] = useState<PanelConfig[]>([])
  const [isEditMode, setIsEditMode] = useState(false)
  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)
  const [category, setCategory] = useState<InsightsCategory>('all')
  const [globalRefreshKey, setGlobalRefreshKey] = useState(0)

  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 5 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }),
  )

  useEffect(() => {
    void loadConfig()
  }, [])

  const loadConfig = async () => {
    try {
      setLoading(true)
      const data = await api.getInsightsDashboardConfig()
      if (data.panels && data.panels.length > 0) {
        setPanels(data.panels)
      } else {
        const defaults = await api.getInsightsRoleDefaults()
        setPanels(defaults.panels || [])
      }
    } catch (error) {
      console.error('Failed to load insights config:', error)
      void message.error(t('error.load_failed'))
    } finally {
      setLoading(false)
    }
  }

  const handleSave = async () => {
    try {
      setSaving(true)
      await api.saveInsightsDashboardConfig(panels)
      void message.success(t('insights.layout_saved'))
      setIsEditMode(false)
    } catch (error) {
      console.error('Failed to save insights config:', error)
      void message.error(t('error.save_failed'))
    } finally {
      setSaving(false)
    }
  }

  const handleResetDefaults = async () => {
    try {
      const defaults = await api.getInsightsRoleDefaults()
      const next = defaults.panels || []
      setPanels(next)
      await api.saveInsightsDashboardConfig(next)
      void message.success(t('insights.reset_done'))
      setIsEditMode(false)
    } catch (error) {
      console.error('Failed to reset insights layout:', error)
      void message.error(t('error.save_failed'))
    }
  }

  const handleCancel = () => {
    setIsEditMode(false)
    void loadConfig()
  }

  const handleRemovePanel = (panelId: string) => {
    setPanels((prev) => prev.filter((p) => p.panel_id !== panelId))
  }

  const handleToggleWidth = (panelId: string) => {
    setPanels((prev) =>
      prev.map((p) => (p.panel_id === panelId ? { ...p, w: p.w >= 12 ? 6 : 12 } : p)),
    )
  }

  const handleAddPanel = (panelId: string) => {
    const def = getPanel(panelId)
    if (!def) return
    setPanels((prev) => [
      ...prev,
      { panel_id: panelId, x: 0, y: 0, w: def.defaultSize.w, h: def.defaultSize.h },
    ])
  }

  const handleDragEnd = (event: DragEndEvent) => {
    const { active, over } = event
    if (over && active.id !== over.id) {
      setPanels((items) => {
        const oldIndex = items.findIndex((item) => item.panel_id === active.id)
        const newIndex = items.findIndex((item) => item.panel_id === over.id)
        return arrayMove(items, oldIndex, newIndex)
      })
    }
  }

  const availablePanels = useMemo(
    () => getAllPanels().filter((def) => !panels.some((p) => p.panel_id === def.id)),
    [panels],
  )

  const visiblePanels = useMemo(() => {
    if (isEditMode || category === 'all') return panels
    return panels.filter((cfg) => getPanel(cfg.panel_id)?.category === category)
  }, [panels, category, isEditMode])

  if (loading) {
    return (
      <Space direction="vertical" size="middle" style={{ width: '100%' }}>
        <Skeleton active title={{ width: 200 }} paragraph={{ rows: 2 }} />
        <Row gutter={[14, 14]}>
          <Col xs={24} lg={12}>
            <Skeleton active paragraph={{ rows: 5 }} />
          </Col>
          <Col xs={24} lg={12}>
            <Skeleton active paragraph={{ rows: 5 }} />
          </Col>
        </Row>
      </Space>
    )
  }

  return (
    <Space direction="vertical" size={14} style={{ width: '100%' }}>
      {/* Compact single-row workbench toolbar */}
      <div
        style={{
          display: 'flex',
          justifyContent: 'space-between',
          alignItems: 'center',
          flexWrap: 'wrap',
          gap: 12,
          paddingBottom: 10,
          borderBottom: `1px solid ${token.colorBorderSecondary}`,
        }}
      >
        <Space size={12} wrap align="center">
          <Title
            level={3}
            style={{ margin: 0, fontWeight: 600, letterSpacing: 'var(--tracking-heading)' }}
          >
            {t('insights.title')}
          </Title>
          {!isEditMode && (
            <Segmented
              size="small"
              value={category}
              onChange={(val) => setCategory(val as InsightsCategory)}
              options={[
                { label: t('insights.cat_all'), value: 'all' },
                { label: t('insights.cat_operations'), value: 'operations' },
                { label: t('insights.cat_finance'), value: 'finance' },
                { label: t('insights.cat_sourcing'), value: 'sourcing' },
              ]}
            />
          )}
        </Space>

        <Space size={8} wrap>
          {isEditMode ? (
            <>
              <Button icon={<UndoOutlined />} onClick={() => void handleResetDefaults()}>
                {t('insights.reset_layout')}
              </Button>
              <Button icon={<CloseOutlined />} onClick={handleCancel}>
                {t('insights.cancel_edit')}
              </Button>
              <Button
                type="primary"
                icon={<SaveOutlined />}
                loading={saving}
                onClick={() => void handleSave()}
              >
                {t('insights.save_layout')}
              </Button>
            </>
          ) : (
            <>
              <Tooltip title={t('insights.refresh_all')}>
                <Button
                  icon={<ReloadOutlined />}
                  onClick={() => setGlobalRefreshKey((k) => k + 1)}
                >
                  {t('common.refresh', '刷新')}
                </Button>
              </Tooltip>
              <Button icon={<EditOutlined />} onClick={() => setIsEditMode(true)}>
                {t('insights.edit_mode')}
              </Button>
            </>
          )}
        </Space>
      </div>

      {/* Add-panel tray shown only while editing */}
      {isEditMode && (
        <div
          style={{
            padding: '10px 14px',
            background: 'var(--color-bg-subtle)',
            border: `1px solid ${token.colorBorderSecondary}`,
            borderRadius: 'var(--radius-md)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            flexWrap: 'wrap',
            gap: 8,
          }}
        >
          <Space wrap size={6}>
            <Typography.Text type="secondary" style={{ fontSize: 12 }}>
              {availablePanels.length > 0
                ? `${t('insights.add_panel')}:`
                : t('insights.all_panels_added')}
            </Typography.Text>
            {availablePanels.map((def) => (
              <Button
                key={def.id}
                size="small"
                icon={<PlusOutlined />}
                onClick={() => handleAddPanel(def.id)}
              >
                {t(def.titleKey)}
              </Button>
            ))}
          </Space>
          <Typography.Text type="secondary" style={{ fontSize: 12 }}>
            {t('insights.edit_hint')}
          </Typography.Text>
        </div>
      )}

      {visiblePanels.length === 0 ? (
        <Empty
          image={otterWelcome}
          imageStyle={{ height: 110 }}
          description={t('insights.no_panels')}
        >
          <Space>
            {category !== 'all' && (
              <Button onClick={() => setCategory('all')}>{t('insights.cat_all')}</Button>
            )}
            {!isEditMode && (
              <Button type="primary" onClick={() => setIsEditMode(true)}>
                {t('insights.edit_mode')}
              </Button>
            )}
          </Space>
        </Empty>
      ) : (
        <DndContext
          sensors={sensors}
          collisionDetection={closestCenter}
          onDragEnd={handleDragEnd}
        >
          <SortableContext
            items={visiblePanels.map((p) => p.panel_id)}
            strategy={rectSortingStrategy}
          >
            <Row gutter={[14, 14]} align="stretch">
              {visiblePanels.map((config) => {
                const def = getPanel(config.panel_id)
                if (!def) return null
                const span = config.w >= 12 ? 24 : 12
                return (
                  <Col key={config.panel_id} xs={24} xl={span}>
                    <PanelWrapper
                      panelDef={def}
                      config={config}
                      isEditMode={isEditMode}
                      globalRefreshKey={globalRefreshKey}
                      onRemove={handleRemovePanel}
                      onToggleWidth={handleToggleWidth}
                    />
                  </Col>
                )
              })}
            </Row>
          </SortableContext>
        </DndContext>
      )}
    </Space>
  )
}
