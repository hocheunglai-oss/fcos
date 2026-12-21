begin;
-- FCOS labels the built-in operations role and permission group Trader.
create table public.fcos_pending_trader_grants (
 identity_link_id uuid primary key references public.fcos_external_identity_links(id) on delete restrict,
 email text not null, identity_revision bigint not null, group_permissions jsonb not null, group_capabilities jsonb not null,
 assigned_by uuid references public.user_profiles(id) on delete set null,
 assigned_at timestamptz not null default now()
);
alter table public.fcos_pending_trader_grants enable row level security;
revoke all on public.fcos_pending_trader_grants from public, anon, authenticated;
grant select,insert,update,delete on public.fcos_pending_trader_grants to service_role;

create function public.fcos_pending_trader_reporting_identities()
returns table(id uuid,email text,full_name text) language sql stable security invoker set search_path='' as $$
 select l.id,l.email,l.full_name from public.fcos_pending_trader_grants g
 join public.fcos_external_identity_links l on l.id=g.identity_link_id
 join public.permission_groups p on p.id='operations' and p.is_system and not p.is_legacy and p.permissions=g.group_permissions and p.capabilities=g.group_capabilities
 where l.provider='fcuno' and l.issuer='https://fcuno.com' and l.auth_user_id is null
 and l.source_active and l.use_fcos and l.email_verified
 and lower(l.email)=lower(g.email) and l.revision=g.identity_revision
 and not exists(select 1 from public.user_profiles u where lower(u.email)=lower(l.email))
 and not exists(select 1 from public.fcos_external_identity_links other where other.id<>l.id and lower(other.email)=lower(l.email) and other.source_active)
$$;

create function public.fcos_pending_trader_admin_identities()
returns table(id uuid,email text,full_name text,"pendingTrader" boolean) language sql stable security invoker set search_path='' as $$
 select l.id,l.email,l.full_name,exists(select 1 from public.fcos_pending_trader_reporting_identities() p where p.id=l.id)
 from public.fcos_external_identity_links l
 where l.provider='fcuno' and l.issuer='https://fcuno.com' and l.auth_user_id is null
 and l.source_active and l.use_fcos and l.email_verified and coalesce(btrim(l.email),'')<>''
 and not exists(select 1 from public.user_profiles u where lower(u.email)=lower(l.email))
 and not exists(select 1 from public.fcos_external_identity_links o where o.id<>l.id and lower(o.email)=lower(l.email) and o.source_active)
 order by lower(l.email)
$$;

create function public.fcos_set_pending_trader(p_actor_id uuid,p_identity_id uuid,p_assign boolean)
returns jsonb language plpgsql security invoker set search_path='' as $$
declare l public.fcos_external_identity_links%rowtype; g public.permission_groups%rowtype; actor_email text; prior public.fcos_pending_trader_grants%rowtype;
begin
 perform pg_advisory_xact_lock(hashtextextended('fcos.permission_access',0));
 perform public.fcos_assert_access_administrator(p_actor_id);
 select email into actor_email from public.user_profiles where id=p_actor_id;
 select * into l from public.fcos_external_identity_links where id=p_identity_id for update;
 if not found or l.provider<>'fcuno' or l.issuer<>'https://fcuno.com' or l.auth_user_id is not null then
   raise exception 'The FC Uno identity is unavailable or already linked.' using errcode='22023';
 end if;
 select * into prior from public.fcos_pending_trader_grants where identity_link_id=l.id for update;
 if not p_assign and prior.identity_link_id is null then return jsonb_build_object('id',l.id,'pendingTrader',false); end if;
 if p_assign then
   select * into g from public.permission_groups where id='operations' and is_system and not is_legacy for update;
   if not found or not l.source_active or not l.use_fcos or not l.email_verified or coalesce(btrim(l.email),'')='' or
      exists(select 1 from public.user_profiles u where lower(u.email)=lower(l.email)) or
      exists(select 1 from public.fcos_external_identity_links o where o.id<>l.id and lower(o.email)=lower(l.email) and o.source_active) then
     raise exception 'The identity or Trader group needs review before assignment.' using errcode='23514';
   end if;
   if prior.identity_link_id is not null and lower(prior.email)=lower(l.email)
      and prior.identity_revision=l.revision and prior.group_permissions=g.permissions and prior.group_capabilities=g.capabilities then
      return jsonb_build_object('id',l.id,'pendingTrader',true);
   end if;
   insert into public.fcos_pending_trader_grants(identity_link_id,email,identity_revision,group_permissions,group_capabilities,assigned_by)
   values(l.id,l.email,l.revision,g.permissions,g.capabilities,p_actor_id)
   on conflict(identity_link_id) do update set email=excluded.email,identity_revision=excluded.identity_revision,
      group_permissions=excluded.group_permissions,group_capabilities=excluded.group_capabilities,assigned_by=excluded.assigned_by,assigned_at=now();
 else
   delete from public.fcos_pending_trader_grants where identity_link_id=l.id;
 end if;
 insert into public.permission_access_events(actor_user_id,actor_email,action,target_id,new_value)
 values(p_actor_id,actor_email,case when p_assign then 'pending_trader_assigned' else 'pending_trader_removed' end,l.id::text,
   jsonb_build_object('email',l.email,'identity_revision',l.revision));
 return jsonb_build_object('id',l.id,'pendingTrader',p_assign);
