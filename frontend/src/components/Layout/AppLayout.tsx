import React, { useEffect, useState } from 'react';
import {
  ApartmentOutlined,
  AuditOutlined,
  BarChartOutlined,
  CarOutlined,
  CreditCardOutlined,
  DashboardOutlined,
  DatabaseOutlined,
  DesktopOutlined,
  DollarOutlined,
  FileTextOutlined,
  KeyOutlined,
  LineChartOutlined,
  LogoutOutlined,
  MoonOutlined,
  ScheduleOutlined,
  SettingOutlined,
  ShopOutlined,
  SolutionOutlined,
  SunOutlined,
  TagOutlined,
  MenuOutlined,
  MenuFoldOutlined,
  MenuUnfoldOutlined,
} from '@ant-design/icons';
import { Avatar, Dropdown, Layout, Menu, Space, Typography, theme, Button, Drawer } from 'antd';
import { useTranslation } from 'react-i18next';
import { Link, Outlet, useLocation } from 'react-router-dom';

import { LanguageSwitcher } from '../LanguageSwitcher';
import { StatusTag } from '@/components/ui/StatusTag';
import { useAuth } from '@/auth/useAuth';
import { getToken } from '@/api/client';
import { isImpersonating } from '@/auth/impersonation';
import { ImpersonationBanner } from './ImpersonationBanner';
import logoOtter from '@/assets/logo-otter.png';
import logoOtter2x from '@/assets/logo-otter@2x.png';
import { useTheme } from '@/theme/ThemeProvider';

const { Header, Sider, Content, Footer } = Layout;
const { Text } = Typography;

// Slot components for downstream agents to fill
import { GlobalSearch } from '@/components/GlobalSearch';

import { NotificationBell } from '@/components/NotificationBell';
import { WhatsNewButton } from '@/components/WhatsNew/WhatsNewButton';

export const SearchSlot: React.FC = () => <GlobalSearch />;
export const NotificationSlot: React.FC = () => <NotificationBell />;
export const WhatsNewSlot: React.FC = () => <WhatsNewButton />;

/**
 * Pages that are a *form*: a single narrow column of fields.
 *
 * Everything else is a list or a detail view, whose tables get wider — and stop
 * wrapping their cells — when given more room, so those take all the width
 * available. Letting a form run the full width of a 2.8K display instead
 * stretches one input across ~2600px and makes it harder to fill in, so forms
 * keep a bounded reading width.
 */
const FORM_PAGE_PATTERNS = [
  /^\/purchase-requisitions\/new(\/|$)/,
  /^\/purchase-requisitions\/[^/]+\/edit$/,
  /^\/rfqs\/new(\/|$)/,
  /^\/rfqs\/[^/]+\/edit$/,
];
const FORM_PAGE_MAX_WIDTH = 1040;

