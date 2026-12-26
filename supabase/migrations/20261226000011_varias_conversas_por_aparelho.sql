-- =============================================================================
-- Várias conversas no mesmo aparelho
--
-- O app do convidado agora tem uma lista de conversas: a mesma sessão anônima
-- pode entrar com mais de um código. Cada sala continua com no máximo um
-- convidado (entrar com o código em outro aparelho substitui o anterior).
-- =============================================================================

drop index if exists public.room_members_one_room_per_user;

create or replace function public.join_room(p_user_id uuid, p_access_hash text, p_ip_hash text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  c_max_failures constant integer  := 5;
  c_window       constant interval := interval '15 minutes';
  v_failures     integer;
  v_oldest       timestamptz;
  v_room         public.rooms%rowtype;
begin
  if p_ip_hash !~ '^[0-9a-f]{64}$' then
    raise exception 'join_room: ip_hash inválido';
  end if;

  select count(*), min(attempted_at)
    into v_failures, v_oldest
  from public.join_attempts
  where ip_hash = p_ip_hash
    and not success
    and attempted_at > now() - c_window;

  if v_failures >= c_max_failures then
    return jsonb_build_object(
      'status', 'rate_limited',
      'retry_after_seconds', greatest(1, ceil(extract(epoch from (v_oldest + c_window - now()))))::integer
    );
  end if;

  if not exists (
    select 1 from auth.users u
    where u.id = p_user_id and u.is_anonymous
  ) then
    return jsonb_build_object('status', 'forbidden');
  end if;

  select * into v_room
  from public.rooms r
  where r.access_hash = p_access_hash
    and r.status = 'active'
    and r.expires_at > now()
  for update;

  if not found then
    insert into public.join_attempts (ip_hash, success) values (p_ip_hash, false);
    return jsonb_build_object('status', 'invalid');
  end if;

  insert into public.join_attempts (ip_hash, success) values (p_ip_hash, true);

  -- Cada sala tem no máximo um convidado: a nova sessão substitui a anterior
  -- nesta sala. As outras conversas desta sessão continuam.
  delete from public.room_members where room_id = v_room.id;
  insert into public.room_members (room_id, user_id, role)
  values (v_room.id, p_user_id, 'guest');

  return jsonb_build_object(
    'status', 'ok',
    'room_id', v_room.id,
    'expires_at', v_room.expires_at
  );
end;
$$;

revoke all on function public.join_room(uuid, text, text) from public, anon, authenticated;
grant execute on function public.join_room(uuid, text, text) to service_role;
