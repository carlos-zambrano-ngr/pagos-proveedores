// Convierte entre los datos de la web y las tablas. `c` es una conexión con query().
const filas = async (c, sql, p) => (await c.query(sql, p)).rows;

export async function leer(c) {
  const [{ version }] = await filas(c, 'select version from pagos.control');
  const provs = await filas(c, `select proveedor_id id, coalesce(ruc,'') ruc, razon_social nom,
    coalesce(contacto,'') con, coalesce(correo,'') cor, dias_credito dias, coalesce(cuenta_bancaria,'') cta
    from pagos.proveedores order by proveedor_id`);
  const areas = await filas(c, `select area_id id, nombre nom, coalesce(responsable,'') res
    from pagos.areas order by area_id`);
  const reqs = await filas(c, `select req_id id, tipo, area_id area, iniciativa ini, proveedor_id prov,
    coalesce(numero_cotizacion,'') cot, coalesce(asunto_correo,'') correo,
    coalesce(fecha_correo::text,'') fcorreo, fecha_cotizacion::text fecha, moneda mon, monto::float8 monto,
    forma_pago forma, modo_oc modo, imputacion imp, codigo_imputacion cod
    from pagos.requerimientos order by req_id`);
  const hitos = await filas(c, `select req_id, descripcion d, porcentaje::float8 p
    from pagos.hitos order by req_id, numero`);
  for (const r of reqs) r.lista = hitos.filter(h => h.req_id === r.id).map(({ d, p }) => ({ d, p }));
  const ocs = await filas(c, `select orden_id id, req_id req, hito_numero - 1 hito,
    coalesce(codigo_sap,'') sap, coalesce(fecha_envio::text,'') envio
    from pagos.ordenes_compra order by creado_en, orden_id`);
  const com = await filas(c, `select orden_id, texto, to_char(fecha,'FMDD/FMMM/YYYY') f
    from pagos.comentarios order by orden_id, posicion`);
  for (const o of ocs) o.com = com.filter(x => x.orden_id === o.id).map(x => x.f ? `${x.f}: ${x.texto}` : x.texto);
  const pagos = await filas(c, `select pago_id id, orden_id oc, fecha_pago::text fecha, monto::float8 monto,
    medio, numero_operacion op from pagos.pagos order by creado_en, pago_id`);
  return { version: Number(version), db: { provs, areas, reqs, ocs, pagos } };
}

// Inserta o actualiza las filas recibidas y borra las que ya no están.
async function sincronizar(c, tabla, claves, datos) {
  const json = JSON.stringify(datos);
  const cols = datos.length ? Object.keys(datos[0]) : claves;
  const origen = `jsonb_populate_recordset(null::pagos.${tabla}, $1::jsonb)`;
  await c.query(`delete from pagos.${tabla} t where not exists (select 1 from ${origen} n
    where ${claves.map(k => `n.${k} = t.${k}`).join(' and ')})`, [json]);
  if (!datos.length) return;
  const resto = cols.filter(k => !claves.includes(k));
  const marca = ['proveedores', 'areas', 'requerimientos', 'ordenes_compra'].includes(tabla);
  await c.query(`insert into pagos.${tabla} as t (${cols}) select ${cols} from ${origen}
    on conflict (${claves}) do update set ${resto.map(k => `${k} = excluded.${k}`)}
    ${marca ? ', actualizado_en = now()' : ''}
    where (${resto.map(k => 't.' + k)}) is distinct from (${resto.map(k => 'excluded.' + k)})`, [json]);
}

const vacio = v => (v === '' || v === undefined ? null : v);

