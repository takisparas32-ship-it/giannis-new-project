create table if not exists public.workspaces (
  id uuid primary key default gen_random_uuid(),
  name text not null check (char_length(trim(name)) between 2 and 80),
  owner_id uuid not null unique references auth.users(id) on delete cascade,
  created_at timestamptz not null default now()
);

create table if not exists public.workspace_members (
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  email text not null,
  role text not null check (role in ('owner', 'admin', 'member')),
  created_at timestamptz not null default now(),
  primary key (workspace_id, user_id)
);

create index if not exists workspace_members_user_idx
  on public.workspace_members (user_id, created_at);

create table if not exists public.workspace_invitations (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  workspace_name text not null,
  email text not null,
  role text not null check (role in ('admin', 'member')),
  invited_by uuid not null references auth.users(id) on delete cascade,
  created_at timestamptz not null default now(),
  expires_at timestamptz not null default (now() + interval '7 days'),
  accepted_at timestamptz
);

create unique index if not exists workspace_invitations_pending_email_idx
  on public.workspace_invitations (workspace_id, lower(email))
  where accepted_at is null;

create or replace function public.is_workspace_member(p_workspace_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1 from public.workspace_members
    where workspace_id = p_workspace_id and user_id = auth.uid()
  );
$$;

create or replace function public.can_manage_workspace(p_workspace_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1 from public.workspace_members
    where workspace_id = p_workspace_id
      and user_id = auth.uid()
      and role in ('owner', 'admin')
  );
$$;

revoke all on function public.is_workspace_member(uuid) from public, anon;
revoke all on function public.can_manage_workspace(uuid) from public, anon;
grant execute on function public.is_workspace_member(uuid) to authenticated;
grant execute on function public.can_manage_workspace(uuid) to authenticated;

insert into public.workspaces (name, owner_id)
select coalesce(
  nullif(left(trim(u.raw_user_meta_data ->> 'brand_name'), 80), ''),
  nullif(left(split_part(coalesce(u.email, 'My brand'), '@', 1), 80), ''),
  'My brand'
), u.id
from auth.users u
where not exists (
  select 1 from public.workspace_members m where m.user_id = u.id
)
on conflict (owner_id) do nothing;

insert into public.workspace_members (workspace_id, user_id, email, role)
select w.id, w.owner_id, lower(coalesce(u.email, '')), 'owner'
from public.workspaces w
join auth.users u on u.id = w.owner_id
where not exists (
  select 1 from public.workspace_members m where m.user_id = w.owner_id
)
on conflict (workspace_id, user_id) do nothing;

alter table public.workspace_items add column if not exists workspace_id uuid;
update public.workspace_items i
set workspace_id = m.workspace_id
from public.workspace_members m
where i.workspace_id is null and m.user_id = i.user_id;
alter table public.workspace_items
  alter column workspace_id set not null,
  add constraint workspace_items_workspace_id_fkey
    foreign key (workspace_id) references public.workspaces(id) on delete cascade;
create index if not exists workspace_items_workspace_type_updated_idx
  on public.workspace_items (workspace_id, type, updated_at desc);

alter table public.subscriptions add column if not exists workspace_id uuid;
update public.subscriptions s
set workspace_id = m.workspace_id
from public.workspace_members m
where s.workspace_id is null and m.user_id = s.user_id and m.role = 'owner';
alter table public.subscriptions
  alter column workspace_id set not null,
  add constraint subscriptions_workspace_id_fkey
    foreign key (workspace_id) references public.workspaces(id) on delete cascade;
create unique index if not exists subscriptions_workspace_id_idx
  on public.subscriptions (workspace_id);

drop policy if exists "Users manage their own workspace items" on public.workspace_items;
create policy "Workspace members manage workspace items"
  on public.workspace_items for all
  using (public.is_workspace_member(workspace_id))
  with check (public.is_workspace_member(workspace_id));

drop policy if exists "Users can view their own subscription" on public.subscriptions;
create policy "Workspace members can view their subscription"
  on public.subscriptions for select
  using (public.is_workspace_member(workspace_id));

alter table public.workspaces enable row level security;
alter table public.workspace_members enable row level security;
alter table public.workspace_invitations enable row level security;

create policy "Members can view their workspaces"
  on public.workspaces for select
  using (public.is_workspace_member(id));
create policy "Workspace managers can rename workspaces"
  on public.workspaces for update
  using (public.can_manage_workspace(id))
  with check (public.can_manage_workspace(id));

create policy "Workspace members can view membership"
  on public.workspace_members for select
  using (public.is_workspace_member(workspace_id));
