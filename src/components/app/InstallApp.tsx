import { useEffect, useState } from 'react'
import { canPromptInstall, onInstallAvailability, promptInstall } from '../../lib/pwaInstall.ts'
import { isAppleMobile, isStandalone } from '../../services/pushService.ts'
import { DownloadIcon, ShareIcon } from '../ui/icons.tsx'

/** Convite para instalar o app. Some quando já está instalado. */
export function InstallApp() {
  const [available, setAvailable] = useState(canPromptInstall)
  const [showIosSteps, setShowIosSteps] = useState(false)
  useEffect(() => onInstallAvailability(() => setAvailable(canPromptInstall())), [])

  if (isStandalone()) return null
  const ios = isAppleMobile()
  if (!available && !ios) return null

  return (
    <div className="w-full rounded-2xl border border-ink-800 bg-ink-900 p-4">
      <div className="flex items-center gap-3">
        <img src="/icons/icon-192.png" alt="" className="size-11 shrink-0 rounded-xl" />
        <div className="min-w-0 flex-1">
          <p className="text-sm font-medium text-ink-50">Instale o aplicativo</p>
          <p className="text-xs text-ink-400">Abre direto na conversa e avisa quando chegar mensagem.</p>
        </div>
        <button
          type="button"
          onClick={() => (ios ? setShowIosSteps((open) => !open) : void promptInstall())}
          className="inline-flex h-9 shrink-0 items-center gap-1.5 rounded-lg bg-accent-500 px-3 text-sm font-medium text-ink-950 transition-colors hover:bg-accent-600"
        >
          <DownloadIcon className="size-4" />
          Instalar
        </button>
      </div>
      {ios && showIosSteps && (
        <ol className="mt-3 flex flex-col gap-1.5 border-t border-ink-800 pt-3 text-xs text-ink-200 animate-[fade-in_150ms_ease-out]">
          <li>
            1. Toque em <ShareIcon className="mx-0.5 inline size-4 align-[-3px] text-accent-500" /> <strong>Compartilhar</strong>, na barra do Safari.
          </li>
          <li>
            2. Escolha <strong>Adicionar à Tela de Início</strong>.
          </li>
          <li>3. Abra o Mensageiro pelo ícone e digite o código por lá.</li>
        </ol>
      )}
    </div>
  )
}
