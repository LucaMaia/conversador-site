import { useEffect, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { useSession } from '../app/sessionContext.tsx'
import { AdminDashboard } from '../components/admin/AdminDashboard.tsx'
import { AdminLoginForm } from '../components/admin/AdminLoginForm.tsx'
import { VaultForm } from '../components/admin/VaultForm.tsx'
import { CenteredCard } from '../components/ui/CenteredCard.tsx'
import { ErrorText } from '../components/ui/ErrorText.tsx'
import { HomeLink } from '../components/ui/HomeLink.tsx'
import type { VaultRecord } from '../lib/crypto/index.ts'
import { restoreAdmin, signOut } from '../services/authService.ts'
import { disablePush } from '../services/pushService.ts'
import { fetchVaultRecord } from '../services/vaultService.ts'

// Fluxo: login → cofre (criar ou desbloquear) → painel.
// O login fica salvo neste aparelho; a frase do cofre é pedida a cada abertura
// (a master key só existe em memória).
type UnlockState =
  | { step: 'checking' }
  | { step: 'login' }
  | { step: 'loading-vault'; userId: string }
  | { step: 'vault'; userId: string; record: VaultRecord | null }
  | { step: 'error'; message: string }

export function AdminPage() {
  const navigate = useNavigate()
  const { admin, setAdmin, setRoom } = useSession()
  const [state, setState] = useState<UnlockState>({ step: 'checking' })

  // Já logado neste aparelho: vai direto para a frase do cofre.
  useEffect(() => {
    if (state.step !== 'checking') return
    let cancelled = false
    restoreAdmin()
      .then((identity) => {
        if (cancelled) return
        setState(identity ? { step: 'loading-vault', userId: identity.userId } : { step: 'login' })
      })
      .catch(() => {
        if (!cancelled) setState({ step: 'login' })
      })
    return () => {
      cancelled = true
    }
  }, [state.step])

  useEffect(() => {
    if (state.step !== 'loading-vault') return
    let cancelled = false
    fetchVaultRecord(state.userId)
      .then((record) => {
        if (!cancelled) setState({ step: 'vault', userId: state.userId, record })
      })
      .catch(() => {
        if (!cancelled) setState({ step: 'error', message: 'Não foi possível carregar o cofre.' })
      })
    return () => {
      cancelled = true
    }
  }, [state])

  async function handleSignOut() {
    setAdmin(null)
    setRoom(null)
    setState({ step: 'login' })
    // Saiu deste aparelho: para também de receber os avisos aqui.
    await disablePush().catch(() => {})
    await signOut()
  }

  if (admin) {
    return (
      <AdminDashboard
        userId={admin.userId}
        masterKey={admin.masterKey}
        onSignOut={handleSignOut}
        onEnterRoom={(roomSession) => {
          setRoom(roomSession)
          navigate('/conversa')
        }}
      />
    )
  }

  return (
    <>
      <HomeLink className="fixed top-[max(1rem,env(safe-area-inset-top))] left-3 z-10" />
      {state.step === 'login' && (
        <AdminLoginForm
          onSignedIn={({ userId }) => {
            setRoom(null)
            setState({ step: 'loading-vault', userId })
          }}
        />
      )}
      {state.step === 'checking' && <CenteredCard title="Abrindo…">{null}</CenteredCard>}
      {state.step === 'loading-vault' && <CenteredCard title="Carregando cofre…">{null}</CenteredCard>}
      {state.step === 'vault' && (
        <VaultForm
          userId={state.userId}
          record={state.record}
          onUnlocked={(masterKey) => setAdmin({ userId: state.userId, masterKey })}
          onCancel={handleSignOut}
        />
      )}
      {state.step === 'error' && (
        <CenteredCard title="Erro">
          <ErrorText message={state.message} />
        </CenteredCard>
      )}
    </>
  )
}
