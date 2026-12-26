import { useEffect, useState } from 'react'
import { Navigate, useNavigate } from 'react-router-dom'
import { useSession, type RoomSession } from '../app/sessionContext.tsx'
import { NotificationsBanner } from '../components/app/NotificationsToggle.tsx'
import { ChatHeader } from '../components/chat/ChatHeader.tsx'
import { Composer } from '../components/chat/Composer.tsx'
import { MessageList } from '../components/chat/MessageList.tsx'
import { RoomMediaProvider } from '../components/chat/roomMediaContext.tsx'
import { Button } from '../components/ui/Button.tsx'
import { CenteredCard } from '../components/ui/CenteredCard.tsx'
import { ConfirmDialog } from '../components/ui/ConfirmDialog.tsx'
import { useRoomChat, type ChatEndReason } from '../hooks/useRoomChat.ts'
import { useServerClock } from '../hooks/useServerClock.ts'
import { useVisualViewportHeight } from '../hooks/useVisualViewportHeight.ts'
import { DEFAULT_HOST_ALIAS, decryptHostAlias, MAX_ROOM_LABEL_LENGTH } from '../lib/crypto/index.ts'
import { markRoomRead } from '../services/activityService.ts'
import { ServiceError } from '../services/errors.ts'
import { forgetRoom } from '../services/guestService.ts'
import { markGuestRead } from '../services/guestInbox.ts'
import { deleteRoom, setHostAlias } from '../services/roomService.ts'

export function ChatPage() {
  const { room, admin } = useSession()
  // Sem conversa aberta (ex.: página recarregada): o admin volta ao painel; o convidado,
  // à tela inicial, que reabre sozinha a conversa guardada neste aparelho.
  if (!room) return <Navigate to={admin ? '/admin' : '/'} replace />
  return <ChatRoom key={room.roomId} session={room} />
}

const END_TEXT: Record<ChatEndReason | 'deleted', { title: string; body: string }> = {
  deleted: {
    title: 'Conversa apagada',
    body: 'O canal, as mensagens, fotos, vídeos e áudios foram apagados. A pessoa precisará de um novo código para falar com você.',
  },
  expired: {
    title: 'Conversa encerrada',
    body: 'Esta conversa não está mais disponível. Peça um novo código para continuar.',
  },
  revoked: {
    title: 'Conversa encerrada',
    body: 'Esta conversa foi encerrada ou o código foi usado em outro aparelho. Peça um novo código para continuar.',
  },
}