create policy "Managers and invitees can view invitations"
  on public.workspace_invitations for select
  using (
    public.can_manage_workspace(workspace_id)
    or lower(email) = lower(coalesce(auth.jwt() ->> 'email', ''))
  );

grant select on public.workspaces to authenticated;
grant update (name) on public.workspaces to authenticated;
grant select on public.workspace_members, public.workspace_invitations, public.subscriptions to authenticated;
grant select, insert, update, delete on public.workspace_items to authenticated;
revoke insert, update, delete on public.workspace_members, public.workspace_invitations from anon, authenticated;

create or replace function public.bootstrap_auth_workspace()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  invitation public.workspace_invitations%rowtype;
  new_workspace_id uuid;
  brand_name text;
begin
  select * into invitation
  from public.workspace_invitations
  where lower(email) = lower(new.email)
    and accepted_at is null
    and expires_at > now()
  order by created_at desc
  limit 1
  for update;

  if invitation.id is not null then
    insert into public.workspace_members (workspace_id, user_id, email, role)
    values (invitation.workspace_id, new.id, lower(new.email), invitation.role)
    on conflict (workspace_id, user_id) do nothing;
    update public.workspace_invitations set accepted_at = now() where id = invitation.id;
  else
    brand_name := coalesce(
      nullif(left(trim(new.raw_user_meta_data ->> 'brand_name'), 80), ''),
      nullif(left(split_part(coalesce(new.email, 'My brand'), '@', 1), 80), ''),
      'My brand'
    );
    if char_length(trim(brand_name)) < 2 then brand_name := 'My brand'; end if;
    insert into public.workspaces (name, owner_id)
    values (brand_name, new.id)
    returning id into new_workspace_id;
    insert into public.workspace_members (workspace_id, user_id, email, role)
    values (new_workspace_id, new.id, lower(coalesce(new.email, '')), 'owner');
    insert into public.subscriptions (user_id, workspace_id, plan, status)
    values (new.id, new_workspace_id, 'FREE', 'free');
  end if;
  return new;
end;
$$;

drop trigger if exists auth_user_bootstrap_workspace on auth.users;
create trigger auth_user_bootstrap_workspace
  after insert on auth.users
  for each row execute function public.bootstrap_auth_workspace();
revoke all on function public.bootstrap_auth_workspace() from public, anon, authenticated;

create or replace function public.enforce_free_product_limit()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  has_expanded_catalog boolean;
  existing_products bigint;
begin
  if new.type <> 'products' then
    return new;
  end if;

  select exists (
    select 1 from public.subscriptions
    where workspace_id = new.workspace_id
      and plan in ('PRO', 'PREMIUM')
      and status in ('active', 'trialing')
  ) into has_expanded_catalog;

  if has_expanded_catalog then
    return new;
  end if;

  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(new.workspace_id::text, 0));
  select count(*) into existing_products
  from public.workspace_items
  where workspace_id = new.workspace_id and type = 'products' and id <> new.id;

  if existing_products >= 25 then
    raise exception 'The Free plan supports up to 25 products. Upgrade to Pro to expand your catalog.'
      using errcode = '23514';
  end if;
  return new;
end;
$$;

create or replace function public.create_premium_restock_task()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  quantity_value numeric;
  reorder_value numeric;
  premium_enabled boolean;
begin
  if new.type <> 'inventory' or new.workspace_id is null
    or coalesce(new.data ->> 'quantity', '') !~ '^[0-9]+([.][0-9]+)?$'
    or coalesce(new.data ->> 'reorderAt', '') !~ '^[0-9]+([.][0-9]+)?$' then
    return new;
  end if;

  quantity_value := (new.data ->> 'quantity')::numeric;
  reorder_value := (new.data ->> 'reorderAt')::numeric;
  if quantity_value > reorder_value then return new; end if;

  select exists (
    select 1 from public.subscriptions
    where workspace_id = new.workspace_id
      and plan = 'PREMIUM'
      and status in ('active', 'trialing')
  ) into premium_enabled;
  if not premium_enabled then return new; end if;

  perform pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended(new.workspace_id::text || new.id::text, 0)
  );
  if exists (
    select 1 from public.workspace_items
    where workspace_id = new.workspace_id
      and type = 'tasks'
      and data ->> 'sourceInventoryId' = new.id::text
      and data ->> 'status' <> 'Done'
  ) then
    return new;
  end if;

  insert into public.workspace_items (user_id, workspace_id, type, data)
  values (
    new.user_id,
    new.workspace_id,
    'tasks',
    pg_catalog.jsonb_build_object(
      'name', 'Restock · ' || coalesce(nullif(trim(new.data ->> 'name'), ''), 'inventory item'),
      'dueDate', pg_catalog.to_char(current_date, 'YYYY-MM-DD'),
      'owner', 'DropPilot automation',
      'status', 'Planned',
      'sourceInventoryId', new.id::text
    )
  );
  return new;
