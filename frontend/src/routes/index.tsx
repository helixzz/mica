import { Spin } from 'antd'
import { lazy, Suspense, useEffect } from 'react'
import { Navigate, Route, Routes, useLocation } from 'react-router-dom'

import { AppLayout } from '@/components/Layout/AppLayout'
import { useAuth } from '@/auth/useAuth'
import { useUiConfig } from '@/stores/uiConfig'
import { getToken } from '@/api/client'
import { SkeletonPage } from '@/components/ui/SkeletonPage'
import { NotFound } from '@/pages/NotFound'
import { ErrorBoundary } from '@/components/ErrorBoundary'

const AdminPage = lazy(() =>
  import('@/pages/Admin').then((m) => ({ default: m.AdminPage })),
)
const ApiTokensSettingsPage = lazy(() =>
  import('@/pages/Settings/ApiTokens').then((m) => ({
    default: m.ApiTokensPage,
  })),
)
const ApprovalsPage = lazy(() =>
  import('@/pages/Approvals').then((m) => ({ default: m.ApprovalsPage })),
)
const ContractDetailPage = lazy(() =>
  import('@/pages/ContractDetail').then((m) => ({
    default: m.ContractDetailPage,
  })),
)
const ContractsPage = lazy(() =>
  import('@/pages/Contracts').then((m) => ({ default: m.ContractsPage })),
)
const InsightsPage = lazy(() => import('@/pages/Insights'))
const DashboardPage = lazy(() =>
  import('@/pages/Dashboard').then((m) => ({ default: m.DashboardPage })),
)
const DeliveryPlans = lazy(() => import('@/pages/DeliveryPlans').then((m) => ({ default: m.DeliveryPlansPage })))
const InvoiceDetailPage = lazy(() =>
  import('@/pages/InvoiceDetail').then((m) => ({
    default: m.InvoiceDetailPage,
  })),
)
const InvoicesPage = lazy(() =>
  import('@/pages/Invoices').then((m) => ({ default: m.InvoicesPage })),
)
const LoginPage = lazy(() =>
  import('@/pages/Login').then((m) => ({ default: m.LoginPage })),
)
const SsoCallbackPage = lazy(() =>
  import('@/pages/SsoCallback').then((m) => ({ default: m.SsoCallbackPage })),
)
const NotificationCenter = lazy(() => import('@/pages/NotificationCenter'))
const PaymentsPage = lazy(() =>
  import('@/pages/Payments').then((m) => ({ default: m.PaymentsPage })),
)
const PODetailPage = lazy(() =>
  import('@/pages/PurchaseOrders/PODetail').then((m) => ({
    default: m.PODetailPage,
  })),
)
const POListPage = lazy(() =>
  import('@/pages/PurchaseOrders/POList').then((m) => ({
    default: m.POListPage,
  })),
)
const PRDetailPage = lazy(() =>
  import('@/pages/PurchaseRequisitions/PRDetail').then((m) => ({
    default: m.PRDetailPage,
  })),
)
const PREditPage = lazy(() =>
  import('@/pages/PurchaseRequisitions/PREdit').then((m) => ({
    default: m.PREditPage,
  })),
)
const PRListPage = lazy(() =>
  import('@/pages/PurchaseRequisitions/PRList').then((m) => ({
    default: m.PRListPage,
  })),
)
const PRNewPage = lazy(() =>
  import('@/pages/PurchaseRequisitions/PRNew').then((m) => ({
    default: m.PRNewPage,
  })),
)
const SearchResults = lazy(() => import('@/pages/SearchResults'))
const ShipmentsPage = lazy(() =>
  import('@/pages/Shipments').then((m) => ({ default: m.ShipmentsPage })),
)
const SKUPage = lazy(() =>
  import('@/pages/SKU').then((m) => ({ default: m.SKUPage })),
)
const RFQListPage = lazy(() => import('@/pages/RFQList'))
const RFQNewPage = lazy(() => import('@/pages/RFQNew'))
const RFQEditPage = lazy(() => import('@/pages/RFQEdit').then(m => ({ default: m.RFQEditPage })))
const RFQDetailPage = lazy(() => import('@/pages/RFQDetail'))
const SuppliersPage = lazy(() => import('@/pages/Suppliers'))
const SupplierDetailPage = lazy(() => import('@/pages/SupplierDetail'))
const ItemDetailPage = lazy(() => import('@/pages/ItemDetail'))
const ItemsPage = lazy(() => import('@/pages/Items'))
const SupplierPortalPage = lazy(() =>
  import('@/pages/SupplierPortal').then((m) => ({ default: m.default })),
)

function PageFallback() {
  return (
    <div style={{ padding: '24px' }}>
      <SkeletonPage />
    </div>
  )
}

function Protected({ children }: { children: React.ReactNode }) {
  const { user, initialized, loadMe } = useAuth()
  const loc = useLocation()

  useEffect(() => {
    if (!initialized && getToken()) void loadMe()
    if (!initialized && !getToken()) useAuth.setState({ initialized: true })
    void useUiConfig.getState().load()
  }, [initialized, loadMe])

  if (!initialized) {
    return (
      <div
        style={{
          minHeight: '100vh',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
        }}
      >
        <Spin size="large" />
      </div>
    )
  }
  if (!user) return <Navigate to="/login" replace state={{ from: loc }} />
  return <>{children}</>
}

function HomeRedirect() {
  const { user } = useAuth()
  if (user && (user.role === 'requester' || user.role === 'it_specialist')) {
    return <Navigate to="/purchase-requisitions" replace />
  }
  return <Navigate to="/dashboard" replace />
}

