import type { ReactNode } from 'react'
import { LAYOUT_CLASSES } from 'mrcap-ui'

/**
 * 设置页结构控件（移植自 ../my-agent/src/components/settings/SettingsFields.tsx）
 * 统一设置卡片、分组标题与左右对齐配置行的几何与语义色。
 */

export function SettingCard({
  children,
  noPadding = false,
}: {
  children: ReactNode
  noPadding?: boolean
}) {
  return (
    <section
      className={`rounded-[var(--radius-lg)] border ${noPadding ? '' : LAYOUT_CLASSES.card}`}
      style={{ borderColor: 'var(--border-subtle)', background: 'var(--bg-primary)' }}
    >
      {children}
    </section>
  )
}

export function SettingGroup({
  title,
  action,
  children,
}: {
  title: string
  action?: ReactNode
  children: ReactNode
}) {
  return (
    <div className="space-y-2">
      <div className="flex items-center justify-between gap-3 px-0.5">
        <h3 className="text-[length:var(--type-caption)] font-medium" style={{ color: 'var(--text-muted)' }}>
          {title}
        </h3>
        {action && <div className="shrink-0">{action}</div>}
      </div>
      {children}
    </div>
  )
}

export function SettingRow({
  label,
  description,
  children,
}: {
  label: string
  description?: string
  children: ReactNode
}) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-3">
      <div className="min-w-0">
        <div className="text-[length:var(--type-control)] font-medium" style={{ color: 'var(--text-primary)' }}>
          {label}
        </div>
        {description && (
          <p className="mt-0.5 text-[length:var(--type-caption)]" style={{ color: 'var(--text-muted)' }}>
            {description}
          </p>
        )}
      </div>
      <div className="min-w-0 max-w-full">{children}</div>
    </div>
  )
}