end;
$$;

drop trigger if exists workspace_items_premium_restock_task on public.workspace_items;
create trigger workspace_items_premium_restock_task
  after insert or update on public.workspace_items
  for each row execute function public.create_premium_restock_task();
revoke all on function public.create_premium_restock_task() from public, anon, authenticated;

create or replace function public.sync_stripe_subscription(
  p_user_id uuid,
  p_workspace_id uuid,
  p_customer_id text,
  p_subscription_id text,
  p_plan text,
  p_status text,
  p_event_created bigint
) returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not exists (
    select 1 from public.workspace_members
    where workspace_id = p_workspace_id and user_id = p_user_id and role = 'owner'
  ) then
    raise exception 'Subscription owner does not match the workspace.';
  end if;

  insert into public.subscriptions (
    user_id, workspace_id, stripe_customer_id, stripe_subscription_id, plan, status,
    provider_event_created, updated_at
  ) values (
    p_user_id, p_workspace_id, p_customer_id, p_subscription_id, p_plan, p_status,
    p_event_created, now()
  )
  on conflict (workspace_id) do update set
    user_id = excluded.user_id,
    stripe_customer_id = excluded.stripe_customer_id,
    stripe_subscription_id = excluded.stripe_subscription_id,
    plan = excluded.plan,
    status = excluded.status,
    provider_event_created = excluded.provider_event_created,
    updated_at = now()
  where excluded.provider_event_created >= public.subscriptions.provider_event_created;
end;
$$;

drop function if exists public.sync_stripe_subscription(uuid, text, text, text, text, bigint);
revoke all on function public.sync_stripe_subscription(uuid, uuid, text, text, text, text, bigint) from public, anon, authenticated;
grant execute on function public.sync_stripe_subscription(uuid, uuid, text, text, text, text, bigint) to service_role;

create or replace function public.accept_workspace_invitation(p_invitation_id uuid)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  invitation public.workspace_invitations%rowtype;
  user_email text;
begin
  select lower(email) into user_email
  from auth.users
  where id = auth.uid() and email_confirmed_at is not null;
  if user_email is null then raise exception 'Confirm your email before accepting an invitation.'; end if;

  select * into invitation
  from public.workspace_invitations
  where id = p_invitation_id
  for update;
  if invitation.id is null or invitation.accepted_at is not null or invitation.expires_at <= now()
    or lower(invitation.email) <> user_email then
    raise exception 'This invitation is invalid, expired, or belongs to another email address.';
  end if;

  insert into public.workspace_members (workspace_id, user_id, email, role)
  values (invitation.workspace_id, auth.uid(), user_email, invitation.role)
  on conflict (workspace_id, user_id) do nothing;
  update public.workspace_invitations set accepted_at = now() where id = invitation.id;
  return invitation.workspace_id;
end;
$$;

create or replace function public.remove_workspace_member(p_workspace_id uuid, p_user_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  actor_role text;
  target_role text;
begin
  select role into actor_role from public.workspace_members
  where workspace_id = p_workspace_id and user_id = auth.uid();
  select role into target_role from public.workspace_members
  where workspace_id = p_workspace_id and user_id = p_user_id;
  if actor_role is null or actor_role not in ('owner', 'admin') or target_role is null then
    raise exception 'You do not have permission to remove this member.';
  end if;
  if target_role = 'owner' or (actor_role = 'admin' and target_role = 'admin') then
    raise exception 'Only the workspace owner can remove an owner or another admin.';
  end if;
  delete from public.workspace_members where workspace_id = p_workspace_id and user_id = p_user_id;
end;
$$;

create or replace function public.cancel_workspace_invitation(p_invitation_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  invitation public.workspace_invitations%rowtype;
begin
  select * into invitation from public.workspace_invitations where id = p_invitation_id;
  if invitation.id is null or not public.can_manage_workspace(invitation.workspace_id) then
    raise exception 'You do not have permission to cancel this invitation.';
  end if;
  delete from public.workspace_invitations where id = p_invitation_id and accepted_at is null;
end;
$$;

revoke all on function public.accept_workspace_invitation(uuid) from public, anon;
revoke all on function public.remove_workspace_member(uuid, uuid) from public, anon;
revoke all on function public.cancel_workspace_invitation(uuid) from public, anon;
grant execute on function public.accept_workspace_invitation(uuid) to authenticated;
grant execute on function public.remove_workspace_member(uuid, uuid) to authenticated;
grant execute on function public.cancel_workspace_invitation(uuid) to authenticated;
