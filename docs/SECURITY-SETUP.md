# Security setup — actions only the owner can take

Two issues in the old build need owner action in external consoles.
The code side is fixed in this repo; the steps below finish the job.

## 1. Rotate the Gemini API key (urgent)

The old build inlined `GEMINI_API_KEY`/`API_KEY` into the public client
bundle via Vite `define`, and the GitHub Pages workflow passed the secret
into that build. Treat that key as leaked: anyone who downloaded the
bundle could extract and use it against your quota/billing.

1. In Google AI Studio / Google Cloud Console, create a **new** Gemini
   API key. Restrict it to the Generative Language API.
2. Set the new key as `GEMINI_API_KEY` in the **server** environment only
   (the Node host running `npm start` / `server.cjs`). Never put it in a
   client build, a `VITE_*` variable, or GitHub Pages.
3. Deploy, confirm the advisor answers (check `GET /api/health` shows
   `advisorConfigured: true` — it never reveals the key).
4. **Delete/disable the old key** and review usage/billing for abuse.

The browser now calls `POST /api/advisor`; only the server talks to
Gemini, sending the key in the `x-goog-api-key` header.

## 2. Lock down Supabase `user_profiles` (urgent)

Cloud sync previously identified users by email alone, with no sign-in.
For that to work, the public anon role must be able to read/upsert/delete
rows by email — meaning anyone who knows an email could read, overwrite
or delete that wallet/chat. The anon key in the client is publishable by
design; row-level security (RLS) is what must protect the data.

Sync is now disabled in the client (`CLOUD_SYNC_ENABLED = false` in
`types.ts`, re-exported by `services/dbService.ts`), but that does not
close the database side.
In the Supabase dashboard SQL editor, immediately deny anon access:

```sql
alter table public.user_profiles enable row level security;
revoke all on table public.user_profiles from anon;
-- With RLS enabled and no anon policies, the public key can no longer
-- read or write this table.
```

Note: once anon is revoked, the in-app "Reset App" cloud-delete for
previously synced data will fail gracefully (it warns the user) — delete
leftover rows yourself in the dashboard if needed.

### Re-enabling sync safely later

1. Add Supabase Auth sign-in (e.g. email OTP) in the client.
2. Add a `user_id uuid` column referencing `auth.users`, key rows by it
   instead of email.
3. Grant only `authenticated`, with one RLS policy per operation:

```sql
grant select, insert, update, delete on table public.user_profiles to authenticated;

create policy "users read own profile" on public.user_profiles
  for select to authenticated using ((select auth.uid()) = user_id);
create policy "users insert own profile" on public.user_profiles
  for insert to authenticated with check ((select auth.uid()) = user_id);
create policy "users update own profile" on public.user_profiles
  for update to authenticated
  using ((select auth.uid()) = user_id)
  with check ((select auth.uid()) = user_id);
create policy "users delete own profile" on public.user_profiles
  for delete to authenticated using ((select auth.uid()) = user_id);
```

4. Test as a second user and as a logged-out visitor, then set
   `CLOUD_SYNC_ENABLED = true`.

## Build / deploy notes

- `npm run build` now really builds the client into `dist/` (it used to
  be a stub `echo done`, so the committed `dist/` could not be rebuilt).
- `npm run build:server` bundles `server_src.cjs` into `server.cjs`
  (the file `npm start` runs). Edit `server_src.cjs`, not the bundle.
- The advisor needs the Node server host. GitHub Pages is static and
  cannot run `/api/advisor`.