export function AppLayout() {
  const { t } = useTranslation();
  const { user, logout } = useAuth();
  const location = useLocation();
  const { token } = theme.useToken();
  const { mode, setMode } = useTheme();
  const [collapsed, setCollapsed] = useState(() => {
    try {
      return localStorage.getItem('mica.sider_collapsed') === '1'
    } catch {
      return false
    }
  })
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false)
  const [isMobile, setIsMobile] = useState(window.innerWidth <= 992)

  const toggleCollapsed = () => {
    setCollapsed((prev) => {
      const next = !prev
      try {
        localStorage.setItem('mica.sider_collapsed', next ? '1' : '0')
      } catch (_e) {
        void _e
      }
      return next
    })
  }

  useEffect(() => {
    const handleResize = () => setIsMobile(window.innerWidth <= 992)
    window.addEventListener('resize', handleResize)
    return () => window.removeEventListener('resize', handleResize)
  }, [])

  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'k' && (e.ctrlKey || e.metaKey)) {
        e.preventDefault()
        const searchInput = document.querySelector<HTMLInputElement>('.header-search input')
        searchInput?.focus()
      }
    }
    window.addEventListener('keydown', handleKeyDown)
    return () => window.removeEventListener('keydown', handleKeyDown)
  }, [])
  const isRequester = user?.role === 'requester'
  const isItSpecialist = user?.role === 'it_specialist'
  const [requesterRecurringAccess, setRequesterRecurringAccess] = useState(false)
  const [itTriagePendingCount, setItTriagePendingCount] = useState(0)
  const [canItTriage, setCanItTriage] = useState(false)
  const hideSider = isRequester
  const homePath = isRequester || isItSpecialist ? '/purchase-requisitions' : '/dashboard'

  useEffect(() => {
    if (!user) {
      setRequesterRecurringAccess(false)
      setCanItTriage(false)
      setItTriagePendingCount(0)
      return
    }
    let alive = true
    void import('@/api')
      .then(({ api }) => {
        if (isRequester) {
          void api
            .getMyRecurringAccess()
            .then((res) => {
              if (alive) setRequesterRecurringAccess(Boolean(res.has_recurring_access))
            })
            .catch(() => {
              if (alive) setRequesterRecurringAccess(false)
            })
        } else {
          setRequesterRecurringAccess(false)
        }
        return api.getMyITTriageAccess()
      })
      .then((res) => {
        if (alive) {
          setCanItTriage(Boolean(res.can_it_triage))
          setItTriagePendingCount(res.pending_count || 0)
        }
      })
      .catch(() => {
        if (alive) {
          setCanItTriage(false)
          setItTriagePendingCount(0)
        }
      })
    return () => {
      alive = false
    }
  }, [isRequester, user])

  const onLogout = () => {
    const actingToken = isImpersonating() && getToken()
    if (actingToken) {
      // Revoke even during navigation, without delaying local sign-out on network failure.
      void fetch('/api/v1/auth/impersonate/stop', {
        method: 'POST', keepalive: true, headers: { Authorization: `Bearer ${actingToken}` },
      }).catch(() => {})
    }
    logout()
    window.location.replace('/login')
  }

  const toggleTheme = () => {
    if (mode === 'light') setMode('dark')
    else if (mode === 'dark') setMode('system')
    else setMode('light')
  }

  const getThemeIcon = () => {
    if (mode === 'light') return <SunOutlined />
    if (mode === 'dark') return <MoonOutlined />
    return <DesktopOutlined />
  }

  const menuItems = isItSpecialist
    ? [
        { key: '/purchase-requisitions', icon: <SolutionOutlined />, label: <Link to="/purchase-requisitions" onClick={() => setMobileMenuOpen(false)}>{t('nav.purchase_requisitions')}</Link> },
        { key: '/contracts', icon: <ScheduleOutlined />, label: <Link to="/contracts?tab=bills" onClick={() => setMobileMenuOpen(false)}>{t('recurring.nav_bills')}</Link> },
        { key: '/purchase-orders', icon: <FileTextOutlined />, label: <Link to="/purchase-orders" onClick={() => setMobileMenuOpen(false)}>{t('nav.purchase_orders')}</Link> },
        { key: '/shipments', icon: <CarOutlined />, label: <Link to="/shipments" onClick={() => setMobileMenuOpen(false)}>{t('nav.shipments')}</Link> },
        { key: '/settings', icon: <KeyOutlined />, label: <Link to="/settings/api-tokens" onClick={() => setMobileMenuOpen(false)}>{t('nav.api_tokens')}</Link> },
      ]
    : [
        { key: '/dashboard', icon: <DashboardOutlined />, label: <Link to="/dashboard" onClick={() => setMobileMenuOpen(false)}>{t('nav.dashboard')}</Link> },
        { key: '/insights', icon: <BarChartOutlined />, label: <Link to="/insights" onClick={() => setMobileMenuOpen(false)}>{t('insights.title')}</Link> },
        { key: '/approvals', icon: <AuditOutlined />, label: <Link to="/approvals" onClick={() => setMobileMenuOpen(false)}>{t('nav.approvals')}</Link> },
        { key: '/purchase-requisitions', icon: <SolutionOutlined />, label: <Link to="/purchase-requisitions" onClick={() => setMobileMenuOpen(false)}>{t('nav.purchase_requisitions')}</Link> },
        { key: '/purchase-orders', icon: <FileTextOutlined />, label: <Link to="/purchase-orders" onClick={() => setMobileMenuOpen(false)}>{t('nav.purchase_orders')}</Link> },
        { key: '/delivery-plans', icon: <ScheduleOutlined />, label: <Link to="/delivery-plans" onClick={() => setMobileMenuOpen(false)}>{t('nav.delivery_plans')}</Link> },
        { key: '/shipments', icon: <CarOutlined />, label: <Link to="/shipments" onClick={() => setMobileMenuOpen(false)}>{t('nav.shipments')}</Link> },
        ...(isRequester ? [] : [
          { key: '/contracts', icon: <ApartmentOutlined />, label: <Link to="/contracts" onClick={() => setMobileMenuOpen(false)}>{t('nav.contracts')}</Link> },
          { key: '/payments', icon: <CreditCardOutlined />, label: <Link to="/payments" onClick={() => setMobileMenuOpen(false)}>{t('nav.payments')}</Link> },
          { key: '/invoices', icon: <DollarOutlined />, label: <Link to="/invoices" onClick={() => setMobileMenuOpen(false)}>{t('nav.invoices')}</Link> },
          { key: '/sku', icon: <LineChartOutlined />, label: <Link to="/sku" onClick={() => setMobileMenuOpen(false)}>{t('nav.sku')}</Link> },
          { key: '/items', icon: <DatabaseOutlined />, label: <Link to="/items" onClick={() => setMobileMenuOpen(false)}>{t('nav.items')}</Link> },
          { key: '/rfqs', icon: <TagOutlined />, label: <Link to="/rfqs" onClick={() => setMobileMenuOpen(false)}>{t('nav.rfqs')}</Link> },
          { key: '/suppliers', icon: <ShopOutlined />, label: <Link to="/suppliers" onClick={() => setMobileMenuOpen(false)}>{t('nav.suppliers')}</Link> },
        ]),
        { key: '/settings', icon: <KeyOutlined />, label: <Link to="/settings/api-tokens" onClick={() => setMobileMenuOpen(false)}>{t('nav.api_tokens')}</Link> },
        ...(user?.role === 'admin'
          ? [{ key: '/admin', icon: <SettingOutlined />, label: <Link to="/admin" onClick={() => setMobileMenuOpen(false)}>{t('admin.admin_console')}</Link> }]
          : []),
      ]

  const roleTag = user ? t(`role.${user.role}` as 'role.admin') : ''
  const currentKey = '/' + (location.pathname.split('/')[1] || 'dashboard')
  const isFormPage = FORM_PAGE_PATTERNS.some((pattern) => pattern.test(location.pathname))

  const Logo = ({ collapsed: hideText = false }: { collapsed?: boolean } = {}) => (
    <Link to={homePath} style={{ textDecoration: 'none', display: 'flex', alignItems: 'center' }}>
      <Space size="small" style={{ display: 'flex', alignItems: 'center', cursor: 'pointer' }}>
        <img
          src={logoOtter}
          srcSet={`${logoOtter2x} 2x`}
          width={32}
          height={32}
          alt="Mica"
          loading="lazy"
          style={{ display: 'block', borderRadius: '50%' }}
        />
        {!hideText && (
          <Text
            className="logo-text"
            style={{
              fontSize: 18,
              fontWeight: 600,
              color: token.colorText,
              letterSpacing: '-0.015em',
            }}
          >
            Mica
          </Text>
        )}
      </Space>
    </Link>
  );

  return (
    <Layout style={{ minHeight: '100vh', background: token.colorBgLayout }}>
      <Header
        style={{
          display: 'flex',
          alignItems: 'center',
          background: token.colorBgContainer,
          padding: `0 ${token.paddingLG}px`,
          height: 56,
          borderBottom: `1px solid ${token.colorBorderSecondary}`,
          position: 'sticky',
          top: 0,
          zIndex: token.zIndexPopupBase,
        }}
      >
        <div className="header-logo" style={{ display: 'flex', alignItems: 'center', width: hideSider || isMobile ? 'auto' : (collapsed ? 80 : 220), flexShrink: 0, transition: 'width 0.2s' }}>
          {!hideSider && (
            isMobile ? (
              <Button
                type="text"
                icon={<MenuOutlined />}
                onClick={() => setMobileMenuOpen(true)}
                style={{ marginRight: 8 }}
                title={t('layout.menu_toggle')}
              />
            ) : (
              <Button
                type="text"
                icon={collapsed ? <MenuUnfoldOutlined /> : <MenuFoldOutlined />}
                onClick={toggleCollapsed}
                style={{ marginRight: 8 }}
                title={t(collapsed ? 'layout.sider_expand' : 'layout.sider_collapse')}
              />
            )
          )}
          <Logo collapsed={!hideSider && !isMobile && collapsed} />
          {isRequester && (requesterRecurringAccess || canItTriage) && (
            <Space size={4} style={{ marginInlineStart: 16 }}>
              <Link to="/purchase-requisitions">
                <Button
                  type={currentKey === '/purchase-requisitions' ? 'link' : 'text'}
                  size="small"
                >
                  {t('nav.purchase_requisitions')}
                </Button>
              </Link>
              {canItTriage && (
                <Link to="/purchase-requisitions?quick=pending_it">
                  <Button type="text" size="small">
                    {t('journey.it_review')}
                    {itTriagePendingCount > 0 ? ` (${itTriagePendingCount})` : ''}
                  </Button>
                </Link>
              )}
              {requesterRecurringAccess && (
                <Link to="/contracts?tab=bills">
                  <Button type={currentKey === '/contracts' ? 'link' : 'text'} size="small">
                    {t('recurring.nav_bills')}
                  </Button>
                </Link>
              )}
            </Space>
          )}
        </div>

        {!isMobile && !isRequester && (
          <div style={{ flex: 1, display: 'flex', justifyContent: 'center', maxWidth: 480, margin: '0 12px', minWidth: 0 }} className="header-search">
            <SearchSlot />
          </div>
        )}

        <Space size="middle" style={{ marginLeft: 'auto' }}>
          <WhatsNewSlot />
          <NotificationSlot />
          <LanguageSwitcher />
          <Button
            type="text"
            onClick={toggleTheme}
            title={t('theme.toggle')}
            icon={getThemeIcon()}
          />
          {user && (
            <Dropdown
              menu={{
                items: [
                  {
                    key: 'logout',
                    icon: <LogoutOutlined />,
                    label: t('nav.logout'),
                    onClick: onLogout,
                  },
                ],
              }}
              placement="bottomRight"
            >
              <Space size="small" style={{ cursor: 'pointer', padding: '4px 8px', borderRadius: token.borderRadiusSM, transition: 'background 0.2s' }} className="user-dropdown">
                <Avatar size="small" style={{ backgroundColor: isRequester ? token.colorFillSecondary : token.colorPrimary, color: isRequester ? token.colorText : '#fff' }}>
                  {user.display_name.slice(0, 1).toUpperCase()}
                </Avatar>
                <span className="user-name" style={{ color: token.colorText, fontWeight: 500, marginInlineEnd: token.marginXXS }}>{user.display_name}</span>
                {!isRequester && <StatusTag state="info">{roleTag}</StatusTag>}
              </Space>
            </Dropdown>
          )}
        </Space>
      </Header>
      {user && <ImpersonationBanner user={user} />}

      <Layout>
        {/* Desktop Sider — hidden for requester employee portal */}
        {!hideSider && !isMobile && (
        <Sider
          width={220}
          collapsible
          collapsed={collapsed}
          onCollapse={(value) => {
            setCollapsed(value)
            try {
              localStorage.setItem('mica.sider_collapsed', value ? '1' : '0')
            } catch (_e) {
              void _e
            }
          }}
          collapsedWidth={80}
          style={{
            background: token.colorBgContainer,
            borderRight: `1px solid ${token.colorBorderSecondary}`,
          }}
          className="desktop-sider"
          trigger={null}
        >
          <Menu
            mode="inline"
            selectedKeys={[currentKey]}
            style={{ height: '100%', borderRight: 0, padding: `${token.paddingSM}px 0` }}
            items={menuItems}
          />
        </Sider>
        )}

        {/* Mobile Drawer */}
        <Drawer
          title={<Logo />}
          placement="left"
          onClose={() => setMobileMenuOpen(false)}
          open={mobileMenuOpen}
          styles={{ body: { padding: 0 } }}
          width={240}
        >
          <Menu
            mode="inline"
            selectedKeys={[currentKey]}
            style={{ borderRight: 0, padding: `${token.paddingSM}px 0` }}
            items={menuItems}
          />
        </Drawer>

        <Content
          style={{
            // space-4, per the "list card" density rule; employee portal uses comfortable 960px width.
            padding: `${token.padding}px`,
            maxWidth: isRequester ? 960 : isFormPage ? FORM_PAGE_MAX_WIDTH : undefined,
            margin: '0 auto',
            width: '100%',
            overflow: 'hidden',
          }}
        >
          <Outlet />
        </Content>
      </Layout>

      <Footer
        style={{
          textAlign: 'center',
          padding: '12px 24px',
          fontSize: 12,
          color: token.colorTextTertiary,
          background: token.colorBgLayout,
          borderTop: `1px solid ${token.colorBorderSecondary}`,
        }}
      >
        Mica v{__APP_VERSION__} · Built {__BUILD_DATE__}
      </Footer>

      <style>{`
        @media (max-width: 992px) {
          .logo-text { display: none; }
          .user-name { display: none; }
          .header-search { max-width: 200px !important; margin: 0 8px !important; }
        }
        @media (max-width: 768px) {
          .header-search { display: none !important; }
        }
        .user-dropdown:hover {
          background-color: ${token.colorFillAlter};
        }
        .ant-menu-item-selected {
          border-left: 3px solid ${token.colorPrimary};
        }
      `}</style>
    </Layout>
  );
}
