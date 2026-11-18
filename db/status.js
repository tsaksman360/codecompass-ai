const { loadDotEnv } = require('../server/config');
const { query, databaseUrl, closePool } = require('../server/db');

loadDotEnv();

async function main() {
  if (!databaseUrl()) { console.log(JSON.stringify({ configured: false, message: 'DATABASE_URL is not configured.' })); return; }
  const [rows] = await query('SELECT version, applied_at FROM schema_migrations ORDER BY version');
  console.log(JSON.stringify({ configured: true, migrations: rows }, null, 2));
  await closePool();
}
main().catch(async error => { console.error(error.message); await closePool(); process.exitCode = 1; });
