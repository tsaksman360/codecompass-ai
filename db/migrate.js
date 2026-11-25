const fs = require('fs');
const path = require('path');
const { loadDotEnv } = require('../server/config');
const { getPool, closePool } = require('../server/db');

loadDotEnv();

async function main() {
  const pool = getPool();
  await pool.query(`CREATE TABLE IF NOT EXISTS schema_migrations (version VARCHAR(120) NOT NULL PRIMARY KEY, applied_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3)) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`);
  const [appliedRows] = await pool.query('SELECT version FROM schema_migrations ORDER BY version');
  const applied = new Set(appliedRows.map(row => row.version));
  const dir = path.join(__dirname, 'migrations');
  const files = fs.readdirSync(dir).filter(file => file.endsWith('.sql')).sort();
  for (const file of files) {
    const version = file.replace(/\.sql$/, '');
    if (applied.has(version)) continue;
    const sql = fs.readFileSync(path.join(dir, file), 'utf8');
    const connection = await pool.getConnection();
    try {
      await connection.beginTransaction();
      for (const statement of sql.split(/;\s*(?:\r?\n|$)/).map(item => item.trim()).filter(Boolean)) await connection.query(statement);
      await connection.query('INSERT INTO schema_migrations (version) VALUES (?)', [version]);
      await connection.commit();
      console.log(`Applied migration ${version}`);
    } catch (error) {
      await connection.rollback();
      throw error;
    } finally {
      connection.release();
    }
  }
  console.log(`Database ready (${files.length} migration(s), ${files.filter(file => !applied.has(file.replace(/\.sql$/, ''))).length} applied this run).`);
  await closePool();
}

main().catch(async error => { console.error('Migration failed:', error.message); await closePool(); process.exitCode = 1; });
