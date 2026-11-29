# SQL scripts

- `init.sql` creates schema `choir` from scratch (the first version of the schema). It does nothing when the schema already exists. It is not changed afterwards.
- `migrations/NNN_name.sql` bring a database up to date. Numbered, run in order, each one safe to run again. A new database is created with `init.sql`, then all migrations are run.

Adding a change: add the next `migrations/NNN_name.sql`; do not edit `init.sql`.
Run with sqlcmd or SSMS (GO separates batches).
