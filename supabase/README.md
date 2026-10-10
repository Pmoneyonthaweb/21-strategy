# Supabase mirror of the server migrations

`supabase/migrations/*.sql` are copies of `server/src/db/migrations/*.sql` for the Supabase CLI / dashboard.
The server applies the same files itself on start and records them in `app.schema_migrations`; if you apply one
here instead, also run `insert into app.schema_migrations (name) values ('<file name as in server/src/db/migrations>')`.
