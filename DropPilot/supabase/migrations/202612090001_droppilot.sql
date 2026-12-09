create extension if not exists pgcrypto;

create table if not exists public.workspace_items (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  type text not null check (type in ('products', 'collections', 'inventory', 'launch calendar', 'tasks', 'sales', 'suppliers')),
  data jsonb not null default '{}'::jsonb,
  updated_at timestamptz not null default now()
);

create index if not exists workspace_items_user_type_updated_idx
  on public.workspace_items (user_id, type, updated_at desc);

create or replace function public.touch_workspace_item_updated_at()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.updated_at = now();
  return new;
end;
$$;

create trigger workspace_items_updated_at
  before update on public.workspace_items
  for each row execute function public.touch_workspace_item_updated_at();

alter table public.workspace_items enable row level security;
create policy "Users manage their own workspace items"
  on public.workspace_items for all
  using (auth.uid() = user_id)
  with check (auth.uid() = user_id);

create table if not exists public.subscriptions (
  user_id uuid primary key references auth.users(id) on delete cascade,
  stripe_customer_id text unique,
  stripe_subscription_id text unique,
  plan text not null check (plan in ('FREE', 'PRO', 'PREMIUM')),
  status text not null,
  provider_event_created bigint not null default 0,
  updated_at timestamptz not null default now()
);

alter table public.subscriptions enable row level security;
create policy "Users can view their own subscription"
  on public.subscriptions for select
  using (auth.uid() = user_id);

revoke insert, update, delete on public.subscriptions from anon, authenticated;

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
    where user_id = new.user_id
      and plan in ('PRO', 'PREMIUM')
      and status in ('active', 'trialing')
  ) into has_expanded_catalog;

  if has_expanded_catalog then
    return new;
  end if;

  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(new.user_id::text, 0));
  select count(*) into existing_products
  from public.workspace_items
  where user_id = new.user_id and type = 'products' and id <> new.id;

  if existing_products >= 25 then
    raise exception 'The Free plan supports up to 25 products. Upgrade to Pro to expand your catalog.'
      using errcode = '23514';
  end if;
  return new;
end;
$$;

create trigger workspace_items_free_product_limit
  before insert or update on public.workspace_items
  for each row execute function public.enforce_free_product_limit();

revoke all on function public.enforce_free_product_limit() from public, anon, authenticated;

create or replace function public.sync_stripe_subscription(
  p_user_id uuid,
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
  insert into public.subscriptions (
    user_id, stripe_customer_id, stripe_subscription_id, plan, status,
    provider_event_created, updated_at
  ) values (
    p_user_id, p_customer_id, p_subscription_id, p_plan, p_status,
    p_event_created, now()
  )
  on conflict (user_id) do update set
    stripe_customer_id = excluded.stripe_customer_id,
    stripe_subscription_id = excluded.stripe_subscription_id,
    plan = excluded.plan,
    status = excluded.status,
    provider_event_created = excluded.provider_event_created,
    updated_at = now()
  where excluded.provider_event_created >= public.subscriptions.provider_event_created;
end;
$$;

revoke all on function public.sync_stripe_subscription(uuid, text, text, text, text, bigint) from public, anon, authenticated;
grant execute on function public.sync_stripe_subscription(uuid, text, text, text, text, bigint) to service_role;
