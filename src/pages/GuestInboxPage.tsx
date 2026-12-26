import { useCallback, useEffect, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { useSession } from '../app/sessionContext.tsx'
import { NotificationsBanner } from '../components/app/NotificationsToggle.tsx'
import { ConfirmDialog } from '../components/ui/ConfirmDialog.tsx'
import { IconButton } from '../components/ui/IconButton.tsx'
import { PlusIcon } from '../components/ui/icons.tsx'
import { formatMessageTime } from '../domain/chat.ts'
import { subscribeToMessageNotices } from '../services/activityService.ts'
import { loadGuestAccesses } from '../services/deviceAccess.ts'
import { forgetRoom } from '../services/guestService.ts'
import { loadInbox, type InboxItem } from '../services/guestInbox.ts'

const REFRESH_MS = 15_000
const dayFormat = new Intl.DateTimeFormat('pt-BR', { day: '2-digit', month: '2-digit' })

function whenLabel(date: Date): string {
  const today = new Date()
  if (date.toDateString() === today.toDateString()) return formatMessageTime(date)
  const yesterday = new Date(today)
  yesterday.setDate(today.getDate() - 1)
  return date.toDateString() === yesterday.toDateString() ? 'Ontem' : dayFormat.format(date)
}

/** Lista de conversas do convidado, como a tela inicial do WhatsApp. */
export function GuestInboxPage() {
  const navigate = useNavigate()
  const { setRoom, setAdmin } = useSession()
  const [items, setItems] = useState<InboxItem[] | null>(null)
  const [error, setError] = useState(false)
  const [removing, setRemoving] = useState<InboxItem | null>(null)

  const refresh = useCallback(async () => {
    const accesses = await loadGuestAccesses()
    if (!accesses.length) {
      navigate('/', { replace: true })
      return
    }
    try {
      setItems(await loadInbox(accesses))
      setError(false)
    } catch {
      setError(true)
    }
  }, [navigate])

  // Atualiza ao abrir, a cada 15 s, ao voltar para o app e quando chega mensagem.
  useEffect(() => {
    void refresh()
    const timer = setInterval(() => void refresh(), REFRESH_MS)
    const onVisible = () => {
      if (document.visibilityState === 'visible') void refresh()
    }
    document.addEventListener('visibilitychange', onVisible)
    window.addEventListener('online', onVisible)
    const unsubscribe = subscribeToMessageNotices(() => void refresh())
    return () => {
      clearInterval(timer)
      document.removeEventListener('visibilitychange', onVisible)
      window.removeEventListener('online', onVisible)
      unsubscribe()
    }
  }, [refresh])

  function open(item: InboxItem) {
    if (item.ended) {
      setRemoving(item)
      return
    }
    setAdmin(null)
    setRoom({ roomId: item.roomId, roomKey: item.roomKey, role: 'guest' })
    navigate('/conversa')
  }

  return (
    <div className="flex min-h-full flex-col bg-ink-950">
      <header className="flex shrink-0 items-center gap-2 border-b border-ink-800 bg-ink-900 px-4 py-2 pt-[max(0.5rem,env(safe-area-inset-top))]">
        <h1 className="flex-1 py-1.5 text-lg font-semibold text-ink-50">Conversas</h1>
        <IconButton label="Entrar com outro código" className="-mr-2" onClick={() => navigate('/?novo=1')}>
          <PlusIcon />
        </IconButton>
      </header>
      <NotificationsBanner />

      {items === null ? (
        error ? (
          <p className="px-4 pt-10 text-center text-sm text-danger-500">Sem conexão. Tentando de novo…</p>
        ) : (
          <div className="flex justify-center pt-12">
            <span className="size-5 animate-spin rounded-full border-2 border-ink-600 border-t-accent-500" aria-label="Carregando" />
          </div>
        )
      ) : (
        <ul className="flex flex-col">
          {items.map((item) => (
            <li key={item.roomId}>
              <button
                type="button"
                onClick={() => open(item)}
                className="flex w-full items-center gap-3 px-4 py-3 text-left transition-colors hover:bg-ink-900 active:bg-ink-850"
              >
                <span
                  className={`flex size-12 shrink-0 items-center justify-center rounded-full text-lg font-semibold ${
                    item.ended ? 'bg-ink-800 text-ink-600' : 'bg-accent-500/15 text-accent-500'
                  }`}
                  aria-hidden
                >
                  {Array.from(item.name.trim())[0]?.toUpperCase() ?? '?'}
                </span>
                <span className="flex min-w-0 flex-1 flex-col gap-0.5 border-b border-ink-800/70 pb-3">
                  <span className="flex items-baseline gap-2">
                    <span className={`min-w-0 flex-1 truncate text-[15px] font-medium ${item.ended ? 'text-ink-400' : 'text-ink-50'}`}>
                      {item.name}
                    </span>
                    {item.lastAt && (
                      <span className={`shrink-0 text-xs ${item.unread ? 'font-medium text-accent-500' : 'text-ink-400'}`}>
                        {whenLabel(item.lastAt)}
                      </span>
                    )}
                  </span>
                  <span className="flex items-center gap-2">
                    <span className={`min-w-0 flex-1 truncate text-sm ${item.unread ? 'text-ink-50' : 'text-ink-400'}`}>
                      {item.ended
                        ? 'Conversa encerrada · toque para remover'
                        : item.preview
                          ? `${item.lastIsMine ? 'Você: ' : ''}${item.preview}`
                          : 'Nenhuma mensagem nas últimas 24 h'}
                    </span>
                    {item.unread > 0 && (
                      <span className="flex h-5 min-w-5 shrink-0 items-center justify-center rounded-full bg-accent-500 px-1.5 text-[11px] font-semibold text-ink-950">
                        {item.unread > 99 ? '99+' : item.unread}
                      </span>
                    )}
                  </span>
                </span>
              </button>
            </li>
          ))}
        </ul>
      )}

      <p className="mt-auto px-6 pt-8 pb-[max(1.5rem,env(safe-area-inset-bottom))] text-center text-xs text-ink-600">
        🔒 Conversas protegidas com criptografia. As mensagens somem 24 h após o envio.
      </p>

      {removing && (
        <ConfirmDialog
          title="Remover conversa?"
          confirmLabel="Remover"
          busy={false}
          error={null}
          onConfirm={async () => {
            await forgetRoom(removing.roomId)
            setRemoving(null)
            void refresh()
          }}
          onCancel={() => setRemoving(null)}
        >
          Esta conversa foi encerrada e não recebe mais mensagens. Ela sai da lista deste aparelho; para voltar a conversar, peça um novo código.
        </ConfirmDialog>
      )}
    </div>
  )
}
