import { IconButton } from '../ui/IconButton.tsx'
import { ArrowLeftIcon, PencilIcon, TrashIcon } from '../ui/icons.tsx'

interface ChatHeaderProps {
  title: string
  /** Linha de baixo (ex.: "como você aparece" para o admin). */
  subtitle: string
  connected: boolean
  /** Quando presente, mostra a seta de voltar (ao painel ou à lista de conversas). */
  onBack?: () => void
  backLabel?: string
  /** Quando presente, mostra o lápis ao lado do subtítulo. */
  onEditSubtitle?: () => void
  /** Quando presente, mostra o botão de apagar a conversa. */
  onDelete?: () => void
}

/** Cabeçalho da conversa no estilo dos apps de mensagem: avatar, nome e estado. */
export function ChatHeader({ title, subtitle, connected, onBack, backLabel = 'Voltar ao painel', onEditSubtitle, onDelete }: ChatHeaderProps) {
  const initial = Array.from(title.trim())[0]?.toUpperCase() ?? '?'
  return (
    <header className="flex shrink-0 items-center gap-2 border-b border-ink-800 bg-ink-900 px-2 py-2 pt-[max(0.5rem,env(safe-area-inset-top))]">
      {onBack ? (
        <IconButton label={backLabel} onClick={onBack}>
          <ArrowLeftIcon />
        </IconButton>
      ) : (
        <span className="w-1" aria-hidden />
      )}
      <span className="relative flex size-10 shrink-0 items-center justify-center rounded-full bg-accent-500/15 text-base font-semibold text-accent-500" aria-hidden>
        {initial}
        <span
          className={`absolute right-0 bottom-0 size-2.5 rounded-full border-2 border-ink-900 ${connected ? 'bg-accent-500' : 'bg-ink-600'}`}
        />
      </span>
      <div className="min-w-0 flex-1 pl-1">
        <p className="truncate text-[15px] font-medium text-ink-50">{title}</p>
        {onEditSubtitle ? (
          <button type="button" onClick={onEditSubtitle} className="flex max-w-full items-center gap-1 text-xs text-ink-400 hover:text-ink-200">
            <span className="truncate">{subtitle}</span>
            <PencilIcon className="size-3 shrink-0" />
          </button>
        ) : (
          <p className="truncate text-xs text-ink-400">{connected ? subtitle : 'Conectando…'}</p>
        )}
      </div>
      {onDelete && (
        <IconButton label="Apagar conversa" tone="danger" onClick={onDelete}>
          <TrashIcon />
        </IconButton>
      )}
    </header>
  )
}
