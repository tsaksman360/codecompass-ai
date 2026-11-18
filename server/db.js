const mysql = require('mysql2/promise');

let pool;

function databaseUrl() {
  return process.env.DATABASE_URL || process.env.DRIZZLE_DATABASE_URL || '';
}

function getPool() {
  if (pool) return pool;
  const url = databaseUrl();
  if (!url) throw new Error('DATABASE_URL is not configured.');
  pool = mysql.createPool({
    uri: url,
    waitForConnections: true,
    connectionLimit: Number(process.env.DB_POOL_SIZE || 10),
    maxIdle: Number(process.env.DB_POOL_SIZE || 10),
    idleTimeout: 60000,
    enableKeepAlive: true,
    keepAliveInitialDelay: 0
  });
  return pool;
}

async function query(sql, params = []) { return getPool().query(sql, params); }
async function execute(sql, params = []) { return getPool().execute(sql, params); }
async function databaseHealth() { await query('SELECT 1 AS ok'); return { ok: true }; }
async function closePool() { if (pool) { await pool.end(); pool = undefined; } }

module.exports = { databaseUrl, getPool, query, execute, databaseHealth, closePool };
