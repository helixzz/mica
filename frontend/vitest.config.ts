/// <reference types="vitest" />
import { defineConfig } from 'vitest/config'
import react from '@vitejs/plugin-react'
import path from 'node:path'

export default defineConfig({
  plugins: [react()],
  define: {
    __APP_VERSION__: JSON.stringify('0.0.0'),
    __BUILD_DATE__: JSON.stringify('2026-01-01'),
  },
  resolve: {
    alias: {
      '@': path.resolve(__dirname, './src'),
    },
  },
  test: {
    globals: true,
    environment: 'jsdom',
    setupFiles: ['./src/test/setup.ts'],
    include: ['src/**/*.{test,spec}.{ts,tsx}'],
    // A CI runner is several times slower than a laptop, and these are DOM
    // rendering tests: the 5s default made whole files time out on `main` while
    // passing locally (Contracts.test.tsx, since 2026-10-10).
    testTimeout: 30000,
    hookTimeout: 30000,
    coverage: {
      provider: 'v8',
      reporter: ['text', 'html', 'lcov'],
      thresholds: {
        statements: 60,
        branches: 50,
        functions: 50,
        lines: 60,
      },
      exclude: [
        '**/*.d.ts',
        '**/node_modules/**',
        '**/dist/**',
        'src/main.tsx',
        'src/test/**',
        'src/i18n/**',
        'src/assets/**',
        'src/pages/**',
        'src/api/**',
        'src/auth/**',
        'src/routes/**',
        'src/components/Layout/**',
        'src/components/GlobalSearch/**',
        'src/components/NotificationBell/**',
        'src/components/PR/**',
        'src/components/PO/**',
        'src/components/DeliveryAddress/**',
        'src/components/Export/**',
        'src/components/Contract/**',
        'src/components/FeishuPayment/**',
        'src/components/ResourcePreview/**',
        'src/components/ActivityTimeline.tsx',
        'src/components/ContractFormModal.tsx',
        'src/components/ItemPickerWithCreate.tsx',
        'src/components/AIStreamButton.tsx',
        'src/components/PrintButton.tsx',
        'src/components/PaymentExecuteModal.tsx',
        'src/components/PaymentScheduleTab.tsx',
        'src/components/DocumentPreview.tsx',
        'src/components/LanguageSwitcher.tsx',
      ],
    },
  },
})
