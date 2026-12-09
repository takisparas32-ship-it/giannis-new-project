create or replace function public.enforce_paid_workspace_item_types()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.type in ('collections', 'tasks', 'sales', 'suppliers')
    and not exists (
      select 1
      from public.subscriptions
      where workspace_id = new.workspace_id
        and plan in ('PRO', 'PREMIUM')
        and status in ('active', 'trialing')
    ) then
    raise exception 'Collections, tasks, sales, and suppliers require an active Pro or Premium subscription.'
      using errcode = '23514';
  end if;

  return new;
end;
$$;

drop trigger if exists workspace_items_paid_feature_access on public.workspace_items;
create trigger workspace_items_paid_feature_access
  before insert or update on public.workspace_items
  for each row execute function public.enforce_paid_workspace_item_types();

revoke all on function public.enforce_paid_workspace_item_types() from public, anon, authenticated;
