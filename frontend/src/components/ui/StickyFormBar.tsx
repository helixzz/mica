import { type ReactNode } from 'react'

export interface StickyFormBarProps {
  /** Left side: subtle autosave status & live total readout. */
  left?: ReactNode
  /** Right side: action buttons ordered weak -> medium -> primary. */
  children: ReactNode
}

export function StickyFormBar({ left, children }: StickyFormBarProps) {
  return (
    <div className="mica-sticky-bar">
      <div style={{ display: 'flex', alignItems: 'center', gap: 16, flexWrap: 'wrap', minWidth: 0 }}>
        {left}
      </div>
      <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap', marginLeft: 'auto' }}>
        {children}
      </div>
    </div>
  )
}
