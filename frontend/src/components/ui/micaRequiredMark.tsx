import { type ReactNode } from 'react'

/**
 * Right-aligned required asterisk for AntD 5 `<Form requiredMark={micaRequiredMark}>`.
 * Keeps the left vertical edge of required and optional labels strictly aligned.
 */
export function micaRequiredMark(
  label: ReactNode,
  { required }: { required: boolean },
): ReactNode {
  return (
    <span className="mica-form-label">
      {label}
      {required && (
        <span className="mica-form-required" aria-hidden="true">
          *
        </span>
      )}
    </span>
  )
}