function ProcurementGate({ children }: { children: React.ReactNode }) {
  const { user } = useAuth()
  if (!user || user.role === 'requester' || user.role === 'it_specialist') {
    return <Navigate to="/purchase-requisitions" replace />
  }
  return <>{children}</>
}

function AnalyticsGate({ children }: { children: React.ReactNode }) {
  const { user } = useAuth()
  if (!user || user.role === 'requester' || user.role === 'it_specialist') {
    return <Navigate to="/purchase-requisitions" replace />
  }
  return <>{children}</>
}

function RequesterBlockedGate({ children }: { children: React.ReactNode }) {
  const { user } = useAuth()
  if (!user || user.role === 'requester') {
    return <Navigate to="/purchase-requisitions" replace />
  }
  return <>{children}</>
}

const PROCUREMENT_ROLES = ['admin', 'it_buyer', 'procurement_mgr', 'finance_auditor'] as const

function hideForRequester(children: React.ReactNode) {
  const user = useAuth.getState().user
  if (!user || user.role === 'requester') return null
  return children
}

export function AppRoutes() {
  return (
    <ErrorBoundary>
      <Suspense fallback={<PageFallback />}>
        <Routes>
          <Route path="/login" element={<LoginPage />} />
          <Route path="/sso-callback" element={<SsoCallbackPage />} />
          <Route path="/portal/:token" element={<SupplierPortalPage />} />
          <Route
            element={
              <Protected>
                <AppLayout />
              </Protected>
            }
          >
            <Route path="/" element={<HomeRedirect />} />
            <Route path="/dashboard" element={<AnalyticsGate><DashboardPage /></AnalyticsGate>} />
            <Route path="/insights" element={<AnalyticsGate><InsightsPage /></AnalyticsGate>} />
            <Route path="/approvals" element={<RequesterBlockedGate><ApprovalsPage /></RequesterBlockedGate>} />
            <Route path="/purchase-requisitions" element={<PRListPage />} />
            <Route path="/purchase-requisitions/new" element={<PRNewPage />} />
            <Route path="/purchase-requisitions/new/:copyId" element={<PRNewPage />} />
            <Route path="/purchase-requisitions/:id/edit" element={<PREditPage />} />
            <Route path="/purchase-requisitions/:id" element={<PRDetailPage />} />
            <Route path="/purchase-orders" element={<RequesterBlockedGate><POListPage /></RequesterBlockedGate>} />
            <Route path="/purchase-orders/:id" element={<RequesterBlockedGate><PODetailPage /></RequesterBlockedGate>} />
            <Route path="/contracts" element={<RequesterBlockedGate><ContractsPage /></RequesterBlockedGate>} />
            <Route path="/contracts/:id" element={<RequesterBlockedGate><ContractDetailPage /></RequesterBlockedGate>} />
            <Route path="/shipments" element={<RequesterBlockedGate><ShipmentsPage /></RequesterBlockedGate>} />
            <Route path="/delivery-plans" element={<RequesterBlockedGate><DeliveryPlans /></RequesterBlockedGate>} />
            <Route path="/payments" element={<ProcurementGate><PaymentsPage /></ProcurementGate>} />
            <Route path="/invoices" element={<ProcurementGate><InvoicesPage /></ProcurementGate>} />
            <Route path="/invoices/:id" element={<ProcurementGate><InvoiceDetailPage /></ProcurementGate>} />
            <Route path="/sku" element={<ProcurementGate><SKUPage /></ProcurementGate>} />
            <Route path="/rfqs" element={<ProcurementGate><RFQListPage /></ProcurementGate>} />
            <Route path="/rfqs/new" element={<ProcurementGate><RFQNewPage /></ProcurementGate>} />
            <Route path="/rfqs/:id/edit" element={<ProcurementGate><RFQEditPage /></ProcurementGate>} />
            <Route path="/rfqs/:id" element={<ProcurementGate><RFQDetailPage /></ProcurementGate>} />
            <Route path="/suppliers" element={<ProcurementGate><SuppliersPage /></ProcurementGate>} />
            <Route path="/suppliers/:id" element={<ProcurementGate><SupplierDetailPage /></ProcurementGate>} />
            <Route path="/items" element={<ProcurementGate><ItemsPage /></ProcurementGate>} />
            <Route path="/items/:id" element={<ProcurementGate><ItemDetailPage /></ProcurementGate>} />
            <Route path="/admin" element={<AdminPage />} />
            <Route path="/admin/system-params" element={<AdminPage />} />
            <Route path="/admin/feishu" element={<AdminPage />} />
            <Route path="/admin/approval-rules" element={<AdminPage />} />
            <Route path="/admin/users" element={<AdminPage />} />
            <Route path="/admin/companies" element={<AdminPage />} />
            <Route path="/admin/departments" element={<AdminPage />} />
            <Route path="/admin/ai-models" element={<AdminPage />} />
            <Route path="/admin/ai-routing" element={<AdminPage />} />
            <Route path="/admin/ai-logs" element={<AdminPage />} />
            <Route path="/admin/audit-logs" element={<AdminPage />} />
            <Route path="/admin/notification-deliveries" element={<AdminPage />} />
            <Route path="/admin/import" element={<AdminPage />} />
            <Route path="/admin/document-templates" element={<AdminPage />} />
            <Route path="/admin/scheduler" element={<AdminPage />} />
            <Route path="/settings/api-tokens" element={<ApiTokensSettingsPage />} />
            <Route path="/search" element={<SearchResults />} />
            <Route path="/notifications" element={<NotificationCenter />} />
            <Route path="*" element={<NotFound />} />
          </Route>
        </Routes>
      </Suspense>
    </ErrorBoundary>
  )
}
