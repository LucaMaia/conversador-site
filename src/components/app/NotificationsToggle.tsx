import { useEffect, useState } from 'react'
import { disablePush, enablePush, getPushState, type PushState } from '../../services/pushService.ts'
import { BellIcon } from '../ui/icons.tsx'

const HINT: Partial<Record<PushState, string>> = {
  install: 'Para receber avisos no iPhone, instale o app na Tela de Início.',
  denied: 'Notificações bloqueadas. Libere nos ajustes do aparelho.',
}

/** Faixa discreta para ativar os avisos de mensagem nova neste aparelho. */
export function NotificationsBanner({ className = '' }: { className?: string }) {
  const [state, setState] = useState<PushState | null>(null)
  const [busy, setBusy] = useState(false)
  const [dismissed, setDismissed] = useState(() => sessionStorage.getItem('mensageiro:aviso-notificacao') === 'fechado')

  useEffect(() => {
    getPushState().then(setState, () => setState('unsupported'))
  }, [])

  if (!state || state === 'on' || state === 'unsupported' || dismissed) return null
  const hint = HINT[state]

  return (
    <div className={`flex items-center gap-3 border-b border-ink-800 bg-ink-900/80 px-4 py-2 text-xs text-ink-200 ${className}`}>
      <BellIcon className="size-4 shrink-0 text-accent-500" />
      <span className="min-w-0 flex-1">{hint ?? 'Receba um aviso quando chegar mensagem.'}</span>
      {state === 'off' && (
        <button
          type="button"
          disabled={busy}
          onClick={async () => {
            setBusy(true)
            try {
              setState(await enablePush())
            } catch {
              setState('off')
            } finally {
              setBusy(false)
            }
          }}
          className="h-7 shrink-0 rounded-md bg-accent-500 px-2.5 font-medium text-ink-950 disabled:opacity-60"
        >
          {busy ? 'Ativando…' : 'Ativar'}
        </button>
      )}
      <button
        type="button"
        aria-label="Fechar aviso"
        onClick={() => {
          sessionStorage.setItem('mensageiro:aviso-notificacao', 'fechado')
          setDismissed(true)
        }}
        className="shrink-0 px-1 text-ink-400 hover:text-ink-200"
      >
        ✕
      </button>
    </div>
  )
}

/** Botão do painel do administrador: liga e desliga os avisos neste aparelho. */
export function NotificationsSwitch() {
  const [state, setState] = useState<PushState | null>(null)
  const [busy, setBusy] = useState(false)
  useEffect(() => {
    getPushState().then(setState, () => setState('unsupported'))
  }, [])
  if (!state || state === 'unsupported') return null
  const on = state === 'on'
  return (
    <button
      type="button"
      disabled={busy || state === 'denied' || state === 'install'}
      title={HINT[state] ?? (on ? 'Avisos de mensagem nova ativos neste aparelho' : 'Receber aviso de mensagem nova neste aparelho')}
      onClick={async () => {
        setBusy(true)
        try {
          if (on) {
            await disablePush()
            setState('off')
          } else setState(await enablePush())
        } catch {
          // mantém o estado anterior
        } finally {
          setBusy(false)
        }
      }}
      className={`inline-flex h-9 items-center gap-1.5 rounded-lg px-2.5 text-sm transition-colors disabled:opacity-50 ${on ? 'text-accent-500 hover:bg-ink-800' : 'text-ink-400 hover:bg-ink-800 hover:text-ink-50'}`}
    >
      <BellIcon className="size-4" />
      {state === 'install' ? 'Instale para avisos' : state === 'denied' ? 'Avisos bloqueados' : on ? 'Avisos ativos' : 'Ativar avisos'}
    </button>
  )
}
