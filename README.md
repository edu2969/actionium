# A C T I O N I U M
## Gestión de proyectos y contratos

A C T I O N I U M es una poderosa herramienta que colabora en la gestión
de proyectos y contratos

- Gestiona la cartera de clientes y sus contrato
- Gestiona la cartera de proyectos para cada contrato
- Apoya la trazabilidad de las tareas y distribución de sprints semanales para un proyecto (metodologícamente ágil)

## Panel de holdings

Los usuarios con rol `2` pueden crear clientes desde el nodo central, que muestra
su avatar o su inicial si no dispone de imagen. El panel conecta ese nodo con
las empresas asociadas al usuario en `Holding`. Cada empresa se conecta con los
clientes de sus contratos: el `vendorId` del contrato identifica a un usuario
cuyo `clientId` identifica la empresa. Los contratos se muestran en el nodo del
cliente relacionado, filtrados por empresa. Las notificaciones se calculan a
partir del estado actual de los contratos y tareas; no tienen fecha ni historial
para ordenarlas cronológicamente. El lápiz junto al nombre de una empresa o un
cliente abre el formulario de edición sin salir del panel.
El icono de contrato junto al lápiz permite administrar, crear y editar los contratos
de la empresa, incluidos los de clientes archivados; su burbuja muestra el total
(o `9+` si supera nueve). El chevron de su cabecera permite contraer
o expandir los datos de la empresa sin ocultar las acciones y notificaciones.

## Documentos de contratos

Los contratos nuevos deben clasificarse como servicio, arriendo o venta. Los
contratos anteriores sin tipo deben clasificarse desde su detalle. En el formulario
del cliente se selecciona el tipo de orden: OC (orden de compra), HES (hoja de
estado de servicio) o EDP (estado de progreso); para clientes existentes sin
selección se usa OC. Para arriendo y venta, el nodo señala la orden elegida y la
guía de despacho pendientes; ambas se cargan desde el detalle del contrato en PDF,
PNG o JPG (hasta 10 MB).
Los documentos no impiden crear el contrato y pueden reemplazarse posteriormente.
Las nuevas cargas conservan el nombre original para mostrarlo y descargarlo;
los archivos anteriores sin ese dato se muestran como «Documento cargado».

Por ahora los archivos se almacenan en `public/uploads`, excluido de Git. Esta
carpeta es pública: sus URL pueden ser accesibles sin autenticación. Debe
respaldarse y persistirse entre despliegues; en entornos efímeros los archivos
pueden perderse. Al reemplazar un archivo, la versión anterior permanece en disco.

## Equipos y detalles de contrato del holding

El menú lateral del rol `2` permite registrar y editar equipos, con una o más
empresas dueñas del holding. En sus contratos se administran detalles de equipo
en lugar de proyectos: cada detalle tiene un servicio y un precio en la moneda
del contrato. En contratos de arriendo o venta el servicio corresponde al tipo
de contrato; en contratos de servicio se indica libremente (por ejemplo,
calibración).

La sección de equipos muestra primero el listado y permite buscar, crear o editar.
El selector de equipo del detalle también permite buscar por marca, modelo o serie
y abrir ese listado para seleccionar o crear un equipo. Al regresar se conserva el
estado del panel, incluidos sus formularios, desplazamiento y zoom, durante la
navegación en la misma pestaña; una recarga completa reinicia ese estado temporal.

Desde el listado se pueden importar archivos XLSX: se leen las tres primeras
hojas (NexxusIngeniería, JPElectric y bodega); las demás se ignoran. Se admiten
las variantes de encabezados del inventario, incluyendo `PRECIO NETO`,
`PRECION CON IVA`, `FECH DE CALIBRACION` y `ARCHIVO DE CALIBRACION`.
`EQUIPOS` se guarda como equipo/marca, junto con obra y fecha de arriendo cuando
estén indicadas. En las dos primeras hojas, `CONTRATO` identifica al cliente,
que se busca por nombre o se crea si no existe. `CALIBRACION` y `EXTRAVIADO`
son estados, no clientes. La empresa indicada en esas hojas debe coincidir con
su proveedor y pertenecer al holding. Si falta `CONTRATO`, el equipo de estas
hojas queda arrendado sin cliente identificado.

En el formato de bodega sin columna `CONTRATO`, `EMPRESA` indica ubicación
(por ejemplo, BODEGA MACUL o MAQUINA DE LAVADO) o estado (CALIBRACION o
EXTRAVIADO); la empresa dueña se selecciona en el modal. Para archivos antiguos
de bodega con columna `CONTRATO`, se mantiene la interpretación anterior de
`EMPRESA` como dueña del holding.

El número de serie es opcional: las filas sin serie (incluidas las que tienen
guiones) crean equipos independientes. Si una serie ya existe en el holding o
se repite en el archivo, se omite la fila sin modificar el equipo existente.
Si falta el nombre del equipo o el modelo, se importan en blanco con una advertencia.
Reimportar un archivo crea nuevamente sus equipos sin serie. Los precios vacíos,
ausentes o no válidos se guardan como cero; una fecha en `SUBARRIENDO` se interpreta
como sí y se descarta la fecha. Estos ajustes se informan en el modal cuando
hay valores inválidos o fechas en subarriendo. También se informan los conflictos
de proveedor y los errores de permisos o de base de datos. Una fecha o un valor
de subarriendo que no se puedan interpretar se dejan sin indicar y se advierten.
El estado se calcula al importar: calibración tiene
prioridad sobre el vencimiento, al igual que extraviado; luego se determina si
está arrendado o disponible. El cliente
arrendatario se conserva incluso si el equipo está vencido. El listado también
refleja los vencimientos posteriores a la importación. Los precios del
archivo se guardan en el equipo, sin modificar las listas de precios de servicios.
Las fechas de texto deben usar día/mes/año o año-mes-día; también se admiten
fechas numéricas de Excel. Los nombres y referencias de archivos se guardan
como texto; solo los enlaces HTTP(S) se guardan como URL. Los indicadores S/C
(sin calibración) y N/A (no aplica) se conservan para archivo, calibración y
vencimiento; N/A también se admite en subarriendo. Los datos anteriores se
mantienen como referencia, pero un vencimiento marcado S/C o N/A no determina
el estado del equipo.
La importación procesa
filas en transacciones individuales y requiere un replica set o clúster MongoDB
compatible con transacciones.

El precio sugerido es el último registrado para el cliente, empresa proveedora,
equipo, servicio y moneda; si no existe se usa el precio general de esa empresa.
Al guardar se actualiza el precio general y se agrega un registro de historial
del cliente. El importe neto es la suma de los detalles. Los contratos anteriores
conservan su importe hasta que se guarda o elimina un detalle; entonces pasan a
ser administrados por este modelo. Para evitar alterar la trazabilidad, no se
puede cambiar cliente, vendedor, tipo ni moneda una vez activado este modelo.
Los demás roles conservan su flujo de proyectos.
La empresa proveedora queda fijada en el contrato para conservar la trazabilidad
si posteriormente se modifica la empresa asociada al vendedor.

Guardar o eliminar detalles requiere MongoDB configurado como replica set o
clúster compatible con transacciones, para guardar detalle, precios e importe
de forma atómica.