end $$;

create function public.fcos_consume_pending_trader(p_identity_id uuid,p_auth_user_id uuid,p_session_id uuid)
returns boolean language plpgsql security invoker set search_path='' as $$
declare l public.fcos_external_identity_links%rowtype; grant_row public.fcos_pending_trader_grants%rowtype;
begin
 perform pg_advisory_xact_lock(hashtextextended('fcos.permission_access',0));
 select * into l from public.fcos_external_identity_links where id=p_identity_id for update;
 select * into grant_row from public.fcos_pending_trader_grants where identity_link_id=p_identity_id for update;
 if not found then return false; end if;
 if l.provider<>'fcuno' or l.issuer<>'https://fcuno.com' or l.auth_user_id is distinct from p_auth_user_id
   or not l.source_active or not l.use_fcos or not l.email_verified or lower(l.email) is distinct from lower(grant_row.email)
   or l.revision<>grant_row.identity_revision
   or not exists(select 1 from public.fcos_external_identity_sessions s where s.session_id=p_session_id
      and s.auth_user_id=p_auth_user_id and s.identity_link_id=l.id and s.identity_revision=l.revision
      and s.credential_revision=l.credential_revision and s.issuer=l.issuer and s.subject=l.subject
      and (l.revoked_before is null or (s.authenticated_at > l.revoked_before and s.provider_issued_at > l.revoked_before)))
   or not exists(select 1 from public.permission_groups where id='operations' and is_system and not is_legacy and permissions=grant_row.group_permissions and capabilities=grant_row.group_capabilities)
   or exists(select 1 from public.user_profiles where id=p_auth_user_id or lower(email)=lower(l.email))
   or exists(select 1 from public.fcos_external_identity_links o where o.id<>l.id and lower(o.email)=lower(l.email) and o.source_active)
 then return false; end if;
 insert into public.user_profiles(id,email,full_name,user_type,active,use_type_defaults)
 values(p_auth_user_id,l.email,coalesce(l.full_name,''),'operations',true,false) on conflict do nothing;
 if not found then return false; end if;
 insert into public.user_permission_groups(user_id,group_id) values(p_auth_user_id,'operations');
 update public.permission_groups set revision=revision+1,updated_at=clock_timestamp() where id='operations';
 insert into public.permission_access_events(actor_user_id,actor_email,action,target_id,new_value)
 values(grant_row.assigned_by,coalesce((select email from public.user_profiles where id=grant_row.assigned_by),''),
   'pending_trader_activated',p_auth_user_id::text,jsonb_build_object('identity_link_id',l.id));
 delete from public.fcos_pending_trader_grants where identity_link_id=l.id;
 return true;
end $$;
revoke all on function public.fcos_pending_trader_reporting_identities(),public.fcos_pending_trader_admin_identities(),public.fcos_set_pending_trader(uuid,uuid,boolean),public.fcos_consume_pending_trader(uuid,uuid,uuid) from public,anon,authenticated;
grant execute on function public.fcos_pending_trader_reporting_identities(),public.fcos_pending_trader_admin_identities(),public.fcos_set_pending_trader(uuid,uuid,boolean),public.fcos_consume_pending_trader(uuid,uuid,uuid) to service_role;
commit;
