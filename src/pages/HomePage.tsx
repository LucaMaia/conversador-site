import { useEffect, useState, type FormEvent } from 'react'
import { Link, useNavigate, useSearchParams } from 'react-router-dom'
import { useSession } from '../app/sessionContext.tsx'
import { InstallApp } from '../components/app/InstallApp.tsx'
import { Button } from '../components/ui/Button.tsx'
import { IconButton } from '../components/ui/IconButton.tsx'
import { ArrowLeftIcon } from '../components/ui/icons.tsx'
import { ErrorText } from '../components/ui/ErrorText.tsx'
import { ServiceError } from '../services/errors.ts'
import { joinWithCode, resumeGuest } from '../services/guestService.ts'

export function HomePage() {
  const navigate = useNavigate()
  // ?novo=1: veio da lista para entrar com mais um código.
  const [params] = useSearchParams()
  const addingAnother = params.get('novo') === '1'
  const { setRoom, setAdmin } = useSession()
  const [code, setCode] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [checking, setChecking] = useState(!addingAnother)
  const [ended, setEnded] = useState(false)

  // Já entrou com um código neste aparelho: abre a lista de conversas.
  useEffect(() => {
    if (addingAnother) return
    let cancelled = false
    resumeGuest()
      .then((result) => {
        if (cancelled) return
        if (result.kind === 'ok') {
          navigate('/conversas', { replace: true })
          return
        }
        setEnded(result.kind === 'ended')
        setChecking(false)
      })
      .catch(() => {
        if (!cancelled) setChecking(false)
      })
    return () => {
      cancelled = true
    }
  }, [navigate, addingAnother])

  async function handleSubmit(event: FormEvent) {
    event.preventDefault()
    setBusy(true)
    setError(null)
    try {
      const access = await joinWithCode(code)
      setAdmin(null)
      setRoom({ roomId: access.roomId, roomKey: access.roomKey, role: 'guest' })
      setCode('')
      navigate('/conversa', { replace: true })
    } catch (err) {
      setError(err instanceof ServiceError ? err.message : 'Não foi possível entrar.')
    } finally {
      setBusy(false)
    }
  }

  if (checking) {
    return (
      <main className="flex min-h-full flex-col items-center justify-center gap-4 px-4">
        <img src="/icons/icon-192.png" alt="" className="size-16 rounded-2xl animate-[fade-in_200ms_ease-out]" />
        <span className="size-5 animate-spin rounded-full border-2 border-ink-600 border-t-accent-500" aria-label="Abrindo" />
      </main>
    )
  }

  return (
    <main className="flex min-h-full flex-col items-center justify-center px-4 pt-[max(3rem,env(safe-area-inset-top))] pb-12">
      {addingAnother && (
        <IconButton label="Voltar às conversas" className="fixed top-[max(0.5rem,env(safe-area-inset-top))] left-2" onClick={() => navigate('/conversas')}>
          <ArrowLeftIcon />
        </IconButton>
      )}
      <div className="flex w-full max-w-sm flex-col gap-6 animate-[fade-in_200ms_ease-out]">
        <div className="flex flex-col items-center gap-3 text-center">
          <img src="/icons/icon-192.png" alt="" className="size-16 rounded-2xl" />
          <h1 className="text-lg font-semibold text-ink-50">Mensageiro</h1>
          {addingAnother ? (
            <p className="text-sm text-ink-400">Digite o novo código. A conversa entra na sua lista.</p>
          ) : ended ? (
            <p className="text-sm text-ink-400">Esta conversa foi encerrada. Peça um novo código para continuar.</p>
          ) : (
            <p className="text-sm text-ink-400">Digite o código que você recebeu. Depois disso, o app abre direto na conversa.</p>
          )}
        </div>

        {!addingAnother && <InstallApp />}

        <form onSubmit={handleSubmit} className="flex flex-col gap-4">
          <label htmlFor="invite-code" className="sr-only">
            Código de acesso
          </label>
          <input
            id="invite-code"
            value={code}
            onChange={(e) => setCode(e.target.value)}
            placeholder="XXXX-XXXX-XXXX-XXXX-XXXX-XXXX"
            autoComplete="off"
            autoCapitalize="characters"
            autoCorrect="off"
            spellCheck={false}
            required
            className="h-12 rounded-xl border border-ink-700 bg-ink-900 px-4 text-center font-mono text-base tracking-wider text-ink-50 placeholder:text-ink-700 focus:border-ink-400 focus:outline-none"
          />
          <ErrorText message={error} />
          <Button type="submit" busy={busy} className="h-11">
            Entrar
          </Button>
        </form>
      </div>
      {!addingAnother && <Link to="/admin" className="mt-16 text-xs text-ink-600 transition-colors hover:text-ink-400">
        Acesso administrativo
      </Link>}
    </main>
  )
}
