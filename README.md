# Bot de obra – Apto 202 Los Andes

Bot de Telegram para la remodelación del apto 202 (Calle 57 # 23-129, Los Andes, Barranquilla). Los datos viven en un
Google Sheet, las fotos en Google Drive y el bot corre en Supabase Edge Functions.

```
Telegram (grupo con temas + privado de Carlos)
   │  webhook (secret_token)
   ▼
Edge Function "telegram" ──► enrutador ──► agente (/estado, fotos ANTES, …)
   │                                          │
   ▼                                          ▼
Postgres (solo estado técnico)      Google Sheet (datos) + Google Drive (fotos)
```

## Estado por fases

| Fase                   | Qué incluye                                                                                                     | Estado |
| ---------------------- | --------------------------------------------------------------------------------------------------------------- | ------ |
| 1. Base                | Hoja desde `semillas/`, OAuth de Drive, webhook, `/estado` y recepción de fotos ANTES de Carlos con el catálogo | Lista  |
| 2. Validación de la IA | Facturas reales y nota de voz contra Gemini                                                                     | Lista  |
| 3. MVP                 | Enrutador, reporte diario por notas con tareas terminadas y avance, gastos con caja menor y reintentos          | Lista  |
| 4. Antes y después     | DESPUÉS, validación, `/pendientes`, ANTES por imprevisto, «Otro nombre», pares en el reporte                    | Lista  |
| 5. Pagos y consultas   | Pagos, hitos, reposición de caja menor, preguntas libres                                                        | Lista  |
| 6. Programados         | Avisos del lunes, diarios y cierre del sábado                                                                   | Lista  |
| Tablero                | Página con avance y cronograma, dinero, compras y fotos; un enlace para cada uno (`/tablero`)                   | Lista  |

## Estructura

```
semillas/                 CSV de cada pestaña, catálogo fotos_antes.json, facturas_esperadas.csv
apps-script/              correo.gs (/correo) y tablero.gs (muestra el tablero): van en tu cuenta de Google
scripts/                  Scripts locales: ids de Telegram, crear la hoja, OAuth de Drive, webhook, validar la IA
supabase/migrations/      Tablas técnicas (updates, sesiones, álbumes, reintentos, errores)
supabase/functions/
  _shared/                Clientes de Telegram, Sheets, Drive, Gemini y Postgres; extractores; reglas de la obra
  telegram/               Webhook, enrutador y agentes
  programado/             Avisos programados (los llama pg_cron)
  tablero/                Página de la obra: datos, HTML y fotos con enlace firmado
tests/                    deno test
```

## Configuración paso a paso

Todo se corre desde la carpeta del repo en tu PC. Los secretos van solo en `.env.local` (está en `.gitignore`) y en
`supabase secrets set`. Nunca en el código ni en el chat.

Algunos scripts escriben en `.env.local` (`secreto`, `cuenta-servicio`, `oauth-drive`). **Cierra el Bloc de notas antes
de correrlos**: si lo guardas después, escribe su copia vieja encima. `deno task revisar` muestra qué valores están
llenos sin mostrarlos.

### 0. Herramientas

1. Instala Deno. En PowerShell: `irm https://deno.land/install.ps1 | iex`
2. Instala Node.js LTS (para `npx supabase`).
3. Clona el repo y entra a la rama de la fase:
   ```
   git clone https://github.com/carlos1208/bot-obra-los-andes
   cd bot-obra-los-andes
   git checkout fase-1-base
   copy .env.example .env.local
   ```
4. Genera el secreto del webhook (lo guarda en `.env.local` sin mostrarlo): `deno task secreto`

### 1. Bot de Telegram

1. En Telegram abre **@BotFather** → `/newbot` → nombre «Obra Los Andes» y un usuario que termine en `bot`.
2. Copia el token en `TELEGRAM_BOT_TOKEN` de `.env.local`.
3. **Antes de agregarlo al grupo:** `/setprivacy` → elige el bot → **Disable**. Si no, el bot no recibe las fotos ni los
   mensajes normales del grupo.

### 2. Grupo con temas

1. Crea el grupo «Obra Los Andes» con tu hermano.
2. Ajustes del grupo → activa **Temas**. Telegram lo convierte en supergrupo.
3. Crea los temas `Reportes`, `Antes y después` y `Gastos` (con esos nombres).
4. Agrega el bot y hazlo **administrador**.

### 3. Ids de Telegram

1. Tú y tu hermano escriben cualquier cosa en cada uno de los tres temas.
2. Tú le escribes `/start` al bot por privado.
3. Corre `deno task ids` y copia los valores en `.env.local`: `CARLOS_TG_ID`, `HERMANO_TG_ID`, `GROUP_CHAT_ID`,
   `TOPIC_REPORTES_ID`, `TOPIC_FOTOS_ID`, `TOPIC_GASTOS_ID`.
4. Si tu hermano todavía no está en el grupo, deja `HERMANO_TG_ID` vacío: el bot funciona solo para ti. Cuando entre,
   corre `deno task ids --borrar-webhook`, escribe en un tema, `deno task ids` y vuelve a activar con
   `deno task webhook`.

### 4. Google Cloud: cuenta de servicio para la hoja

1. En <https://console.cloud.google.com> crea el proyecto «obra-los-andes».
2. APIs y servicios → Biblioteca → habilita **Google Sheets API** y **Google Drive API**.
3. IAM → Cuentas de servicio → Crear. Nombre «bot-hoja». Sin roles.
4. En la cuenta → Claves → Agregar clave → JSON. Se descarga un archivo `.json`.
5. Corre `deno task cuenta-servicio "C:\ruta\al\archivo.json"`. Guarda `GOOGLE_SA_EMAIL` y `GOOGLE_SA_PRIVATE_KEY` en
   `.env.local` y muestra el correo con el que vas a compartir la hoja.
6. Borra el JSON descargado.

### 5. La hoja

1. Crea una hoja de cálculo vacía en tu Drive, por ejemplo «Obra Los Andes – datos».
2. Compártela con el correo de la cuenta de servicio como **Editor**.
3. Copia el id de la URL (`/spreadsheets/d/<ESTE>/edit`) en `SHEET_ID`.
4. Corre `deno task crear-hoja`. Crea las pestañas, congela la fila 1, da formato de pesos y fechas, y agrega las
   fórmulas de `Presupuesto` (`gastado`, `saldo`) y de `Hitos` (`valor_a_pagar`). Deja la hoja en español de Colombia y
   en hora de Bogotá.

### 6. Google Drive con tu cuenta (OAuth)

Las cuentas de servicio no tienen cuota en el «Mi unidad» de un Gmail personal. Por eso Drive usa tu cuenta, con el
permiso mínimo `drive.file`: el bot solo ve lo que él mismo crea.

1. En la consola de Google Cloud → **Google Auth Platform**:
   - Marca: nombre «Bot obra Los Andes» y tu correo.
   - Público: **Externo**. Luego **Publicar app** para dejarla **En producción**. En «Prueba», el refresh token vence a
     los 7 días. **Si Google pide verificación, para y avísame antes de seguir.**
   - Clientes → Crear cliente → tipo **App de escritorio**.
2. Copia el id y el secreto del cliente en `GOOGLE_OAUTH_CLIENT_ID` y `GOOGLE_OAUTH_CLIENT_SECRET`.
3. Corre `deno task oauth-drive`. Se abre el navegador. Entra con tu Gmail y acepta. Si sale «Google no verificó esta
   app», toca _Configuración avanzada_ → _Ir a …_.
4. El script guarda `GOOGLE_OAUTH_REFRESH_TOKEN` y `DRIVE_ROOT_FOLDER_ID` en `.env.local` y crea `Obra Los Andes/` con
   `Antes y después/`, `Facturas/` y `Notas de voz/`.

### 7. Supabase

1. En <https://supabase.com/dashboard> crea el proyecto «bot-obra-los-andes» en el plan gratuito (región `us-east-1`).
   Copia el _project ref_ (el id de la URL) en `PROJECT_REF`.
2. En la terminal:
   ```
   npx supabase login
   npx supabase link --project-ref <PROJECT_REF>
   npx supabase db push
   deno task secretos
   npx supabase functions deploy telegram --use-api
   ```
   `--use-api` empaqueta en Supabase y no necesita Docker.

### 8. Webhook

`deno task webhook` activa el webhook con `secret_token`, deja solo `message` y `callback_query` y registra los comandos
`/reporte`, `/gasto`, `/estado` y `/antes`.

### 9. Gemini (fase 2)

1. En <https://aistudio.google.com> entra con tu Gmail y acepta los términos.
2. Como ya tienes el proyecto «obra-los-andes» en Google Cloud, AI Studio no crea uno solo: menú izquierdo → Dashboard →
   **Projects** → **Import projects** → elige «obra-los-andes» → **Import**.
3. Dashboard → **API Keys** → **Create API key** en ese proyecto. No actives facturación: sin ella la clave queda en el
   nivel gratuito.
4. Copia la clave en `GEMINI_API_KEY` de `.env.local` y corre `deno task secretos`.

### Prueba de la fase 1

- `/estado` en el tema Reportes → semana de obra y tareas de hoy, **sin dinero**.
- `/estado` en tu privado → lo mismo más el disponible de los 12 M.
- Cambia en la hoja las fechas de una tarea para que caiga hoy y repite `/estado`: debe salir de una vez.
- `/antes` en el tema «Antes y después» → elige F01 → manda 1 a 3 fotos → «Listo». Revisa en Drive
  `Obra Los Andes/Antes y después/F01 …/ANTES AAAA-MM-DD (1).jpg`.

### Prueba de la fase 2

Necesitas la foto de una factura impresa (tomada con el celular) y una nota de voz de Telegram en `.ogg` (en Telegram
Desktop o en <https://web.telegram.org>: clic derecho sobre la nota → Guardar como / Descargar).

```
deno task validar-ia --facturas "C:\Users\Carlos\Documents\Documentos personales\Los Andes\05 Facturas y pagos\Facturas" --foto "C:\ruta\factura1.jpg" --foto "C:\ruta\factura2.jpg" --voz "C:\ruta\nota.ogg"
```

- Lee los capítulos de `Presupuesto` en la hoja y pasa a Gemini las 4 facturas PDF y las fotos (`--foto` se puede
  repetir).
- Compara número, fecha y total con `semillas/facturas_esperadas.csv`. El número se compara sin espacios ni guiones.
- Lista los productos de cada factura (cantidad, nombre y valor de la línea) y dice si suman el total.
- Si el modelo principal falla en alguna de las 4, repite con el de respaldo y dice cuál quedó.
- Transcribe y resume la nota de voz (`audio/ogg`) con el modelo que quedó.
- **Criterio:** número, fecha y total exactos en las 4 facturas PDF. Las fotos que no están en el CSV y la nota de voz
  se revisan a ojo.

### Prueba de la fase 3

Antes: `git pull`, `deno task test`, `deno task crear-hoja --reemplazar Reportes,Notas` (pone los encabezados nuevos de
`Reportes` y borra las filas de prueba de las dos pestañas), `npx supabase functions deploy telegram --use-api` y
`deno task webhook` (registra `/reporte` y `/gasto` en el menú). Mientras tu hermano no esté, haz todo tú.

**Reporte del día** (tema Reportes):

1. Manda notas de voz o textos con lo que se hizo. A cada una el bot responde «¿Quisiste decir esto?» con un resumen:
   - «Sí»: la nota queda en `Notas` y sale el resumen del día con todas las notas y el botón «Cerrar el reporte».
   - «No»: pide una aclaración en texto u otro audio y vuelve a preguntar. «Descartar la nota» no guarda nada.
   - Una nota que llega antes de responder espera su turno.
2. «Cerrar el reporte»: llega la lista numerada de todas las tareas pendientes, por sección (⏰ = atrasada). Responde
   con los números de las terminadas separados por guion (`2-5`; los espacios no importan) o toca «Ninguna». El bot
   confirma cuáles entendió.
3. Si hay algo esperado hoy, marca «Llegó» o «No llegó» (con «No llegó» te llega el aviso por privado en el momento).
4. Vista previa: resumen del día, quién terminó qué, avance de la obra y de la sección contra el cronograma (con el
   desvío), lo que sigue, compras, caja menor y lo esperado. «Corregir tareas», «Corregir lo esperado» y «Agregar
   compra» llevan al paso y vuelven aquí.
5. «Sí, guardar»: fila en `Reportes`, `estado` en `Tareas`, `llego` en `Esperado` y el resumen por privado. Manda otra
   nota después y toca «Actualizar el reporte»: sigue habiendo una sola fila de hoy, actualizada.

**Gastos** (tema Gastos):

- **Compra por caja menor:** foto de una factura de menos de $100.000 → «Caja menor» → «Corregir campo» en algo → «Sí,
  guardar». Revisa la fila en `Gastos`, la foto en Drive `Facturas/` y el saldo de la caja.
- **Compra por encima del tope:** factura de más de $100.000 con «Caja menor» → debe pasar a «Pagó Carlos» y avisarte
  por privado.
- **Opcional:** un PDF de factura por tu privado y una compra sin factura (máximo $10.000 y una por día).

La sección «Fotos» del reporte sale con «—» hasta la fase 4.

### Prueba de la fase 4

Antes: `git pull`, `deno task test`, `npx supabase functions deploy telegram --use-api` y `deno task webhook` (registra
`/despues` y `/pendientes`).

- **F01 con su ANTES y su DESPUÉS.** El ANTES de F01 ya está en Drive desde la fase 1.
  1. En el tema «Antes y después», `/despues` → F01 (📅 = de tareas de esta semana). El bot manda el ANTES de
     referencia; manda la foto DESPUÉS desde el mismo ángulo.
  2. Te llega por privado el par como álbum, con las tareas, el hito y su criterio, y los botones «Cierre validado», «No
     cuadra, reviso en sitio» y «Pedir otra foto». Prueba «Pedir otra foto» (el pedido sale en el tema con el botón
     «Subir DESPUÉS»), sube otra y luego «No cuadra…».
  3. `/pendientes` por privado: F01 sale en «Revisar en sitio». «Ver F01» → «Cierre validado».
  4. En Drive, `Antes y después/F01 …/` tiene `ANTES … (1).jpg` y `DESPUÉS … (1).jpg`; el estado está en las
     appProperties (no en la hoja).
- **ANTES por imprevisto del hermano:** foto en el tema → «ANTES por imprevisto» → nombre corto → motivo → «Listo». Te
  llega por privado con «Aprobar» y «Rechazar». Al aprobar, Gemini propone las tareas: «Sí» o «Cambiar» y escribes los
  números (`23-27`). Necesita a tu hermano (o, mientras tanto, otra cuenta de Telegram en `HERMANO_TG_ID`).
- **«Otro nombre» (Carlos):** `/antes` → «Otro nombre» → nombre corto → confirma las tareas → foto. Queda como F35, F36…
- **Reporte:** el día que se sube un DESPUÉS, la sección «Fotos» lo nombra («F01 Muro cocina–sala completo: antes y
  después (tareas 02, 09; H1, H2), por validar»). Si marcas terminada una tarea cuyo ANTES no tiene DESPUÉS, avisa.

### Prueba de productos y facturas repetidas

Antes: `git pull`, `deno task test`, `deno task crear-hoja` (crea la pestaña `Productos` con los 38 productos de las 4
facturas reales; no toca las demás) y `npx supabase functions deploy telegram --use-api`.

Opcional: `deno task validar-ia --facturas "…"` lista los productos que lee Gemini de las 4 facturas y dice si suman el
total.

- **Productos:** foto de una factura con varios productos en el tema Gastos. La vista previa los lista uno por línea con
  su valor y avisa si falta un valor o si no suman el total. «Corregir campo» → «Productos»: el bot manda la lista;
  cópiala, corrige y mándala completa (una línea por producto: `2 Cemento gris de 50 kg 64.000`). Al guardar, cada
  producto queda en `Productos` con el número de la factura y el enlace a Drive.
- **Factura repetida:** vuelve a mandar la misma factura. La vista previa avisa «⚠️ Esta factura ya está registrada…»
  con la fecha y quién la registró; «Cancelar» no guarda nada. Si alguien la registra mientras tienes la vista previa
  abierta, el aviso sale al tocar «Sí, guardar» y se guarda solo si vuelves a tocarlo.
- **Compra sin factura:** queda una fila en `Productos` con lo que se compró, sin número de factura.

### Prueba de la fase 5

Antes: `git pull`, `deno task test`, `npx supabase functions deploy telegram --use-api` y `deno task webhook` (registra
`/pago` en el menú). Todo va por el privado con el bot: un texto o una nota de voz lo lee Gemini y decide si es un pago,
una reposición de caja menor o una pregunta.

1. **Pago de 700.000 al albañil:** «le pagué 700 mil al albañil por Nequi» (o `/pago` y luego el mensaje).
   - Vista previa: a quién, concepto, valor, medio, fecha, capítulo y «Cuenta en los 12 M: sí».
   - El pago no se liga a un hito: `Hitos` no se toca al pagar. Desde el 16 dic los hitos son control de avance, sin
     pago: el albañil cobra por semana (350.000; 300.000 la semana con festivo) y no tiene total fijo.
   - Al residente de obra (tu hermano): la vista previa dice «Cuenta en los 12 M: no (salario del residente)», sin
     capítulo, y se guarda con `cuenta_12M = no`.
   - «Corregir campo» cambia cualquier dato (a quién y el capítulo con botones; el valor, la fecha y el resto,
     escritos).
   - «Sí, guardar»: fila en `Pagos`. Responde con lo pagado en total al albañil (o al residente) y el disponible de los
     12 M.
2. **Reposición de caja menor:** «repuse 87.500 de caja menor». La vista previa muestra el efectivo esperado y las
   facturas sin reponer. Al guardar queda en `Pagos` con `a_quien = Caja menor` y `cuenta_12M = no`, y responde con el
   arqueo: efectivo esperado antes de reponer + facturas sin reponer = fondo (100.000). Avisa si lo repuesto no es igual
   a las facturas.
3. **«Marcar H2 cumplido»** (texto exacto, sin Gemini, solo si lo escribes): muestra el criterio del hito; «Cambiar
   fecha» o «Sí, guardar» pone `fecha_cumplido`.
4. **Menú de pagos (`/pago`)**, como el de las facturas. Usa la pestaña `Trabajadores` (nombre, capitulo, cuenta_12M);
   si no la tienes, `deno task crear-hoja` la agrega.
   - `/pago` muestra un botón por trabajador, «➕ Agregar trabajador» y «Reponer caja menor». Escribir o dictar el pago
     también sirve en ese momento.
   - Eliges a quién, escribes cuánto y tocas el concepto («Pago semanal», «Adelanto») o lo escribes. La fecha es la del
     día en que lo registras (se corrige en la vista previa si hace falta). No hay valores fijos: si una semana no se
     paga o se paga de más, se registra lo que fue.
   - «➕ Agregar trabajador»: nombre y capítulo (o «No cuenta en los 12 M»). Queda una fila en `Trabajadores` y sigue
     con su pago.
   - «Reponer caja menor» muestra las facturas sin reponer y pide el valor.
5. **Tres consultas:**
   - Tú: «¿cuánto queda de los 12 M?» y «¿qué debe llegar hoy?». La respuesta termina con «Dato de la hoja, hh:mm».
   - Tu hermano, por su privado: «¿cuánto se le ha pagado al albañil?» → «Eso lo ve solo Carlos.»
     (`hermano_ve_dinero = no`). Sí le responde lo que no es dinero («¿qué toca esta semana?»).
   - Para cada pregunta, Gemini dice qué datos necesita y el bot lee solo esas pestañas en ese momento: si corriges una
     celda, la siguiente respuesta ya la usa.

### Prueba de la fase 6

Los avisos los manda la función `programado`. La llama `pg_cron` (con `pg_net`) a las 07:00 de los lunes y a las 17:00
de lunes a sábado, hora de Bogotá (en UTC: `0 12 * * 1` y `0 22 * * 1-6`). La URL y el secreto los lee de Vault.

**Puesta en marcha** (en este orden):

1. `git pull` y `deno task test`.
2. `deno task secreto-programado` (guarda `PROGRAMADO_SECRET` en `.env.local`) y `deno task secretos`.
3. Despliega las dos funciones (el código compartido cambió):
   ```
   npx supabase functions deploy programado --use-api
   npx supabase functions deploy telegram --use-api
   ```
4. En el panel de Supabase → Integrations → **Vault** → «Add new secret», crea dos secretos:
   - `programado_url`: `https://<PROJECT_REF>.supabase.co/functions/v1/programado`
   - `programado_secreto`: el valor de `PROGRAMADO_SECRET` en `.env.local` (cópialo de ahí; no lo pegues en el chat).
5. `npx supabase db push`: activa `pg_cron` y `pg_net` y crea los trabajos `programado-lunes` y `programado-diario`.
   Quedan en Integrations → **Cron** → Jobs, con su historial.

**Pruebas con la fecha simulada.** `deno task programado <lunes|diario> --fecha AAAA-MM-DD` llama a la función como el
cron y muestra qué mandó. Escribe de verdad: manda los mensajes y marca `aviso_enviado` en `Esperado`.

- **Lunes:** `deno task programado lunes --fecha 2026-11-02`. Al tema Reportes y a tu privado: semana 2, «Hoy es
  festivo», los objetivos de cada persona y lo esperado de la semana.
- **Diario:** `deno task programado diario --fecha 2026-10-28`.
  - **Pendientes atrasados**, todos los días hasta que se marquen: lo esperado hasta hoy que no llegó o nadie confirmó
    (`llego` distinto de «sí») y las tareas cuyo `fin` ya pasó sin terminar, con los días de obra de atraso. Van al tema
    Reportes (sin botones) y a tu privado con un botón por cada uno: «✅ Llegó: …» o «✅ Terminada: …». Al tocarlo, el
    bot pregunta y con «Sí» escribe `llego = sí` en `Esperado` o `estado = terminada` en `Tareas`. También sirve
    marcarlo en el reporte o en la hoja. La primera vez marca `aviso_enviado` (solo como registro).
  - Si no hay fila de `Reportes` de ese día: recordatorio en el tema Reportes.
  - Con `--fecha 2026-11-02` (festivo) no manda nada.
- **Sábado:** `deno task programado diario --fecha 2026-10-31`. Además de lo diario, el cierre de la semana:
  - objetivos cumplidos (`cumplido = sí` en `Objetivos`) y pendientes;
  - lo esperado que no llegó o nadie confirmó;
  - tareas atrasadas (su `fin` ya pasó y no están terminadas), con los días de obra de atraso;
  - gastos de la semana y el recordatorio del arqueo de la caja menor;
  - pares por validar (de Drive).
- **El camino del cron:** en el SQL Editor, `select interno.llamar_programado('diario');` y luego
  `select status_code, content from net._http_response order by created desc limit 1;`. Debe dar 200 con lo que mandó
  (con la fecha real de hoy).

### Facturas del correo (/correo)

Las facturas electrónicas llegan a tu Gmail con un .zip que trae el PDF y el XML de la DIAN. El bot **no revisa el
correo por su cuenta**: solo busca cuando escribes `/correo` por tu privado.

1. Busca los correos de los últimos 30 días con asunto de factura de la DIAN («NIT;Empresa;Número;01;…») y un .zip, que
   no tengan la etiqueta «Obra registrada». La búsqueda no usa IA.
2. Las que ya están en `Gastos` (mismo número) quedan etiquetadas y no vuelven a salir. Las demás llegan en una lista,
   con un botón cada una: fecha de la factura, establecimiento y total, leídos del XML por el script (sin IA). El
   establecimiento es la tienda que trae el XML (Easy la trae); si no, el dominio del correo cuando lo manda la misma
   empresa (`efacturahomecenter@homecenter.co` → Homecenter); si no, la razón social.
3. Al tocar una: proveedor, NIT, número, fecha, total y cada producto salen exactos del XML. Una llamada corta de texto
   a Gemini (sin el PDF) pone el nombre comercial de la tienda, nombres legibles a los productos y el capítulo.
4. La vista previa es la de Gastos, con cada producto así: «• Lavamanos ovalado blanco: $160.930 · _LAVAMANOS OVAL BLA_»
   (el nombre de la IA y, en cursiva, la descripción de la factura). «Caja menor» o «Pagó Carlos», «Corregir campo» y
   «Sí, guardar».
5. Al guardar: el PDF va a Drive `Facturas/`, la fila a `Gastos`, cada producto a `Productos` (con `producto` = nombre
   de la IA y `descripcion_factura` = como viene en la factura) y el correo queda con la etiqueta.

En el XML, cada línea es su valor sin impuestos más el IVA, con centavos. El bot redondea las líneas para que sumen
exacto el total a pagar; alguna puede quedar a $1 de lo que muestra el PDF.

**Puesta en marcha** (una sola vez):

1. `git pull`, `deno task test` y `deno task crear-hoja` (agrega la columna `descripcion_factura` al final de
   `Productos`; puedes moverla al lado de `producto`, el bot la busca por el nombre).
2. `deno task secreto-correo`: guarda `GMAIL_SCRIPT_SECRET` en `.env.local`.
3. En <https://script.google.com> → **Nuevo proyecto**. Ponle de nombre «Bot obra – correo». Borra lo que trae
   `Código.gs`, pega todo `apps-script/correo.gs` y guarda.
4. ⚙ **Configuración del proyecto** → **Propiedades de la secuencia de comandos** → **Agregar**: propiedad `SECRETO`,
   valor = el de `GMAIL_SCRIPT_SECRET` en `.env.local`. Guarda.
5. **Implementar** → **Nueva implementación** → tipo **Aplicación web**. «Ejecutar como»: **Yo**. «Quién tiene acceso»:
   **Cualquier usuario** (sin el secreto no responde nada). **Implementar** y autoriza el acceso a Gmail con tu cuenta
   (si sale «Google no verificó esta app»: _Configuración avanzada_ → _Ir a Bot obra – correo_).
6. Copia la **URL de la aplicación web** (termina en `/exec`) en `GMAIL_SCRIPT_URL` de `.env.local` y corre
   `deno task secretos`.
7. Despliega las dos funciones y el menú:
   ```
   npx supabase functions deploy telegram --use-api
   npx supabase functions deploy programado --use-api
   deno task webhook
   ```

Si cambias `correo.gs`, en Apps Script: **Implementar** → **Gestionar implementaciones** → editar → versión **Nueva
versión**. Así la URL no cambia.

**Prueba:**

- `/correo` por tu privado. Las 4 facturas de la semilla que estén en los últimos 30 días ya están en `Gastos`: deben
  quedar etiquetadas en Gmail y no salir en la lista.
- Con una factura nueva: tócala, revisa la vista previa (productos, total, capítulo), elige el pago y «Sí, guardar».
  Revisa `Gastos`, `Productos` (las dos columnas de nombre), el PDF en Drive y la etiqueta en Gmail.
- Otra vez `/correo`: ya no sale.

### Tablero (página de la obra)

Una página para el celular con lo que hay en la hoja **en el momento en que la abres** (nada se guarda aparte):

- **Avance y cronograma:** avance real y esperado de hoy, la curva día a día (el real sale de los reportes y, hoy, de la
  hoja), los pendientes atrasados (los mismos del aviso diario), las tareas de cada semana tipo Gantt (lunes a sábado,
  con festivos) y los hitos.
- **Dinero** (solo tú): disponible de los 12 M, presupuesto y gastado por capítulo (lo que cuenta en los 12 M), lo
  pagado en total al albañil y al residente de obra (este, fuera de los 12 M), y los pagos.
- **Compras:** total, caja menor (efectivo y facturas por reponer), gastos por semana de obra y por capítulo, los
  últimos gastos y los productos con un buscador.
- **Fotos y reportes:** los pares de Drive con su estado y sus fotos ANTES y DESPUÉS, las fotos del catálogo que no
  tienen ANTES y los últimos 7 reportes.

Cada uno tiene su enlace: el tuyo muestra todo; el de tu hermano no muestra la sección Dinero, igual que el bot mientras
`hermano_ve_dinero = no`. Compras y caja menor sí las ve, como en las preguntas.

**Por qué un Apps Script:** Supabase no sirve páginas HTML en su dominio gratuito (las cambia a texto plano; solo lo
permite con dominio propio, que es de pago). La función `tablero` arma toda la página y `apps-script/tablero.gs` solo la
muestra: le pasa el código del enlace y no lee la hoja ni Drive. Las fotos sí las entrega la función, con un enlace
firmado que sirve solo para esa foto y vence en dos días. Google muestra arriba una franja gris («Esta aplicación la
creó un usuario de Google Apps Script»): es normal.

**Puesta en marcha** (una sola vez):

1. `git pull` y `deno task test`.
2. `deno task secreto-tablero`: guarda `TABLERO_TOKEN_CARLOS` y `TABLERO_TOKEN_HERMANO` en `.env.local` (cada uno es el
   código de un enlace).
3. `npx supabase functions deploy tablero --use-api`.
4. En <https://script.google.com> → **Nuevo proyecto**. Ponle de nombre «Bot obra – tablero». Borra lo que trae
   `Código.gs`, pega todo `apps-script/tablero.gs` y guarda.
5. ⚙ **Configuración del proyecto** → **Propiedades de la secuencia de comandos** → **Agregar**: propiedad
   `FUNCION_URL`, valor `https://<PROJECT_REF>.supabase.co/functions/v1/tablero` (con tu `PROJECT_REF`). Guarda.
6. **Implementar** → **Nueva implementación** → tipo **Aplicación web**. «Ejecutar como»: **Yo**. «Quién tiene acceso»:
   **Cualquier usuario** (sin un código válido no muestra nada). **Implementar** y autoriza «Conectarse a un servicio
   externo» (si sale «Google no verificó esta app»: _Configuración avanzada_ → _Ir a Bot obra – tablero_).
7. Copia la **URL de la aplicación web** (termina en `/exec`) en `TABLERO_URL` de `.env.local` y corre
   `deno task secretos`.
8. Despliega el bot y el menú (agrega `/tablero`):
   ```
   npx supabase functions deploy telegram --use-api
   deno task webhook
   ```

**Prueba:**

- `/tablero` por tu privado: llega «📊 Abrir el tablero de la obra». Ábrelo en el celular: arriba dice «Vista completa»
  y están las cuatro secciones.
- Avance: la semana de obra de hoy, la curva con «hoy» y la semana actual abierta. Lo esperado sin confirmar (p. ej. «El
  albañil empieza la obra», si nadie lo ha marcado) sale en «Atrasado».
- Toca la curva: sale el día con el avance esperado (y el real, si hubo reporte).
- Dinero: el disponible de los 12 M coincide con `/estado`.
- Compras: escribe «lavamanos» en el buscador; la lista y el total cambian.
- Fotos: si ya hay pares en Drive, se ven sus fotos y su estado.
- Cambia un dato en la hoja (p. ej. una tarea a `terminada`) y vuelve a abrir el enlace: ya sale.
- Borra una letra del código al final del enlace: «Este enlace no sirve».
- `/tablero` en un tema del grupo: pide que lo escribas por privado, sin enlace.
- La vista de tu hermano le llega cuando él escriba `/tablero` (necesita `HERMANO_TG_ID`). Para verla antes, abre tú la
  URL `/exec?t=` con el valor de `TABLERO_TOKEN_HERMANO` de `.env.local` (no lo pegues en el chat): no debe salir
  Dinero.

Si cambias `tablero.gs`, en Apps Script: **Implementar** → **Gestionar implementaciones** → editar → versión **Nueva
versión**. Así la URL no cambia.

## Uso diario

- **Cambiar el modelo de Gemini:** `npx supabase secrets set GEMINI_MODEL=<modelo>` (o `GEMINI_MODEL_FALLBACK`). No hay
  que volver a desplegar.
- **Volver a cargar las semillas:** `deno task crear-hoja --reemplazar Tareas,Objetivos`. Sin `--reemplazar` no toca los
  datos de las pestañas que ya los tienen; si la semilla trae columnas nuevas, las agrega al final del encabezado.
  `--reemplazar todas` borra también Reportes, Gastos, Productos y Pagos.
- **Cambiar el catálogo de fotos ANTES:** edita `semillas/fotos_antes.json`, corre `deno task catalogo` y vuelve a
  desplegar `telegram`. Una prueba falla si las dos copias no son iguales.
- **Pruebas:** `deno task test`. Revisión de tipos: `deno task check`.
- **Errores:** quedan en la tabla `errores` y te llega una línea por privado. Tu hermano nunca ve detalles técnicos.
- **Si un mensaje se queda en «Un momento…»:** si Telegram pide esperar (429), el bot espera y reintenta; si Gemini no
  responde en 60 s, da un error. Lo que haya fallado queda en la tabla `errores`, y en los registros de la función queda
  cuánto tardó cada llamada a Gemini (Edge Functions → telegram → Logs).
- **Horas de los avisos:** las fija el cron, no `Config` (las horas de `Config` son de referencia). Para cambiarlas, en
  el SQL Editor, en UTC (Bogotá + 5 h):
  `select cron.alter_job(job_id := (select jobid from cron.job where jobname = 'programado-diario'), schedule := '0 23 * * 1-6');`
- **Pausar los avisos:** Integrations → Cron → desactiva `programado-lunes` o `programado-diario`.
- **Modelos de Gemini:** principal `gemini-4-hydrogen` y respaldo `gemini-3.5-flash-lite` (dic 2026), los dos con
  razonamiento `low` (`THINKING_LEVEL` en `_shared/gemini.ts`): con el de Hydrogen por defecto, `high`, leer una factura
  pasaba de los 60 s. Flash-Lite es el respaldo porque responde en segundos; `gemini-3.8-flash` tardó 53 s con una
  factura de 10 productos. En el nivel gratuito, Hydrogen da 5 solicitudes por minuto y 20 por día, y Flash-Lite 15 y
  500; los límites de cada modelo se ven en <https://aistudio.google.com/rate-limit>.
- **Gemini sin cuota o saturado (429, 500 o 503):** el bot prueba en el momento con el modelo de respaldo. Si también
  falla, responde «Lo proceso en unos minutos», guarda el mensaje en `cola_reintentos` y lo reintenta al minuto. Si
  sigue fallando, espera más (2, 5, 10… hasta 60 min) y el reintento corre con el siguiente mensaje que llegue. Si
  Gemini no responde en 60 s, no se reintenta: llega el error.
- **Pago semanal (desde el 16 dic):** el albañil cobra 350.000 por semana (300.000 la semana con festivo), sin total
  fijo; los hitos H1–H5 quedan como control de avance, sin valor. El residente de obra (tu hermano) cobra 225.000 por
  semana, fuera de los 12 M. Por eso `Config` ya no tiene `total_albanil` ni `reserva_albanil`.
- **Proyecto en pausa:** Supabase pausa los proyectos gratuitos que pasan una semana sin actividad. Con el bot en uso no
  debería pasar; si pasa, se reactiva desde el panel.

## Rotar claves

Después de cambiar cualquier valor en `.env.local`: `deno task secretos`.

| Clave                        | Cómo                                                                                                              |
| ---------------------------- | ----------------------------------------------------------------------------------------------------------------- |
| `TELEGRAM_BOT_TOKEN`         | BotFather → `/revoke`. Pega el nuevo token y corre `deno task webhook`.                                           |
| `TELEGRAM_WEBHOOK_SECRET`    | `deno task secreto`, `deno task secretos` y `deno task webhook`.                                                  |
| `PROGRAMADO_SECRET`          | `deno task secreto-programado`, `deno task secretos` y cambia `programado_secreto` en Vault.                      |
| `TABLERO_TOKEN_*`            | `deno task secreto-tablero` y `deno task secretos`. Los enlaces viejos dejan de servir: `/tablero` da los nuevos. |
| `GOOGLE_SA_PRIVATE_KEY`      | Crea una clave nueva en la cuenta de servicio, cámbiala y borra la vieja.                                         |
| `GOOGLE_OAUTH_REFRESH_TOKEN` | Quita el acceso en <https://myaccount.google.com/connections> y corre `deno task oauth-drive`.                    |
| `GEMINI_API_KEY`             | Crea una nueva en Google AI Studio y borra la vieja.                                                              |
| Claves de Supabase           | Se rotan en el panel. Las funciones las reciben solas.                                                            |

## Semillas

`semillas/` es copia de `Los Andes/07 App de reportes/semillas/` en el Drive de Carlos (cronograma v5 del 22 oct 2026).
Si cambias una semilla allá, cópiala aquí y vuelve a cargarla con `deno task crear-hoja --reemplazar <Pestaña>`.

- `Tareas.csv`: las 46 tareas del cronograma v5 (00–42 y Z1–Z3 tentativas).
- `fotos_antes.json`: catálogo de fotos ANTES con encuadre, tareas (las del cronograma v6) e hitos. Son 23: 13 de las
  F01–F24 originales (F01, F02, F03, F04, F06, F09, F10, F11, F15, F16, F19, F21 y F23) y F25–F34, del 17 dic. «Como la
  foto 48» se refiere a `01 Fotos y video/` del Drive de Carlos: para lo que ya se hizo, el ANTES es esa foto vieja y se
  sube con `/antes`. Una foto con «Otro nombre» sigue desde F35 para no repetir un código.
- `Gastos.csv` y `Pagos.csv`: lo pagado antes de la obra, con `cuenta_12M = no`.
- `Productos.csv`: un producto por línea de cada factura, con `numero_factura` y `enlace_factura` para cruzarlo con
  `Gastos`. `producto` es el nombre legible y `descripcion_factura` la descripción tal como viene en la factura. Trae
  los 38 productos de las 4 facturas reales (leídos de los PDF; cada factura suma su total). `valor_total` es lo pagado
  por la línea (con IVA y descuento) y `valor_unitario` es `valor_total / cantidad`. `producto_normalizado` y
  `categoria` son para el análisis de gastos: el mismo producto con un solo nombre y una de 14 categorías (Drywall y
  cielo raso, Plomería y grifería, etc.). Se llenan aparte; el bot todavía no las escribe.
- `facturas_esperadas.csv`: los valores de las 4 facturas reales para la fase 2.
- `Reportes.csv`: solo encabezados. Una fila por día: resumen, tareas terminadas (`02-05`), avance de la obra contra el
  cronograma (`avance_obra_pct`, `avance_esperado_pct`, `desvio_pct`, ponderados por los días de cada tarea), lo que
  sigue, lo esperado, compras, caja menor y el texto completo.
- `Notas.csv`: solo encabezados. Cada nota confirmada del tema Reportes queda ahí: la transcripción y, en `resumen`, lo
  que el bot entendió y se confirmó con «Sí». El reporte del día se arma con `resumen`: si lo corriges en la hoja, la
  siguiente nota ya usa tu corrección.

El mapa de la carpeta del Drive está en `CLAUDE.md`.
