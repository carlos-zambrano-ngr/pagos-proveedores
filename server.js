import express from 'express';
import pg from 'pg';
import { readFileSync } from 'node:fs';
import { createHash, timingSafeEqual } from 'node:crypto';
import { leer, guardar } from './store.js';

const { DATABASE_URL, APP_USERS, DB_CA, PORT = 3000 } = process.env;
if (!DATABASE_URL || !APP_USERS) {
  console.error('Faltan las variables DATABASE_URL y APP_USERS');
  process.exit(1);
}
// APP_USERS="ana:clave-larga,luis:otra-clave"
const usuarios = APP_USERS.split(',').map(s => s.trim()).filter(Boolean);
const hash = s => createHash('sha256').update(s).digest();

const pool = new pg.Pool({
  connectionString: DATABASE_URL,
  max: 5,
  ssl: DB_CA ? { ca: DB_CA } : { rejectUnauthorized: false },
});
pool.on('error', e => console.error(e.message));

async function transaccion(fn, modo = '') {
  const c = await pool.connect();
  try {
    await c.query('begin ' + modo);
    const r = await fn(c);
    await c.query('commit');
    return r;
  } catch (e) {
    await c.query('rollback').catch(() => {});
    throw e;
  } finally {
    c.release();
  }
}

const app = express();
app.get('/salud', (req, res) => res.send('ok'));
app.use((req, res, next) => {
  const dado = Buffer.from((req.headers.authorization || '').replace(/^Basic /, ''), 'base64').toString();
  if (usuarios.some(u => timingSafeEqual(hash(u), hash(dado)))) {
    req.usuario = dado.split(':')[0];
    return next();
  }
  res.set('WWW-Authenticate', 'Basic realm="Pagos Proveedores", charset="UTF-8"').status(401).send('Acceso restringido');
});
app.use(express.json({ limit: '5mb' }));

app.get('/api/datos', async (req, res) => {
  res.set('Cache-Control', 'no-store').json(await transaccion(leer, 'isolation level repeatable read'));
});

app.put('/api/datos', async (req, res) => {
  const { db, version } = req.body || {};
  if (!db || !['provs', 'areas', 'reqs', 'ocs', 'pagos'].every(k => Array.isArray(db[k])))
    return res.status(400).json({ error: 'Datos incompletos' });
  const nueva = await transaccion(c => guardar(c, db, version, req.usuario));
  if (nueva === null) return res.status(409).json({ error: 'Otra persona guardó cambios antes' });
  res.json({ version: nueva });
});

app.use(express.static('public'));
app.use((e, req, res, next) => {
  console.error(e.message);
  const dato = /^(22|23)/.test(e.code || '');
  res.status(dato ? 422 : 500).json({ error: dato ? e.message : 'Error del servidor' });
});

await pool.query(readFileSync(new URL('./db/schema.sql', import.meta.url), 'utf8'));
app.listen(PORT, () => console.log('Escuchando en ' + PORT));