function ChatRoom({ session }: { session: RoomSession }) {
  const navigate = useNavigate()
  const { setRoom } = useSession()
  const { now } = useServerClock()
  const { messages, status, hostAlias, connected, sendError, sendText, sendImage, sendVideo, sendAudio } = useRoomChat(session, now)
  const viewportHeight = useVisualViewportHeight()
  const isAdmin = session.role === 'admin'

  // Nome com que o convidado vê o administrador (cifrado com a chave da sala).
  const [alias, setAlias] = useState(DEFAULT_HOST_ALIAS)
  useEffect(() => {
    if (!hostAlias) return
    let cancelled = false
    void decryptHostAlias(session.roomKey, session.roomId, hostAlias).then((name) => {
      if (!cancelled) setAlias(name)
    })
    return () => {
      cancelled = true
    }
  }, [hostAlias, session.roomKey, session.roomId])

  // Conversa aberta: tudo que chega já conta como lido.
  const messageCount = messages.length
  useEffect(() => {
    if (status.kind !== 'ready') return
    if (isAdmin) markRoomRead(session.roomId).catch(() => {})
    else markGuestRead(session.roomId)
  }, [isAdmin, status.kind, messageCount, session.roomId])

  // Só o administrador apaga o canal (para os dois).
  const [confirmingDelete, setConfirmingDelete] = useState(false)
  const [deleting, setDeleting] = useState(false)
  const [deleteError, setDeleteError] = useState<string | null>(null)
  const [deleted, setDeleted] = useState(false)

  async function handleDelete() {
    setDeleting(true)
    setDeleteError(null)
    try {
      await deleteRoom(session.roomId)
      setConfirmingDelete(false)
      setDeleted(true)
    } catch (err) {
      setDeleteError(err instanceof ServiceError ? err.message : 'Não foi possível apagar a conversa.')
    } finally {
      setDeleting(false)
    }
  }

  // Admin: troca o nome com que aparece para esta pessoa.
  const [editingAlias, setEditingAlias] = useState(false)
  const [aliasDraft, setAliasDraft] = useState('')
  const [savingAlias, setSavingAlias] = useState(false)
  const [aliasError, setAliasError] = useState<string | null>(null)

  async function saveAlias() {
    setSavingAlias(true)
    setAliasError(null)
    try {
      const saved = await setHostAlias(session.roomId, session.roomKey, aliasDraft)
      setAlias(saved ?? DEFAULT_HOST_ALIAS)
      setEditingAlias(false)
    } catch (err) {
      setAliasError(err instanceof ServiceError ? err.message : 'Não foi possível salvar o nome.')
    } finally {
      setSavingAlias(false)
    }
  }

  async function backToPanel() {
    await markRoomRead(session.roomId).catch(() => {})
    navigate('/admin')
    setRoom(null)
  }

  function backToList() {
    markGuestRead(session.roomId)
    navigate('/conversas')
    setRoom(null)
  }

  async function removeEnded() {
    await forgetRoom(session.roomId)
    navigate('/conversas', { replace: true })
    setRoom(null)
  }

  if (deleted || status.kind === 'ended') {
    const text = END_TEXT[deleted ? 'deleted' : status.kind === 'ended' ? status.reason : 'revoked']
    return (
      <CenteredCard title={text.title} subtitle={text.body}>
        {isAdmin ? <Button onClick={backToPanel}>Voltar ao painel</Button> : <Button onClick={removeEnded}>Voltar às conversas</Button>}
      </CenteredCard>
    )
  }

  return (
    <div
      className="fixed inset-x-0 top-0 flex h-dvh flex-col overflow-hidden bg-ink-950"
      style={viewportHeight ? { height: `${viewportHeight}px` } : undefined}
    >
      {isAdmin ? (
        <ChatHeader
          title={session.label ?? 'Conversa sem nome'}
          subtitle={`Aparece para a pessoa como “${alias}”`}
          connected={connected}
          onBack={backToPanel}
          onEditSubtitle={() => {
            setAliasDraft(alias === DEFAULT_HOST_ALIAS ? '' : alias)
            setAliasError(null)
            setEditingAlias(true)
          }}
          onDelete={() => setConfirmingDelete(true)}
        />
      ) : (
        <>
          <ChatHeader title={alias} subtitle="Mensagens somem 24 h após o envio" connected={connected} onBack={backToList} backLabel="Voltar às conversas" />
          <NotificationsBanner />
        </>
      )}
      {confirmingDelete && (
        <ConfirmDialog
          title="Apagar conversa?"
          confirmLabel="Apagar"
          busy={deleting}
          error={deleteError}
          onConfirm={handleDelete}
          onCancel={() => {
            setConfirmingDelete(false)
            setDeleteError(null)
          }}
        >
          O canal será apagado agora <strong className="text-ink-200">para você e para a outra pessoa</strong>: mensagens, fotos, vídeos e
          áudios. Para voltarem a conversar, você precisará enviar um novo código.
        </ConfirmDialog>
      )}
      {editingAlias && (
        <ConfirmDialog
          title="Como você aparece"
          confirmLabel="Salvar"
          confirmVariant="primary"
          busy={savingAlias}
          error={aliasError}
          onConfirm={saveAlias}
          onCancel={() => setEditingAlias(false)}
        >
          <p>Nome que esta pessoa vê no topo da conversa. Em branco, aparece “{DEFAULT_HOST_ALIAS}”.</p>
          <input
            value={aliasDraft}
            onChange={(e) => setAliasDraft(e.target.value)}
            maxLength={MAX_ROOM_LABEL_LENGTH}
            placeholder={DEFAULT_HOST_ALIAS}
            aria-label="Seu nome nesta conversa"
            autoFocus
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !savingAlias) void saveAlias()
            }}
            className="mt-3 h-11 w-full rounded-lg border border-ink-700 bg-ink-950 px-3 text-ink-50 placeholder:text-ink-600 focus:border-ink-400 focus:outline-none"
          />
        </ConfirmDialog>
      )}
      {status.kind === 'loading' ? (
        <p className="min-h-0 flex-1 pt-10 text-center text-sm text-ink-400">Carregando…</p>
      ) : status.kind === 'error' ? (
        <p role="alert" className="flex-1 pt-10 text-center text-sm text-danger-500">
          {status.message}
        </p>
      ) : (
        <RoomMediaProvider roomId={session.roomId} roomKey={session.roomKey} myRole={session.role}>
          <MessageList messages={messages} myRole={session.role} />
        </RoomMediaProvider>
      )}
      {sendError && (
        <p role="alert" className="bg-ink-900 px-4 pt-2 text-xs text-danger-500">
          {sendError}
        </p>
      )}
      <Composer disabled={status.kind !== 'ready'} onSend={sendText} onSendImage={sendImage} onSendVideo={sendVideo} onSendAudio={sendAudio} />
    </div>
  )
}
