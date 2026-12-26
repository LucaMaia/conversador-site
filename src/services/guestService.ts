import { FunctionsHttpError } from '@supabase/supabase-js'
import { deriveRoomKeys, parseInviteCode } from '../lib/crypto/index.ts'
import { toHex } from '../lib/crypto/encoding.ts'
import { loadGuestAccesses, removeGuestAccess, saveGuestAccess, type StoredGuestAccess } from './deviceAccess.ts'
import { ServiceError } from './errors.ts'
import { supabase } from './supabaseClient.ts'

export interface GuestAccess {
  readonly roomId: string
  readonly roomKey: CryptoKey
}

const INVALID = 'Código inválido ou conversa encerrada.'

class InvalidCodeError extends ServiceError {}

/** Envia só o access_token à Edge Function join-room. Devolve o id da sala. */
async function joinWithToken(accessToken: string): Promise<string> {
  const { data, error } = await supabase.functions.invoke<{ room_id: string }>('join-room', {
    body: { access_token: accessToken },
  })
  if (error) {
    if (error instanceof FunctionsHttpError) {
      const response = error.context as Response
      if (response.status === 429) {
        const body = (await response.json().catch(() => ({}))) as { retry_after_seconds?: number }
        const minutes = Math.max(1, Math.ceil((body.retry_after_seconds ?? 900) / 60))
        throw new ServiceError(`Muitas tentativas. Tente novamente em ${minutes} min.`)
      }
      if (response.status === 404) throw new InvalidCodeError(INVALID)
    }
    throw new ServiceError('Não foi possível entrar na conversa.', { cause: error })
  }
  if (!data?.room_id) throw new InvalidCodeError(INVALID)
  return data.room_id
}

/** Usa a sessão anônima deste aparelho; sem ela (ou com o admin logado), abre uma nova. */
async function ensureAnonymousSession(): Promise<void> {
  const { data } = await supabase.auth.getSession()
  if (data.session?.user.is_anonymous) return
  await supabase.auth.signOut()
  const { error } = await supabase.auth.signInAnonymously()
  if (error) {
    throw new ServiceError(error.status === 429 ? 'Muitas tentativas. Aguarde alguns minutos.' : 'Não foi possível conectar.', {
      cause: error,
    })
  }
}

/**
 * Entrada com um código (a primeira conversa ou mais uma na lista):
 *  1. valida o formato e deriva as chaves no aparelho;
 *  2. usa a sessão anônima do aparelho (ou abre uma);
 *  3. envia apenas o access_token à Edge Function join-room;
 *  4. guarda o acesso neste aparelho.
 */
export async function joinWithCode(input: string): Promise<GuestAccess> {
  let secret
  try {
    secret = parseInviteCode(input)
  } catch {
    throw new ServiceError(INVALID)
  }
  const { accessToken, roomKey } = await deriveRoomKeys(secret.bytes)
  const tokenHex = toHex(accessToken)

  await ensureAnonymousSession()
  const roomId = await joinWithToken(tokenHex)
  await saveGuestAccess({ roomId, roomKey, accessToken: tokenHex })
  return { roomId, roomKey }
}

export type ResumeResult =
  | { kind: 'ok'; accesses: StoredGuestAccess[] }
  /** Nada guardado neste aparelho: pede o código. */
  | { kind: 'none' }
  /** Todas as conversas guardadas foram encerradas: pede um código novo. */
  | { kind: 'ended' }

/** Conversas guardadas neste aparelho, prontas para abrir sem pedir o código. */
export async function resumeGuest(): Promise<ResumeResult> {
  const stored = await loadGuestAccesses()
  if (!stored.length) return { kind: 'none' }

  const { data } = await supabase.auth.getSession()
  const user = data.session?.user
  // Administrador logado neste aparelho: não mistura as sessões.
  if (user && !user.is_anonymous) return { kind: 'none' }
  // Sessão ativa: a lista confere cada conversa.
  if (user) return { kind: 'ok', accesses: stored }

  // A sessão se perdeu (ex.: dados limpos pelo sistema): entra de novo com os tokens guardados.
  await ensureAnonymousSession()
  const kept: StoredGuestAccess[] = []
  for (const access of stored) {
    try {
      if ((await joinWithToken(access.accessToken)) === access.roomId) kept.push(access)
      else await removeGuestAccess(access.roomId)
    } catch (err) {
      if (err instanceof InvalidCodeError) await removeGuestAccess(access.roomId)
      else kept.push(access) // sem internet agora: mantém
    }
  }
  return kept.length ? { kind: 'ok', accesses: kept } : { kind: 'ended' }
}

/** Tira uma conversa encerrada da lista deste aparelho. */
export async function forgetRoom(roomId: string): Promise<void> {
  await removeGuestAccess(roomId)
}
