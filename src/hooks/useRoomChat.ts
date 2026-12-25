import { useCallback, useEffect, useRef, useState } from 'react'
import type { RoomSession } from '../app/sessionContext.tsx'
import { mergeMessages, type ChatMessage } from '../domain/chat.ts'
import { MAX_TEXT_LENGTH, type MediaPayload } from '../domain/messagePayload.ts'
import type { RecordedAudio } from '../lib/audioRecorder.ts'
import { prepareImage, prepareVideo, uploadEncryptedFile } from '../services/mediaService.ts'
import { fetchMessages, fetchMessagesSince, sendMessage, subscribeToMessages } from '../services/messageService.ts'
import { ServiceError } from '../services/errors.ts'
import { fetchRoomInfo, type RoomInfo } from '../services/roomAccessService.ts'

const ACCESS_CHECK_MS = 15_000
/** Cada mensagem fica visível por 24 horas (o servidor apaga em seguida). */
export const MESSAGE_LIFETIME_MS = 24 * 60 * 60 * 1000

function pendingMessage(id: string, senderRole: ChatMessage['senderRole'], payload: ChatMessage['payload']): ChatMessage {
  return {
    id,
    senderRole,
    createdAt: new Date(),
    payload,
    pending: true,
    attachmentPath: null,
    mediaViewedAt: null,
    mediaExpiresAt: null,
    mediaPurged: false,
    systemTemplate: null,
  }
}

export type ChatEndReason = 'expired' | 'revoked'

export type ChatStatus =
  | { kind: 'loading' }
  | { kind: 'ready' }
  | { kind: 'ended'; reason: ChatEndReason }
  | { kind: 'error'; message: string }

