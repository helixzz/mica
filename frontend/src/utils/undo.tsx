import { notification } from 'antd'

import i18n from '@/i18n'

export function showUndoToast(
  msg: string,
  onUndo: () => void,
  duration = 5
) {
  const key = `undo-${Date.now()}`
  notification.info({
    key,
    message: msg,
    duration,
    btn: (
      <button
        onClick={() => { notification.destroy(key); onUndo() }}
        style={{ cursor: 'pointer', background: 'none', border: 'none', color: 'var(--color-primary-500)', fontWeight: 500, padding: 0 }}
      >
        {i18n.t('undo.button')}
      </button>
    ),
  })
}
