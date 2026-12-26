// Lista de conversas do convidado (como a tela inicial do WhatsApp).
import type { ChatMessage } from '../domain/chat.ts'
import { decryptHostAlias, DEFAULT_HOST_ALIAS } from '../lib/crypto/index.ts'
import type { StoredGuestAccess } from './deviceAccess.ts'
import { countMessagesSince, fetchLastMessage } from './messageService.ts'
import { fetchRoomInfo } from './roomAccessService.ts'

export interface InboxItem {
  readonly roomId: string
  readonly roomKey: CryptoKey
  readonly name: string
  /** Canal apagado pelo administrador ou código usado em outro aparelho. */
  readonly ended: boolean
  readonly preview: string | null
  readonly lastAt: Date | null
  readonly lastIsMine: boolean
  readonly unread: number
}

const readKey = (roomId: string) => `mensageiro:lido:${roomId}`

/** Marca a conversa como lida até agora (fica só neste aparelho). */
export function markGuestRead(roomId: string): void {
  try {
    localStorage.setItem(readKey(roomId), new Date().toISOString())
  } catch {
    // sem armazenamento
  }
}

function lastRead(roomId: string): Date {
  try {
    const value = localStorage.getItem(readKey(roomId))
    if (value) return new Date(value)
  } catch {
    // sem armazenamento
  }
  return new Date(0)
}

export function previewOf(message: ChatMessage): string {
  if (message.senderRole === 'system') return 'Boas-vindas ao Mensageiro'
  const payload = message.payload
  if (!payload) return 'Mensagem'
  if (payload.kind === 'text') return payload.text
  return payload.kind === 'image' ? '📷 Foto' : payload.kind === 'video' ? '🎥 Vídeo' : '🎤 Áudio'
}

async function loadItem(access: StoredGuestAccess): Promise<InboxItem> {
  const base = { roomId: access.roomId, roomKey: access.roomKey }
  const info = await fetchRoomInfo(access.roomId)
  if (!info) return { ...base, name: DEFAULT_HOST_ALIAS, ended: true, preview: null, lastAt: null, lastIsMine: false, unread: 0 }
  const [name, last, unread] = await Promise.all([
    decryptHostAlias(access.roomKey, access.roomId, info.hostAlias),
    fetchLastMessage(access.roomId, access.roomKey),
    countMessagesSince(access.roomId, 'admin', lastRead(access.roomId)),
  ])
  return {
    ...base,
    name,
    ended: false,
    preview: last ? previewOf(last) : null,
    lastAt: last?.createdAt ?? null,
    lastIsMine: last?.senderRole === 'guest',
    unread,
  }
}

/** Conversas deste aparelho, da mais recente para a mais antiga; as encerradas no fim. */
export async function loadInbox(accesses: readonly StoredGuestAccess[]): Promise<InboxItem[]> {
  const items = await Promise.all(accesses.map(loadItem))
  return items.sort((a, b) => Number(a.ended) - Number(b.ended) || (b.lastAt?.getTime() ?? 0) - (a.lastAt?.getTime() ?? 0))
}