export function useRoomChat(session: RoomSession, now: Date) {
  const { roomId, roomKey, role } = session
  const [messages, setMessages] = useState<ChatMessage[]>([])
  const [status, setStatus] = useState<ChatStatus>({ kind: 'loading' })
  const [expiresAt, setExpiresAt] = useState<Date | null>(null)
  const [hostAlias, setHostAlias] = useState<RoomInfo['hostAlias'] | null>(null)
  const [connected, setConnected] = useState(false)
  const [sendError, setSendError] = useState<string | null>(null)
  const endedRef = useRef(false)
  // Muda quando o app volta do segundo plano ou da falta de internet: reconecta do zero.
  const [epoch, setEpoch] = useState(0)
  const latestRef = useRef<Date | null>(null)

  const end = useCallback((reason: ChatEndReason) => {
    if (endedRef.current) return
    endedRef.current = true
    setMessages([]) // apaga o conteúdo decifrado da memória
    setStatus({ kind: 'ended', reason })
  }, [])

  const checkAccess = useCallback(async () => {
    try {
      const info = await fetchRoomInfo(roomId)
      if (!info) end('revoked')
      else setHostAlias(info.hostAlias)
      return info
    } catch {
      return null
    }
  }, [roomId, end])

  useEffect(() => {
    const confirmed = messages.filter((m) => !m.pending)
    const last = confirmed.at(-1)
    if (last) latestRef.current = last.createdAt
  }, [messages])

  /** Busca o que chegou depois da última mensagem conhecida (o tempo real pode ter perdido algo). */
  const catchUp = useCallback(async () => {
    if (endedRef.current) return
    const since = latestRef.current
    try {
      const fresh = since ? await fetchMessagesSince(roomId, roomKey, new Date(since.getTime() - 5000)) : await fetchMessages(roomId, roomKey)
      if (fresh.length && !endedRef.current) setMessages((current) => mergeMessages(current, fresh))
    } catch {
      // sem internet: tenta de novo na próxima vez
    }
  }, [roomId, roomKey])

  // Voltou para o app (ou a internet voltou): reconecta o tempo real e busca o que chegou.
  useEffect(() => {
    let hiddenAt = 0
    const resume = () => setEpoch((n) => n + 1)
    const onVisibility = () => {
      if (document.visibilityState === 'hidden') hiddenAt = Date.now()
      else if (hiddenAt && Date.now() - hiddenAt > 1500) resume()
    }
    const onPageShow = (event: PageTransitionEvent) => {
      if (event.persisted) resume()
    }
    document.addEventListener('visibilitychange', onVisibility)
    window.addEventListener('online', resume)
    window.addEventListener('pageshow', onPageShow)
    return () => {
      document.removeEventListener('visibilitychange', onVisibility)
      window.removeEventListener('online', resume)
      window.removeEventListener('pageshow', onPageShow)
    }
  }, [])

  // Carga inicial, tempo real e verificação periódica de acesso.
  useEffect(() => {
    endedRef.current = false
    let cancelled = false
    let unsubscribe: (() => void) | null = null

    void (async () => {
      const info = await checkAccess()
      if (cancelled || !info) return
      setExpiresAt(info.expiresAt)

      unsubscribe = subscribeToMessages(
        roomId,
        roomKey,
        (message) => {
          if (!endedRef.current) setMessages((current) => mergeMessages(current, [message]))
        },
        (isConnected) => {
          setConnected(isConnected)
          // (Re)conectou: recupera o que pode ter chegado enquanto estava desconectado.
          if (isConnected) void catchUp()
        },
      )

      try {
        const initial = await fetchMessages(roomId, roomKey)
        if (!cancelled && !endedRef.current) {
          setMessages((current) => mergeMessages(current, initial))
          setStatus({ kind: 'ready' })
        }
      } catch {
        if (!cancelled) setStatus({ kind: 'error', message: 'Não foi possível carregar as mensagens.' })
      }
    })()

    // Reserva: confere o acesso e busca mensagens novas a cada 15 s, mesmo se o tempo real cair.
    const timer = setInterval(() => {
      void checkAccess()
      void catchUp()
    }, ACCESS_CHECK_MS)
    return () => {
      cancelled = true
      clearInterval(timer)
      unsubscribe?.()
    }
  }, [roomId, roomKey, checkAccess, catchUp, epoch])

  // Expiração pelo relógio do servidor (a RLS já bloqueia no mesmo instante).
  const expired = expiresAt !== null && now.getTime() >= expiresAt.getTime()
  useEffect(() => {
    if (expired) end('expired')
  }, [expired, end])

  const sendText = useCallback(
    async (text: string) => {
      const trimmed = text.trim()
      if (!trimmed || endedRef.current) return
      if (trimmed.length > MAX_TEXT_LENGTH) {
        setSendError(`Limite de ${MAX_TEXT_LENGTH} caracteres.`)
        return
      }
      setSendError(null)
      const id = crypto.randomUUID()
      const payload = { v: 1, kind: 'text', text: trimmed } as const
      setMessages((current) => mergeMessages(current, [pendingMessage(id, role, payload)]))
      try {
        const confirmed = await sendMessage(roomId, roomKey, id, payload)
        if (!endedRef.current) setMessages((current) => mergeMessages(current, [confirmed]))
      } catch {
        setMessages((current) => current.filter((m) => m.id !== id))
        setSendError('Mensagem não enviada.')
        void checkAccess()
      }
    },
    [roomId, roomKey, role, checkAccess],
  )

  /** Envio comum de mídia: mensagem otimista → arquivo cifrado → mensagem cifrada. */
  const sendMedia = useCallback(
    async (prepare: () => Promise<{ payload: MediaPayload; blob: Blob }>, fallbackError: string) => {
      if (endedRef.current) return
      setSendError(null)
      const id = crypto.randomUUID()
      try {
        const { payload, blob } = await prepare()
        setMessages((current) => mergeMessages(current, [pendingMessage(id, role, payload)]))
        const path = await uploadEncryptedFile(roomId, roomKey, payload.fileId, blob)
        const confirmed = await sendMessage(roomId, roomKey, id, payload, path)
        if (!endedRef.current) setMessages((current) => mergeMessages(current, [confirmed]))
      } catch (err) {
        setMessages((current) => current.filter((m) => m.id !== id))
        setSendError(err instanceof ServiceError ? err.message : fallbackError)
        void checkAccess()
      }
    },
    [roomId, roomKey, role, checkAccess],
  )

  const sendImage = useCallback(
    (file: File) =>
      sendMedia(async () => {
        // Remove metadados (EXIF/GPS) e reduz antes de cifrar.
        const image = await prepareImage(file)
        const payload: MediaPayload = {
          v: 1,
          kind: 'image',
          mime: 'image/jpeg',
          size: image.blob.size,
          fileId: crypto.randomUUID(),
          width: image.width,
          height: image.height,
        }
        return { payload, blob: image.blob }
      }, 'Imagem não enviada.'),
    [sendMedia],
  )

  const sendVideo = useCallback(
    (file: File) =>
      sendMedia(async () => {
        // Remove metadados (GPS, aparelho) de MP4/MOV sem recodificar.
        const video = await prepareVideo(file)
        const payload: MediaPayload = {
          v: 1,
          kind: 'video',
          mime: video.mime,
          size: video.blob.size,
          fileId: crypto.randomUUID(),
          ...(video.width !== undefined && { width: video.width }),
          ...(video.height !== undefined && { height: video.height }),
          ...(video.durationMs !== undefined && { durationMs: video.durationMs }),
        }
        return { payload, blob: video.blob }
      }, 'Vídeo não enviado.'),
    [sendMedia],
  )

  const sendAudio = useCallback(
    (audio: RecordedAudio) =>
      sendMedia(async () => {
        const payload: MediaPayload = {
          v: 1,
          kind: 'audio',
          mime: audio.mime,
          size: audio.blob.size,
          fileId: crypto.randomUUID(),
          durationMs: Math.round(audio.durationMs),
        }
        return { payload, blob: audio.blob }
      }, 'Áudio não enviado.'),
    [sendMedia],
  )

  // Mensagens com mais de 24 horas somem da tela na hora certa (o servidor apaga logo depois).
  const visible = messages.filter(
    (m) => m.senderRole === 'system' || m.pending || now.getTime() - m.createdAt.getTime() < MESSAGE_LIFETIME_MS,
  )

  return { messages: visible, status, expiresAt, hostAlias, connected, sendError, sendText, sendImage, sendVideo, sendAudio }
}
