
create extension if not exists pg_net with schema extensions;
create extension if not exists pg_cron;
create function private.kick_registration_mail_worker() returns void language plpgsql security invoker set search_path='' as $$
begin
 if not exists(select 1 from public.registration_mail_control where singleton and enabled and blocked_until<=now()) then return; end if;
 if not exists(select 1 from public.registration_mail_queue where status in ('queued','retry','sending') and next_attempt_at<=now() and (lease_until is null or lease_until<now())) then return; end if;
 perform net.http_post(url:='https://caqunqdxqaeedzbtytnj.supabase.co/functions/v1/registration-mail-worker',
 headers:=jsonb_build_object('Content-Type','application/json','x-registration-worker-token',(select decrypted_secret from vault.decrypted_secrets where name='registration_mail_worker_token_v1')),
 body:='{}'::jsonb,timeout_milliseconds:=60000);
end $$;
revoke all on function private.kick_registration_mail_worker() from public,anon,authenticated;
create function private.kick_registration_mail_after_insert() returns trigger language plpgsql security definer set search_path='' as $$
begin
 begin perform private.kick_registration_mail_worker(); exception when others then raise warning 'Registration mail wakeup failed; cron will retry'; end;
 return new;
end $$;
revoke all on function private.kick_registration_mail_after_insert() from public,anon,authenticated;
create trigger kick_registration_mail_after_insert after insert on public.registration_mail_queue for each row execute function private.kick_registration_mail_after_insert();
select cron.schedule('registration-mail-retry-v1','*/5 * * * *','select private.kick_registration_mail_worker()');