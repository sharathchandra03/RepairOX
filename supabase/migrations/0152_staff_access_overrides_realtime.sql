-- 0152: live-apply a person's access changes (the app listens to its own rows).
do $$ begin
  begin
    alter publication supabase_realtime add table public.staff_access_overrides;
  exception when duplicate_object then null;
  end;
end $$;