// Debe llamarse dentro de una transacción.
export async function guardar(c, db, version, usuario) {
  const [actual] = await filas(c, 'select version from pagos.control where id = 1 for update');
  if (Number(actual.version) !== version) return null; // otra persona guardó antes

  await c.query(`insert into pagos.respaldos (version, datos, usuario) values ($1, $2, $3)`,
    [version, JSON.stringify((await leer(c)).db), usuario]);
  await c.query('delete from pagos.respaldos where version <= $1', [version - 100]);

  // Los comentarios se reescriben, conservando quién y cuándo los creó.
  const previos = await filas(c, `select orden_id, fecha::text fecha, texto, autor,
    creado_en::text creado_en from pagos.comentarios`);
  const clave = (o, f, t) => JSON.stringify([o, f, t]);
  const mapa = new Map(previos.map(x => [clave(x.orden_id, x.fecha, x.texto), x]));
  const comentarios = db.ocs.flatMap(o => (o.com || []).map((s, i) => {
    const m = /^(\d{1,2})\/(\d{1,2})\/(\d{4}): ([\s\S]*)$/.exec(s);
    const fecha = m ? `${m[3]}-${m[2].padStart(2, '0')}-${m[1].padStart(2, '0')}` : null;
    const texto = m ? m[4] : s;
    const p = mapa.get(clave(o.id, fecha, texto));
    return { orden_id: o.id, posicion: i, fecha, texto,
      autor: p ? p.autor : usuario, creado_en: p ? p.creado_en : new Date().toISOString() };
  }));

  // El orden respeta las dependencias entre tablas al borrar.
  await c.query('delete from pagos.comentarios');
  const previosPagos = await filas(c, 'select pago_id, registrado_por from pagos.pagos');
  const quien = new Map(previosPagos.map(x => [x.pago_id, x.registrado_por]));
  await sincronizar(c, 'proveedores', ['proveedor_id'], db.provs.map(p => ({
    proveedor_id: p.id, ruc: vacio(p.ruc), razon_social: p.nom, contacto: vacio(p.con),
    correo: vacio(p.cor), dias_credito: Number(p.dias) || 0, cuenta_bancaria: vacio(p.cta) })));
  await sincronizar(c, 'areas', ['area_id'], db.areas.map(a => ({
    area_id: a.id, nombre: a.nom, responsable: vacio(a.res) })));
  await sincronizar(c, 'requerimientos', ['req_id'], db.reqs.map(r => ({
    req_id: r.id, tipo: r.tipo, area_id: r.area, proveedor_id: r.prov, iniciativa: r.ini,
    numero_cotizacion: vacio(r.cot), asunto_correo: vacio(r.correo), fecha_correo: vacio(r.fcorreo),
    fecha_cotizacion: r.fecha, moneda: r.mon, monto: r.monto, forma_pago: r.forma,
    modo_oc: r.modo, imputacion: r.imp, codigo_imputacion: r.cod })));
  await sincronizar(c, 'hitos', ['req_id', 'numero'], db.reqs.flatMap(r => (r.lista || []).map((h, i) => ({
    req_id: r.id, numero: i + 1, descripcion: h.d, porcentaje: h.p }))));
  await sincronizar(c, 'ordenes_compra', ['orden_id'], db.ocs.map(o => ({
    orden_id: o.id, req_id: o.req, hito_numero: o.hito == null ? null : o.hito + 1,
    codigo_sap: vacio(o.sap), fecha_envio: vacio(o.envio) })));
  await sincronizar(c, 'pagos', ['pago_id'], db.pagos.map(g => ({
    pago_id: g.id, orden_id: g.oc, fecha_pago: g.fecha, monto: g.monto, medio: g.medio,
    numero_operacion: g.op, registrado_por: quien.has(g.id) ? quien.get(g.id) : usuario })));
  if (comentarios.length) await c.query(`insert into pagos.comentarios
    (orden_id, posicion, fecha, autor, texto, creado_en)
    select orden_id, posicion, fecha, autor, texto, creado_en
    from jsonb_populate_recordset(null::pagos.comentarios, $1::jsonb)`, [JSON.stringify(comentarios)]);

  await c.query(`update pagos.control set version = version + 1, actualizado_en = now(),
    actualizado_por = $1 where id = 1`, [usuario]);
  return version + 1;
}
