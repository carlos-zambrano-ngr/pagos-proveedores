# Pagos Proveedores

## 1. Supabase
1. Crea un proyecto y guarda la contraseña de la base de datos.
2. Pulsa **Connect** y copia la cadena **Session pooler** (puerto 5432).
3. Reemplaza `[YOUR-PASSWORD]` por tu contraseña. Si tiene símbolos como `@ # / ?`, usa una solo con letras y números.

Las tablas se crean solas al arrancar (esquema `pagos`). También puedes ejecutar `db/schema.sql` en el SQL Editor.

## 2. GitHub
Crea un repositorio **privado** y sube el contenido de esta carpeta (server.js debe quedar en la raíz).

## 3. Render
1. New > Web Service > conecta el repositorio.
2. Runtime: Node. Build: `npm install`. Start: `npm start`.
3. Variables de entorno:
   - `DATABASE_URL`: la cadena de Supabase.
   - `APP_USERS`: usuarios y claves, por ejemplo `ana:UnaClaveLarga123,luis:OtraClave456` (sin comas ni dos puntos dentro de las claves).
4. Deploy. Al abrir la URL se pedirá usuario y clave.

## 4. Pasar tus datos actuales
En la web antigua (mismo navegador donde trabajabas) pulsa **Exportar respaldo**; en la nueva, **Importar**.

## Notas
- Si dos personas graban a la vez, la segunda recibe un aviso y debe recargar; ese último cambio se vuelve a escribir.
- `pagos.respaldos` guarda las últimas 100 versiones.
- `pagos.v_saldos` muestra el saldo de cada orden de compra.
- El plan gratuito de Render se duerme sin uso y la primera carga tarda cerca de un minuto.
- Opcional: `DB_CA` con el certificado de Supabase para verificar la conexión SSL.
