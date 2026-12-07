import { RightOutlined } from '@ant-design/icons'
import { useState, type ReactNode } from 'react'

export interface FormSectionProps {
  /** Optional subtle monospace step index such as "01", "02". */
  index?: string
  title: ReactNode
  description?: ReactNode
  /** Optional action/control rendered on the right of the section header. */
  extra?: ReactNode
  /** Enable progressive disclosure (collapsible section with smooth Grid transition). */
  collapsible?: boolean
  defaultOpen?: boolean
  /** Controlled open state when parent wants to auto-expand (e.g. proxy mode or pre-filled values). */
  open?: boolean
  onOpenChange?: (open: boolean) => void
  /** Compact summary badge displayed on the right when collapsed. */
  summary?: ReactNode
  children: ReactNode
}

export function FormSection({
  index,
  title,
  description,
  extra,
  collapsible = false,
  defaultOpen = true,
  open,
  onOpenChange,
  summary,
  children,
}: FormSectionProps) {
  const [innerOpen, setInnerOpen] = useState(defaultOpen)
  const isOpen = collapsible ? (open ?? innerOpen) : true

  const toggle = () => {
    if (!collapsible) return
    const next = !isOpen
    setInnerOpen(next)
    onOpenChange?.(next)
  }

  return (
    <div className="mica-form-section">
      <div
        className={
          collapsible
            ? 'mica-form-section__header mica-form-section__header--collapsible'
            : 'mica-form-section__header'
        }
        data-open={isOpen ? 'true' : 'false'}
        onClick={collapsible ? toggle : undefined}
        role={collapsible ? 'button' : undefined}
        tabIndex={collapsible ? 0 : undefined}
        aria-expanded={collapsible ? isOpen : undefined}
        onKeyDown={
          collapsible
            ? (e) => {
                if (e.key === 'Enter' || e.key === ' ') {
                  e.preventDefault()
                  toggle()
                }
              }
            : undefined
        }
      >
        <div style={{ minWidth: 0 }}>
          <div className="mica-form-section__title-row">
            {collapsible && (
              <RightOutlined
                className="mica-disclosure__arrow"
                data-open={isOpen ? 'true' : 'false'}
              />
            )}
            {index && <span className="mica-form-section__index">{index}</span>}
            <span className="mica-form-section__title">{title}</span>
          </div>
          {description && <div className="mica-form-section__desc">{description}</div>}
        </div>
        <div
          style={{ flexShrink: 0, display: 'flex', alignItems: 'center', gap: 8 }}
          onClick={(e) => e.stopPropagation()}
        >
          {collapsible && !isOpen && summary}
          {extra}
        </div>
      </div>

      {collapsible ? (
        <div className="mica-disclosure__body" data-open={isOpen ? 'true' : 'false'}>
          <div className="mica-disclosure__inner">{children}</div>
        </div>
      ) : (
        children
      )}
    </div>
  )
}
