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
  const [failure, setFailure] = useState<string | null>(null)
  const [dismissed, setDismissed] = useState(() => sessionStorage.getItem('mensageiro:aviso-notificacao') === 'fechado')

  useEffect(() => {
    getPushState().then(setState, () => setState('unsupported'))
  }, [])

  if (!state || state === 'on' || state === 'unsupported' || dismissed) return null
  const hint = HINT[state]

  return (
    <div className={`flex items-center gap-3 border-b border-accent-500/30 bg-accent-500/10 px-4 py-2.5 text-xs text-ink-100 ${className}`}>
      <BellIcon className="size-4 shrink-0 text-accent-500" />
      <span className="min-w-0 flex-1">
        {failure ?? hint ?? 'Ative as notificações para saber quando chegar mensagem, mesmo com o app fechado.'}
      </span>
      {state === 'off' && (
        <button
          type="button"
          disabled={busy}
          onClick={async () => {
            setBusy(true)
            setFailure(null)
            try {
              const next = await enablePush()
              setState(next)
              if (next === 'off') setFailure('A permissão não foi concedida. Toque em Ativar de novo e escolha Permitir.')
            } catch (err) {
              setState('off')
              setFailure(err instanceof Error && err.message ? `Não foi possível ativar: ${err.message}` : 'Não foi possível ativar. Tente de novo.')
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
        } catch (err) {
          window.alert(err instanceof Error && err.message ? `Não foi possível ativar os avisos: ${err.message}` : 'Não foi possível ativar os avisos.')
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
