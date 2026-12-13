import { getMigrations } from "better-auth/db/migration";
import { auth, pool } from "./auth.mjs";

try {
  const { toBeCreated, toBeAdded, runMigrations } = await getMigrations(auth.options);
  await runMigrations();
  console.log(`auth_tables_created=${toBeCreated.length}`);
  console.log(`auth_columns_added=${toBeAdded.length}`);
} finally {
  await pool.end();
}
