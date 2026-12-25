-- =============================================================================
-- Canais permanentes
--
-- * A sala (canal) não expira mais: fica até o administrador apagá-la.
-- * Cada mensagem some 24 horas depois de enviada (os arquivos dela viram
--   órfãos e saem do Storage pela limpeza que já existe).
-- * O convidado vê um nome para o administrador (padrão "Desconhecido"),
--   cifrado com a chave da sala: o servidor não lê.
-- * Notificações push: aparelhos inscritos recebem "Nova mensagem" (sem conteúdo).
-- =============================================================================

-- -----------------------------------------------------------------------------
-- 1) Salas sem prazo. expires_at continua obrigatório; "sem prazo" = 9999-12-31.
-- -----------------------------------------------------------------------------
create or replace function private.rooms_before_insert()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.created_at := now();
  new.expires_at := timestamptz '9999-12-31 00:00:00+00';
  new.status     := 'active';
  return new;
end;
$$;

-- Salas ativas que já existem viram canais permanentes.
alter table public.rooms disable trigger rooms_before_update;
update public.rooms set expires_at = timestamptz '9999-12-31 00:00:00+00' where status = 'active';
alter table public.rooms enable trigger rooms_before_update;

-- -----------------------------------------------------------------------------
-- 2) Nome do administrador visto pelo convidado (cifrado com a chave da sala).
-- -----------------------------------------------------------------------------
alter table public.rooms
  add column if not exists host_alias_ct text check (host_alias_ct is null or length(host_alias_ct) between 16 and 512),
  add column if not exists host_alias_iv text check (host_alias_iv is null or host_alias_iv ~ '^[A-Za-z0-9+/]{16}$');
do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'rooms_host_alias_pair') then
    alter table public.rooms add constraint rooms_host_alias_pair check ((host_alias_ct is null) = (host_alias_iv is null));
  end if;
end $$;
-- A política rooms_update_label_admin já limita a escrita ao administrador.
grant update (host_alias_ct, host_alias_iv) on public.rooms to authenticated;

drop function if exists public.get_room_info(uuid);
create function public.get_room_info(p_room_id uuid)
returns table (id uuid, created_at timestamptz, expires_at timestamptz, server_now timestamptz, host_alias_ct text, host_alias_iv text)
language sql
stable
security definer
set search_path = ''
as $$
  select r.id, r.created_at, r.expires_at, now(), r.host_alias_ct, r.host_alias_iv
  from public.rooms r
  where r.id = p_room_id and private.can_access_room(r.id);
$$;
revoke all on function public.get_room_info(uuid) from public, anon;
grant execute on function public.get_room_info(uuid) to authenticated;

-- -----------------------------------------------------------------------------
-- 3) Mensagens somem 24h após o envio (a boas-vindas do sistema fica).
-- -----------------------------------------------------------------------------
create index if not exists messages_created_idx on public.messages (created_at) where sender_role <> 'system';

create or replace function public.purge_mark_expired()
returns setof uuid
language plpgsql
security definer
set search_path = ''
as $$
begin
  update public.rooms
     set status = 'purging'
   where status = 'active' and expires_at <= now();

  delete from public.messages m
   using public.rooms r
   where m.room_id = r.id and r.status = 'purging';

  delete from public.room_members rm
   using public.rooms r
   where rm.room_id = r.id and r.status = 'purging';

  -- Canais permanentes: cada mensagem vale 24 horas.
  delete from public.messages
   where sender_role <> 'system'
     and created_at <= now() - interval '24 hours';

  return query select r.id from public.rooms r where r.status = 'purging';
end;
$$;
revoke all on function public.purge_mark_expired() from public, anon, authenticated;
grant execute on function public.purge_mark_expired() to service_role;

-- O que passou de 24h também some na hora para quem está com a conversa aberta.
drop policy if exists messages_select on public.messages;
create policy messages_select on public.messages
  for select to authenticated
  using (
    private.can_access_room(room_id)
    and (sender_role = 'system' or created_at > now() - interval '24 hours')
  );

-- -----------------------------------------------------------------------------
-- 4) Notificações push
-- -----------------------------------------------------------------------------
create table if not exists public.push_subscriptions (
  endpoint   text primary key check (endpoint ~ '^https://' and length(endpoint) <= 1000),
  user_id    uuid not null references auth.users (id) on delete cascade,
  p256dh     text not null check (length(p256dh) between 20 and 200),
  auth       text not null check (length(auth) between 8 and 100),
  created_at timestamptz not null default now()
);
create index if not exists push_subscriptions_user_idx on public.push_subscriptions (user_id);
alter table public.push_subscriptions enable row level security;
revoke all on public.push_subscriptions from public, anon, authenticated;
grant select, insert, delete on public.push_subscriptions to authenticated;

drop policy if exists push_subscriptions_own on public.push_subscriptions;
create policy push_subscriptions_own on public.push_subscriptions
  for all to authenticated
  using (user_id = (select auth.uid()))
  with check (user_id = (select auth.uid()));

-- Cada mensagem avisa uma vez só: a função notify-message marca notified_at.
alter table public.messages add column if not exists notified_at timestamptz;

create or replace function private.messages_after_insert_notify()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.sender_role in ('admin', 'guest') then
    perform net.http_post(
      url := 'https://uezdqkbdydbtteolprzl.supabase.co/functions/v1/notify-message',
      headers := '{"Content-Type": "application/json"}'::jsonb,
      body := jsonb_build_object('message_id', new.id),
      timeout_milliseconds := 10000
    );
  end if;
  return null;
exception when others then
  -- A notificação nunca impede a mensagem de ser gravada.
  raise warning 'notify-message: %', sqlerrm;
  return null;
end;
$$;

drop trigger if exists messages_after_insert_notify on public.messages;
create trigger messages_after_insert_notify
  after insert on public.messages
  for each row execute function private.messages_after_insert_notify();

-- Marca a mensagem como avisada e diz a quem avisar. Só a Edge Function (service_role) chama.
create or replace function public.claim_message_notification(p_message_id uuid)
returns table (endpoint text, p256dh text, auth text, recipient text)
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_room uuid;
  v_role text;
begin
  update public.messages
     set notified_at = now()
   where id = p_message_id
     and notified_at is null
     and sender_role in ('admin', 'guest')
     and created_at > now() - interval '2 minutes'
  returning room_id, sender_role into v_room, v_role;
  if v_room is null then return; end if;

  if v_role = 'guest' then
    return query
      select s.endpoint, s.p256dh, s.auth, 'admin'::text
      from public.push_subscriptions s
      join public.admins a on a.user_id = s.user_id;
  else
    return query
      select s.endpoint, s.p256dh, s.auth, 'guest'::text
      from public.push_subscriptions s
      join public.room_members m on m.user_id = s.user_id
      where m.room_id = v_room;
  end if;
end;
$$;

create or replace function public.drop_push_subscriptions(p_endpoints text[])
returns void
language sql
security definer
set search_path = ''
as $$
  delete from public.push_subscriptions where endpoint = any (p_endpoints);
$$;

revoke all on function public.claim_message_notification(uuid) from public, anon, authenticated;
revoke all on function public.drop_push_subscriptions(text[]) from public, anon, authenticated;
grant execute on function public.claim_message_notification(uuid) to service_role;
grant execute on function public.drop_push_subscriptions(text[]) to service_role;
