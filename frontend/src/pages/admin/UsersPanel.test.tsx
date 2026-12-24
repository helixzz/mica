import { expect, it, vi } from 'vitest'
import { fireEvent, renderWithProviders, screen, waitFor, within } from '@/test/utils'
import { api } from '@/api'
import { startImpersonation } from '@/auth/impersonation'
import { UsersPanel } from './UsersPanel'

vi.mock('@/auth/useAuth', () => ({ useAuth: () => ({ user: { id: 'self', role: 'admin' } }) }))
vi.mock('@/auth/impersonation', () => ({ isImpersonating: () => false, startImpersonation: vi.fn() }))
vi.mock('@/api', () => ({
  api: {
    companies: async () => [],
    departments: async () => [],
    listCostCenters: async () => [],
    adminListUsers: async () => [
      { id: 'self', role: 'admin', is_active: true },
      { id: 'other', role: 'admin', is_active: true },
      { id: 'inactive', role: 'requester', is_active: false },
      { id: 'eligible', username: 'alice', display_name: 'Alice', role: 'requester', is_active: true },
    ],
    impersonate: vi.fn().mockResolvedValue({ access_token: 'target' }),
  },
}))

it('only offers active non-admin users and waits for explicit confirmation', async () => {
  renderWithProviders(<UsersPanel />)
  const action = await screen.findByText('impersonation.start')
  expect(action.closest('tr')).toHaveTextContent('alice')
  fireEvent.click(action)
  const dialog = await screen.findByRole('dialog')
  expect(dialog).toHaveTextContent('impersonation.warning')
  expect(api.impersonate).not.toHaveBeenCalled()
  fireEvent.click(within(dialog).getByText('impersonation.accept'))
  await waitFor(() => expect(startImpersonation).toHaveBeenCalledWith('target'))
  expect(api.impersonate).toHaveBeenCalledWith('eligible')
})
