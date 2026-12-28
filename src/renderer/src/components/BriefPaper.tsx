import { X } from 'lucide-react'
import type { Paper, PaperInsight } from '@shared/types'
import { PaperDetail } from './PaperDetail'
import { ResizablePanel } from './ResizablePanel'

export function BriefPaper({ paper, insight, sourceLabel, onClose }: { paper: Paper; insight?: PaperInsight; sourceLabel?: string; onClose: () => void }) {
  return (
    <ResizablePanel
      as="div"
      id="brief-paper"
      edge="left"
      maxViewport={0.6}
      defaultWidth={400}
      min={320}
      max={680}
      placement="drawer"
      className="bg-sidebar shadow-xl shadow-ink/10"
      scrollClassName="p-6"
    >
      <button aria-label="Close paper" onClick={onClose} className="absolute top-3 right-4 rounded-md bg-sidebar p-1 text-faint hover:text-ink">
        <X size={16} />
      </button>
      <div className="mt-6">
        <PaperDetail paper={paper} sourceLabel={sourceLabel} insight={insight} />
      </div>
    </ResizablePanel>
  )
}
