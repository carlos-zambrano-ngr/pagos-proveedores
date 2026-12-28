-- Esquema de Pagos Proveedores. Se puede ejecutar varias veces sin borrar datos.
-- Va en un esquema propio para que la API pública de Supabase no lo exponga.
create schema if not exists pagos;

create table if not exists pagos.control (
  id int primary key default 1 check (id = 1),
  version bigint not null default 0,
  actualizado_en timestamptz not null default now(),
  actualizado_por text
);
insert into pagos.control (id) values (1) on conflict do nothing;

create table if not exists pagos.proveedores (
  proveedor_id text primary key,
  ruc text unique deferrable initially deferred,
  razon_social text not null,
  contacto text,
  correo text,
  dias_credito int not null default 30 check (dias_credito >= 0),
  cuenta_bancaria text,
  creado_en timestamptz not null default now(),
  actualizado_en timestamptz not null default now()
);

create table if not exists pagos.areas (
  area_id text primary key,
  nombre text not null,
  responsable text,
  creado_en timestamptz not null default now(),
  actualizado_en timestamptz not null default now()
);

create table if not exists pagos.requerimientos (
  req_id text primary key,
  tipo text not null check (tipo in ('Requerimiento','Proyecto','Incidencia')),
  area_id text not null references pagos.areas deferrable initially deferred,
  proveedor_id text not null references pagos.proveedores deferrable initially deferred,
  iniciativa text not null,
  numero_cotizacion text,
  asunto_correo text,
  fecha_correo date,
  fecha_cotizacion date not null,
  moneda text not null check (moneda in ('PEN','USD')),
  monto numeric(14,2) not null check (monto >= 0),
  forma_pago text not null check (forma_pago in ('Crédito','Por hitos')),
  modo_oc text not null check (modo_oc in ('unica','porhito')),
  imputacion text not null check (imputacion in ('OI','CECO')),
  codigo_imputacion text not null,
  creado_en timestamptz not null default now(),
  actualizado_en timestamptz not null default now()
);

create table if not exists pagos.hitos (
  req_id text not null references pagos.requerimientos on delete cascade,
  numero int not null check (numero > 0),
  descripcion text not null,
  porcentaje numeric(5,2) not null check (porcentaje > 0 and porcentaje <= 100),
  primary key (req_id, numero)
);

create table if not exists pagos.ordenes_compra (
  orden_id text primary key,
  req_id text not null references pagos.requerimientos deferrable initially deferred,
  hito_numero int,
  codigo_sap text unique deferrable initially deferred,
  fecha_envio date,
  estado text generated always as (
    case when codigo_sap is null then 'Pendiente de crear'
         when fecha_envio is null then 'Creada, por enviar'
         else 'Enviada' end) stored,
  creado_en timestamptz not null default now(),
  actualizado_en timestamptz not null default now(),
  foreign key (req_id, hito_numero) references pagos.hitos (req_id, numero) deferrable initially deferred
);

create table if not exists pagos.comentarios (
  orden_id text not null references pagos.ordenes_compra on delete cascade,
  posicion int not null,
  fecha date,
  autor text,
  texto text not null,
  creado_en timestamptz not null default now(),
  primary key (orden_id, posicion)
);

-- Preparada para el registro de facturas; la web todavía no tiene esa pantalla.
create table if not exists pagos.facturas (
  factura_id bigint generated always as identity primary key,
  orden_id text not null references pagos.ordenes_compra,
  numero text not null,
  fecha_emision date not null,
  fecha_vencimiento date,
  moneda text not null check (moneda in ('PEN','USD')),
  importe numeric(14,2) not null check (importe > 0),
  estado text not null default 'Recibida'
    check (estado in ('Recibida','En revisión','Observada','Aprobada','Programada','Pagada')),
  creado_en timestamptz not null default now()
);

create table if not exists pagos.pagos (
  pago_id text primary key,
  orden_id text not null references pagos.ordenes_compra deferrable initially deferred,
  fecha_pago date not null,
  monto numeric(14,2) not null check (monto > 0),
  medio text not null check (medio in ('Transferencia','Cheque','Otro')),
  numero_operacion text not null,
  registrado_por text,
  creado_en timestamptz not null default now()
);

-- Copia completa antes de cada cambio (se guardan las últimas 100).
create table if not exists pagos.respaldos (
  version bigint primary key,
  datos jsonb not null,
  usuario text,
  creado_en timestamptz not null default now()
);

create index if not exists i_req_area on pagos.requerimientos (area_id);
create index if not exists i_req_prov on pagos.requerimientos (proveedor_id);
create index if not exists i_oc_req on pagos.ordenes_compra (req_id);
create index if not exists i_pago_oc on pagos.pagos (orden_id);

alter table pagos.control enable row level security;
alter table pagos.proveedores enable row level security;
alter table pagos.areas enable row level security;
alter table pagos.requerimientos enable row level security;
alter table pagos.hitos enable row level security;
alter table pagos.ordenes_compra enable row level security;
alter table pagos.comentarios enable row level security;
alter table pagos.facturas enable row level security;
alter table pagos.pagos enable row level security;
alter table pagos.respaldos enable row level security;

-- Vista para consultar saldos por orden desde Supabase.
create or replace view pagos.v_saldos with (security_invoker = true) as
select o.orden_id, o.codigo_sap, r.req_id, r.iniciativa, p.razon_social, r.moneda,
       t.total as monto_oc,
       coalesce(g.pagado, 0) as pagado,
       t.total - coalesce(g.pagado, 0) as saldo
from pagos.ordenes_compra o
join pagos.requerimientos r using (req_id)
join pagos.proveedores p using (proveedor_id)
left join pagos.hitos h on h.req_id = o.req_id and h.numero = o.hito_numero
cross join lateral (select round(r.monto * coalesce(h.porcentaje, 100) / 100, 2) as total) t
left join (select orden_id, sum(monto) as pagado from pagos.pagos group by orden_id) g using (orden_id);
