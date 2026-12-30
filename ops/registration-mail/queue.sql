
create schema if not exists private;
create table public.registration_mail_queue (
 registration_id uuid primary key,
 recipient text not null,
 full_name text not null,
 language text not null,
 registration_number text not null unique,
 qr_token text not null,
 visit_dates text[] not null,
 status text not null default 'queued' check(status in ('queued','sending','retry','sent','review')),
 attempts integer not null default 0,
 next_attempt_at timestamptz not null default now(),
 lease uuid,
 lease_until timestamptz,
 first_attempt_at timestamptz,
 uncertain_since timestamptz,
 provider_message_id text,
 last_error text,
 sent_at timestamptz,
 created_at timestamptz not null default now(),
 updated_at timestamptz not null default now()
);
alter table public.registration_mail_queue enable row level security;
revoke all on public.registration_mail_queue from public,anon,authenticated;
grant select,insert,update on public.registration_mail_queue to service_role;
create index registration_mail_queue_due on public.registration_mail_queue(next_attempt_at,created_at) where status in ('queued','retry','sending');
create table public.registration_mail_control (
 singleton boolean primary key default true check(singleton),
 enabled boolean not null default false,
 token_hash text not null,
 blocked_until timestamptz not null default '-infinity'
);
alter table public.registration_mail_control enable row level security;
revoke all on public.registration_mail_control from public,anon,authenticated;
grant select,update on public.registration_mail_control to service_role;
do $$
declare k text := replace(gen_random_uuid()::text||gen_random_uuid()::text,'-','');
begin
 perform vault.create_secret(k,'registration_mail_worker_token_v1');
 insert into public.registration_mail_control(token_hash) values(encode(extensions.digest(k,'sha256'),'hex'));
end $$;
create function public.registration_mail_authorize(p_token text) returns boolean
language sql stable security invoker set search_path='' as $$
 select coalesce((select token_hash=encode(extensions.digest(p_token,'sha256'),'hex') and enabled from public.registration_mail_control where singleton),false)
$$;
revoke all on function public.registration_mail_authorize(text) from public,anon,authenticated;
grant execute on function public.registration_mail_authorize(text) to service_role;
create function public.registration_mail_claim() returns setof public.registration_mail_queue
language plpgsql security invoker set search_path='' as $$
begin
 update public.registration_mail_queue set status='review',last_error='Delivery uncertain beyond idempotency window',updated_at=now()
 where status in ('sending','retry') and first_attempt_at < now()-interval '23 hours' and (status='sending' or uncertain_since is not null) and (lease_until is null or lease_until<now());
 return query
 with candidate as (
 select q.registration_id from public.registration_mail_queue q
 where q.status in ('queued','retry','sending') and q.next_attempt_at<=now()
 and (q.lease_until is null or q.lease_until<now())
 and exists(select 1 from public.registration_mail_control c where c.singleton and c.enabled and c.blocked_until<=now())
 order by q.next_attempt_at,q.created_at
 for update skip locked limit 1
 )
 update public.registration_mail_queue q set status='sending',attempts=q.attempts+1,
 lease=gen_random_uuid(),lease_until=now()+interval '2 minutes',
 uncertain_since=case when q.status='sending' then coalesce(q.uncertain_since,q.first_attempt_at,now()) else q.uncertain_since end,
 first_attempt_at=coalesce(q.first_attempt_at,now()),updated_at=now()
 from candidate where q.registration_id=candidate.registration_id returning q.*;
end $$;
revoke all on function public.registration_mail_claim() from public,anon,authenticated;
grant execute on function public.registration_mail_claim() to service_role;
create function public.registration_mail_finish(p_id uuid,p_lease uuid,p_outcome text,p_error text,p_provider text,p_next timestamptz,p_block timestamptz) returns boolean
language plpgsql security invoker set search_path='' as $$
declare changed int;
begin
 if p_outcome not in ('sent','retry','uncertain','review') then return false; end if;
 update public.registration_mail_queue set
 status=case when p_outcome='uncertain' then 'retry' else p_outcome end,
 provider_message_id=case when p_outcome='sent' then p_provider else provider_message_id end,
 sent_at=case when p_outcome='sent' then now() else sent_at end,
 last_error=left(p_error,200),
 next_attempt_at=coalesce(p_next,now()),
 uncertain_since=case when p_outcome='uncertain' then coalesce(uncertain_since,first_attempt_at,now()) else uncertain_since end,
 first_attempt_at=case when p_outcome='retry' and uncertain_since is null then null else first_attempt_at end,
 lease=null,lease_until=null,updated_at=now()
 where registration_id=p_id and lease=p_lease and status='sending';
 get diagnostics changed=row_count;
 if changed=1 and p_block is not null then
 update public.registration_mail_control set blocked_until=greatest(blocked_until,p_block) where singleton;
 end if;
 return changed=1;
end $$;
revoke all on function public.registration_mail_finish(uuid,uuid,text,text,text,timestamptz,timestamptz) from public,anon,authenticated;
grant execute on function public.registration_mail_finish(uuid,uuid,text,text,text,timestamptz,timestamptz) to service_role;
create function private.queue_registration_confirmation() returns trigger language plpgsql security definer set search_path='' as $$
begin
 if new.source='public_web' and new.status='active' and exists(select 1 from public.events e where e.id=new.event_id and e.event_code='TYF-TYO-SS27') then
 insert into public.registration_mail_queue(registration_id,recipient,full_name,language,registration_number,qr_token,visit_dates)
 select new.id,v.email::text,v.full_name,v.preferred_language,new.registration_number,new.qr_token::text,new.planned_visit_dates::text[]
 from public.visitors v where v.id=new.visitor_id on conflict(registration_id) do nothing;
 end if; return new;
end $$;
revoke all on function private.queue_registration_confirmation() from public,anon,authenticated;
create trigger queue_registration_confirmation after insert on public.registrations for each row execute function private.queue_registration_confirmation();