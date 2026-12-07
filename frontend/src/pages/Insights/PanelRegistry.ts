import { lazy, type ReactNode } from 'react'

export type InsightsCategory = 'all' | 'operations' | 'finance' | 'sourcing'

export interface PanelProps {
  width?: number
  height?: number
  /** Incremented whenever the user clicks the panel-level or page-level refresh button. */
  refreshKey?: number
  /** Register compact controls (e.g. currency or quarter selector) directly in the single PanelWrapper header. */
  onHeaderExtra?: (node: ReactNode) => void
}

export interface PanelDefinition {
  id: string
  titleKey: string
  descriptionKey: string
  category: Exclude<InsightsCategory, 'all'>
  /** True when the panel renders a flush full-bleed Table so PanelWrapper skips inner body padding. */
  flushBody?: boolean
  defaultSize: { w: number; h: number } // 12-col grid (6 = half width, 12 = full width)
  component: React.LazyExoticComponent<React.ComponentType<PanelProps>>
}

const registry = new Map<string, PanelDefinition>()

export function registerPanel(def: PanelDefinition) {
  registry.set(def.id, def)
}

export function getPanel(id: string): PanelDefinition | undefined {
  return registry.get(id)
}

export function getAllPanels(): PanelDefinition[] {
  return Array.from(registry.values())
}

registerPanel({
  id: 'workflow_kanban',
  titleKey: 'insights.workflow_kanban',
  descriptionKey: 'insights.workflow_kanban_desc',
  category: 'operations',
  defaultSize: { w: 12, h: 6 },
  component: lazy(() => import('./panels/WorkflowKanbanPanel')),
})

registerPanel({
  id: 'delivery_calendar',
  titleKey: 'insights.delivery_calendar',
  descriptionKey: 'insights.delivery_calendar_desc',
  category: 'operations',
  defaultSize: { w: 12, h: 6 },
  component: lazy(() => import('./panels/DeliveryCalendarPanel')),
})

registerPanel({
  id: 'anomaly_wall',
  titleKey: 'insights.anomaly_wall',
  descriptionKey: 'insights.anomaly_wall_desc',
  category: 'finance',
  defaultSize: { w: 6, h: 6 },
  component: lazy(() => import('./panels/AnomalyWallPanel')),
})

registerPanel({
  id: 'cash_flow',
  titleKey: 'insights.cash_flow',
  descriptionKey: 'insights.cash_flow_desc',
  category: 'finance',
  defaultSize: { w: 6, h: 6 },
  component: lazy(() => import('./panels/CashFlowForecastPanel')),
})

registerPanel({
  id: 'budget_gauge',
  titleKey: 'insights.budget_gauge',
  descriptionKey: 'insights.budget_gauge_desc',
  category: 'finance',
  defaultSize: { w: 6, h: 5 },
  component: lazy(() => import('./panels/BudgetGaugePanel')),
})

registerPanel({
  id: 'approval_bottleneck',
  titleKey: 'insights.approval_bottleneck',
  descriptionKey: 'insights.approval_bottleneck_desc',
  category: 'operations',
  defaultSize: { w: 6, h: 6 },
  component: lazy(() => import('./panels/ApprovalBottleneckPanel')),
})

registerPanel({
  id: 'supplier_scorecard',
  titleKey: 'insights.supplier_scorecard',
  descriptionKey: 'insights.supplier_scorecard_desc',
  category: 'sourcing',
  flushBody: true,
  defaultSize: { w: 6, h: 6 },
  component: lazy(() => import('./panels/SupplierScorecardPanel')),
})

registerPanel({
  id: 'category_radar',
  titleKey: 'insights.category_radar',
  descriptionKey: 'insights.category_radar_desc',
  category: 'sourcing',
  flushBody: true,
  defaultSize: { w: 6, h: 6 },
  component: lazy(() => import('./panels/CategoryRadarPanel')),
})

registerPanel({
  id: 'quarterly_summary',
  titleKey: 'insights.quarterly_summary',
  descriptionKey: 'insights.quarterly_summary_desc',
  category: 'finance',
  defaultSize: { w: 12, h: 5 },
  component: lazy(() => import('./panels/QuarterlySummaryPanel')),
})
