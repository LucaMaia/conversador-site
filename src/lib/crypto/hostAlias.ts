// Nome com que o convidado vê o administrador naquela conversa (padrão "Desconhecido").
// Cifrado com a chave da sala: o servidor não lê, e só quem tem o código decifra.
import { fromBase64, randomBytes, toBase64, utf8Decode, utf8Encode } from './encoding.ts'
import { normalizeRoomLabel } from './vault.ts'

export const DEFAULT_HOST_ALIAS = 'Desconhecido'

export interface EncryptedHostAlias {
  readonly host_alias_ct: string
  readonly host_alias_iv: string
}

const aliasAad = (roomId: string) => utf8Encode(`mp/host-alias/v1|${roomId}`)

export async function encryptHostAlias(roomKey: CryptoKey, roomId: string, alias: string): Promise<EncryptedHostAlias> {
  const iv = randomBytes(12)
  const ct = await crypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData: aliasAad(roomId) }, roomKey, utf8Encode(alias))
  return { host_alias_ct: toBase64(new Uint8Array(ct)), host_alias_iv: toBase64(iv) }
}

/** Nome decifrado; sem nome definido ou ilegível, volta "Desconhecido". */
export async function decryptHostAlias(roomKey: CryptoKey, roomId: string, encrypted: { host_alias_ct: string | null; host_alias_iv: string | null }): Promise<string> {
  if (!encrypted.host_alias_ct || !encrypted.host_alias_iv) return DEFAULT_HOST_ALIAS
  try {
    const plain = await crypto.subtle.decrypt(
      { name: 'AES-GCM', iv: fromBase64(encrypted.host_alias_iv), additionalData: aliasAad(roomId) },
      roomKey,
      fromBase64(encrypted.host_alias_ct),
    )
    return normalizeRoomLabel(utf8Decode(new Uint8Array(plain))) ?? DEFAULT_HOST_ALIAS
  } catch {
    return DEFAULT_HOST_ALIAS
  }
}
