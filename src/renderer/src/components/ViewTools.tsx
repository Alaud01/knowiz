import { createContext, useContext, useId, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { SlidersHorizontal, type LucideIcon } from 'lucide-react'

export const ToolsContext = createContext<HTMLDivElement | null>(null)

export function ViewTools({
  label,
  children,
  onClick,
  icon: Icon = SlidersHorizontal,
  fullscreen,
}: {
  label: string
  children?: ReactNode
  onClick?: () => void
  icon?: LucideIcon
  fullscreen?: boolean
}) {
  const slot = useContext(ToolsContext)
  const id = useId()
  const tools = (
    <>
      <button
        title={label}
        aria-label={label}
        onClick={onClick}
        popoverTarget={children ? id : undefined}
        className={
          !fullscreen
            ? 'no-drag grid size-8 place-items-center rounded-lg text-dim hover:bg-raised'
            : 'flex flex-col items-center gap-1 rounded-lg p-2 text-dim hover:bg-raised'
        }
      >
        <Icon size={15} />
      </button>
      {children && (
        <div
          id={id}
          popover="auto"
          style={!fullscreen ? { left: 'auto', right: '1rem' } : undefined}
          className="fixed inset-auto top-12 left-24 m-0 max-h-[calc(100dvh-6rem)] w-72 space-y-4 overflow-y-auto rounded-xl border border-line bg-panel p-4 text-ink shadow-xl shadow-ink/10"
        >
          {children}
        </div>
      )}
    </>
  )
  if (fullscreen) return <div className="absolute top-12 left-4 z-30 rounded-lg bg-panel">{tools}</div>
  return slot && createPortal(tools, slot)
}
