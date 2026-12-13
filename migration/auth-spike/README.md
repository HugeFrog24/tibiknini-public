# Better Auth user import proof

This is an isolated migration proof, not a live authentication route. Use a
clone of a restored database. Nothing in the current frontend or Nginx points
to these tables.

`setup.mjs` creates Better Auth's user, account, session, and verification
tables. `spike.mjs` imports Django users, stores their existing UUID as the
Better Auth user ID, and adds `auth_legacy_user_map` to link that ID to the
integer Django ID used by posts and other foreign keys. It creates a
`credential` account with the existing Django PBKDF2 hash for active users
who are not required to change their password. Imports are transactional and
can be rerun without duplicating mapped users.

The password verifier accepts Django `pbkdf2_sha256` hashes and delegates new
hashes to Better Auth's own hash and verify functions. The username plugin
uses the legacy validator and normalization rules. All imported users start
with `emailVerified=false` because the Django backup does not prove email
verification.

Run with Node 24 or newer, PostgreSQL connection variables (`PGHOST`,
`PGPORT`, `PGDATABASE`, `PGUSER`, `PGPASSWORD`), and a disposable
`BETTER_AUTH_SECRET` for this clone:

```sh
npm ci
node setup.mjs
node spike.mjs
```

For an end-to-end proof, create a **disposable** Django user in the clone and
set `MIGRATION_TEST_USERNAME` and `MIGRATION_TEST_PASSWORD` before running
`spike.mjs`. The script checks successful sign-in, session retrieval, and
wrong-password rejection through Better Auth's HTTP handler. It prints no
password, session token, or archived user identity.

The rehearsal imported three archived users and one disposable fixture. A
second run imported zero users and zero accounts. The fixture passed those
three auth checks; `npm audit --audit-level=moderate` reported zero advisories.
`npm test` also checks correct and incorrect passwords against a newly created
Better Auth hash.
This does not yet migrate Django sessions, password
reset delivery, email verification, staff permissions, or protected Django
API authorization. Those must be designed and tested before switching the
public login route.
