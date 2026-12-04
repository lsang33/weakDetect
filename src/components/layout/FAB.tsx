import { Plus } from 'lucide-react'
import { useNavigate } from 'react-router-dom'
import { cn } from '../../lib/cn'

interface FABProps {
  className?: string
}

export function FAB({ className }: FABProps) {
  const navigate = useNavigate()

  return (
    <button
      onClick={() => navigate('/log')}
      className={cn(
        'fixed right-5 bottom-20 z-40 w-12 h-12 rounded-xl',
        'bg-ink hover:bg-ink/90 active:scale-95',
        'text-paper shadow-lg shadow-ink/20 border border-ink',
        'flex items-center justify-center',
        'transition-all duration-150',
        className
      )}
      aria-label="记录错题"
    >
      <Plus size={22} strokeWidth={2.2} />
    </button>
  )
}
