import { ReactElement, ReactNode } from 'react'
import { createCache, StyleProvider } from '@ant-design/cssinjs'
import { render, RenderOptions } from '@testing-library/react'
import { ConfigProvider } from 'antd'
import { MemoryRouter } from 'react-router-dom'
import { I18nextProvider, initReactI18next } from 'react-i18next'
import i18n from 'i18next'

i18n.use(initReactI18next).init({
  lng: 'zh-CN',
  fallbackLng: 'zh-CN',
  interpolation: { escapeValue: false },
  resources: {
    'zh-CN': { common: {} },
  },
})

// AntD injects about 2000 CSS rules, and jsdom matches every one of them again on
// the first getComputedStyle() after each DOM change. getByRole() and user-event
// call it constantly, so a form test spent most of its time there and hit the 30s
// limit on CI. Server mode keeps the rules in this cache, out of the document.
const styleCache = createCache()

interface Providers {
  route?: string
}

function AllProviders({
  children,
  route = '/',
}: Providers & { children: ReactNode }) {
  return (
    <MemoryRouter initialEntries={[route]}>
      <I18nextProvider i18n={i18n}>
        <StyleProvider cache={styleCache} mock="server">
          <ConfigProvider>{children}</ConfigProvider>
        </StyleProvider>
      </I18nextProvider>
    </MemoryRouter>
  )
}

export function renderWithProviders(
  ui: ReactElement,
  {
    route,
    ...renderOptions
  }: Providers & Omit<RenderOptions, 'wrapper'> = {},
) {
  return render(ui, {
    wrapper: ({ children }) => (
      <AllProviders route={route}>{children}</AllProviders>
    ),
    ...renderOptions,
  })
}

export * from '@testing-library/react'
