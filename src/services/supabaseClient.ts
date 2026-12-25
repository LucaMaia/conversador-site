import { createClient } from '@supabase/supabase-js'
import type { Database } from './database.types.ts'
import { env } from '../config/env.ts'

// A sessão fica salva neste aparelho: o convidado volta direto para a conversa e o
// administrador continua logado (a frase do cofre é pedida a cada abertura; a master key
// nunca é salva). A chave da conversa do convidado fica no IndexedDB (deviceAccess.ts).
export const supabase = createClient<Database>(env.supabaseUrl, env.supabasePublishableKey, {
  auth: {
    persistSession: true,
    storageKey: 'mensageiro-sessao',
    autoRefreshToken: true,
    detectSessionInUrl: false,
  },
})
