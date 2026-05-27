# CompraYa (Arquitectura de Datos Distribuidos) ⚡

**CompraYa** es una plataforma de e-commerce de alto rendimiento y alta escala rediseñada de una arquitectura monolítica a una **arquitectura de datos distribuida y políglota**. El backend (Node.js + Express) y el frontend (SPA HTML/CSS/JS) consumen y orquestan servicios en cuatro motores de base de datos especializados para maximizar la escalabilidad, la disponibilidad y la velocidad, manteniendo la consistencia donde es crítico.

La aplicación incluye un sistema de telemetría de punta a punta en tiempo real que mide la latencia de cada consulta en milisegundos (`PostgreSQL`, `MongoDB`, `Cassandra`, `Redis`) y lo ilustra en una consola interactiva flotante en el frontend.

---

## 🏗️ Arquitectura de Datos Distribuidos

Para soportar millones de usuarios concurrentes y millones de productos, se descartó el modelo relacional centralizado y se distribuyeron las entidades del negocio según sus necesidades operativas:

```mermaid
graph TD
    Client[Frontend Web SPA] -->|HTTP REST| API[Express API Gateway]
    
    subgraph Capa de Datos Distribuidos
        API -->|Catálogo & Productos| Mongo[(MongoDB Atlas)]
        API -->|Carrito & Inventarios| Cassandra[(Apache Cassandra)]
        API -->|Sesiones & Caché Catálogo| Redis[(Redis Cache/Store)]
        API -->|Pedidos, Detalles & Pagos| Postgres[(PostgreSQL ACID)]
    end
    
    classDef db fill:#f9f,stroke:#333,stroke-width:2px;
    class Mongo,Cassandra,Redis,Postgres db;
```

### ¿Por qué se eligió cada tecnología?

1.  **MongoDB Atlas (Catálogo de Productos - 1,500,000 registros):**
    *   *Propósito:* Almacenar el catálogo de productos con atributos dinámicos y variables según el tipo de producto (laptops con RAM/CPU, camisetas con talla/color, libros con ISBN/páginas).
    *   *Razón:* MongoDB es una base de datos NoSQL documental excelente para esquemas flexibles y lecturas masivas. Permite búsquedas complejas por texto, marca, categoría y atributos anidados a través de índices secundarios rápidos.
2.  **Apache Cassandra (Inventario por Producto y Carrito de Compras):**
    *   *Propósito:* Gestión de alta disponibilidad del inventario de productos en 10 bodegas distribuidas, y almacenamiento temporal del carrito del usuario (con un TTL de 24 horas).
    *   *Razón:* Cassandra está diseñada para escrituras ultra rápidas a gran escala y tolerancia a fallos sin punto único de falla. El carrito de compras y la reserva de stock son operaciones de alta concurrencia que se benefician de su arquitectura de anillo *masterless*.
3.  **Redis (Sesión de Usuario y Caché de Catálogo):**
    *   *Propósito:* Almacenar la sesión de los usuarios (Hash con clave `session:{session_id}`, TTL 1800s) y acelerar las consultas de la página de inicio por categorías (clave `catalogo:{categoria}`, TTL 600s).
    *   *Razón:* Como base de datos key-value en memoria, ofrece lecturas y escrituras en submilisegundos. La expiración nativa por TTL simplifica la gestión del ciclo de vida de sesiones y la invalidación automática de caché.
4.  **PostgreSQL (Pedidos, Items de Pedido y Pagos - Consistencia ACID):**
    *   *Propósito:* Procesar el checkout de compras, registrando pedidos, facturas de items y transacciones de pagos mediante UUIDs relacionales.
    *   *Razón:* El checkout requiere consistencia transaccional ACID estricta para garantizar que un pedido no sea cobrado si no se registra correctamente, o viceversa. Se mantiene en un motor relacional sólido para mitigar riesgos financieros.

---

## 🛠️ Tecnologías del Proyecto

*   **Backend:** Node.js + Express
*   **Drivers de Base de Datos:** `pg` (PostgreSQL), `mongodb` (MongoDB Atlas), `cassandra-driver` (Cassandra), `redis` (Redis Client).
*   **Telemetría:** Contextos asíncronos mediante `AsyncLocalStorage` para interceptar y registrar métricas sin alterar los controladores.
*   **Frontend:** HTML5, CSS3 Vanilla ( Cosmic Dark Theme, Glassmorphism, animaciones HSL) y JavaScript Vanilla (ES6 SPA).
*   **Generador de Datos:** `@faker-js/faker`

---

## 📊 Medición de Latencia en Tiempo Real

1.  **Telemetría Automática:** El middleware global de Express en `/middleware/telemetryMiddleware.js` inicializa un almacén de contexto usando `AsyncLocalStorage` por cada petición HTTP.
2.  **Instrumentación de Drivers:** Los repositorios encapsulan sus llamadas a la base de datos en una función wrapper `trackExecution` en `/database/tracker.js`. Esto captura los milisegundos exactos consumidos en la red y base de datos.
3.  **API Telemetry Headers & Payload:** 
    *   La API responde con el header `X-Query-Time` indicando el tiempo total consumido por la base de datos.
    *   En las respuestas JSON de éxito se adjunta el bloque `meta.queries` que lista cada consulta individual, el motor (PostgreSQL, Cassandra, Redis, MongoDB) y los milisegundos de ejecución.
4.  **Visual Telemetry (Frontend):** 
    *   En la esquina inferior derecha del frontend se ubica el **Monitor de Latencia Multi-DB**. Éste procesa las métricas de respuesta para graficar un histograma dinámico con códigos de color de rendimiento (Verde <50ms, Amarillo 50-200ms, Rojo >200ms).
    *   Cada tarjeta de producto, detalles de carrito e historial de compras muestra badges luminosos que detallan el tiempo exacto consumido por su consulta específica.

---

## 🚀 Instalación y Ejecución Local

### Prerrequisitos
*   Node.js (versión 18 o superior)
*   Docker (para levantar servicios locales de Cassandra y Redis) u optar por proveedores en la nube.
*   Conexiones a Internet para las bases de datos remotas.

### Paso 1: Configurar Bases de Datos Locales (Opcional - Docker)

Si no cuentas con servicios en la nube para Cassandra y Redis, puedes inicializarlos rápidamente usando Docker:

```bash
# Levantar Redis en el puerto por defecto 6379
docker run -d --name compraya-redis -p 6379:6379 redis:alpine

# Levantar Cassandra en el puerto 9042 (puede tomar un minuto en iniciar completamente)
docker run -d --name compraya-cassandra -p 9042:9042 cassandra:latest
```

### Paso 2: Clonar e Instalar Dependencias

En la carpeta raíz del proyecto, ejecuta:
```bash
npm install
```

### Paso 3: Configurar Variables de Entorno

Crea o edita el archivo `.env` en la raíz del proyecto agregando las credenciales de tus servidores:

```env
PORT=3000
NODE_ENV=development

# PostgreSQL (Neon.tech, Supabase o local)
DB_HOST=100.127.90.69
DB_PORT=5432
DB_DATABASE=compraya
DB_USER=admincompraya
DB_PASSWORD=admincompraya

# MongoDB Atlas Connection URI
MONGODB_URI=mongodb+srv://<usuario>:<password>@cluster.mongodb.net/compraya?retryWrites=true&w=majority

# Cassandra Setup
CASSANDRA_HOST=100.82.148.72
CASSANDRA_KEYSPACE=compraya
CASSANDRA_LOCAL_DC=datacenter1

# Redis Connection URL
REDIS_URL=redis://red-d7ihignlk1mc739u2cng:6379
```

### Paso 4: Inicializar y Sembrar Bases de Datos (Faker Seeder)

El script de siembra está altamente optimizado. Genera los registros de prueba en memoria e inserta los datos de forma masiva en lotes concurrentes para evitar bloqueos por latencia de red.

Para poblar **1,500,000 productos** en MongoDB, **stocks en 10 bodegas** en Cassandra, **500,000 pedidos** completos en PostgreSQL y **sesiones de prueba** en Redis, ejecuta:

```bash
node seed-distributed.js
```
*(El proceso creará automáticamente los esquemas en Cassandra y los índices de consulta rápida en MongoDB, completando la carga en pocos minutos según la velocidad de red).*

### Paso 5: Iniciar el Servidor Web

Arranca la aplicación local:
```bash
npm start
```
Abre en tu navegador la dirección: **`http://localhost:3000`**

---

## 🛡️ Cuentas de Prueba para Frontend

Para explorar el flujo completo de carrito de compras, telemetría e historial de pedidos sin necesidad de registrar un nuevo usuario, inicia sesión con:
*   **Correo Electrónico:** `usuario0@compraya.com` (los usuarios de prueba van desde `usuario0` hasta `usuario4999`)
*   **Contraseña:** `admin123`
*   **Sesiones Activas:** El script de seed guarda tokens de sesión pre-autenticados en Redis. Puedes verificar la autenticación directa inyectando el token `token_de_prueba_redis_0` en el `session_id` del localStorage de tu navegador.

---

## ☁️ Guía de Despliegue en la Nube

Para llevar CompraYa a un entorno de producción gratuito o de bajo costo, te recomendamos utilizar los siguientes proveedores especializados en arquitecturas distribuidas:

### 1. Backend (Node.js + Express) en Render
*   Crea un **Web Service** en [Render.com](https://render.com/).
*   Vincula tu repositorio del proyecto.
*   Parámetros del despliegue:
    *   **Build Command:** `npm install`
    *   **Start Command:** `npm start`
    *   **Environment Variables:** Agrega todas las variables detalladas en tu archivo `.env`.

### 2. MongoDB en MongoDB Atlas (Capa Gratis)
*   Regístrate en [MongoDB Atlas](https://www.mongodb.com/cloud/atlas).
*   Crea un Cluster Compartido (M0 Sandbox - Gratis).
*   Configura la lista de acceso de red (Network Access IP Whitelist) para permitir conexiones desde cualquier IP (`0.0.0.0/0`) para permitir el acceso a Render.
*   Copia la cadena de conexión URI y asígnala a la variable `MONGODB_URI`.

### 3. Apache Cassandra en DataStax Astra DB (Capa Gratis)
*   Dado que Cassandra requiere infraestructura pesada para producción, se recomienda usar **Astra DB** (Cassandra administrada serverless con créditos gratuitos mensuales).
*   Regístrate en [DataStax Astra](https://astra.datastax.com/).
*   Crea una base de datos con Keyspace `compraya`.
*   Descarga el **Secure Connect Bundle (ZIP)** y las credenciales del Token de Cliente (Client ID y Client Secret).
*   En tu driver de Cassandra de producción, configura la conexión utilizando el archivo SCB en lugar de `contactPoints`. (Ejemplo de guía en la documentación oficial de Astra DB para Node.js).

### 4. Redis en Upstash o Redis Cloud (Capa Gratis)
*   **Upstash** ofrece Redis Serverless gratuito con conexiones TLS ultra rápidas, ideal para Render. También puedes usar **Redis Cloud** en [Redis.com](https://redis.com/).
*   Crea una base de datos gratuita.
*   Copia la URL de conexión (formato `redis://default:password@host:port`) y asígnala a `REDIS_URL`.

### 5. PostgreSQL en Neon.tech o Supabase (Capa Gratis)
*   [Neon.tech](https://neon.tech/) ofrece bases de datos PostgreSQL Serverless y cuenta con el método `gen_random_uuid()` activo por defecto.
*   Crea un proyecto en Neon y crea la base de datos `compraya`.
*   Ejecuta el script SQL `/database/schema.sql` en la consola SQL de Neon para crear las tablas relacionales.
*   Configura las variables `DB_HOST`, `DB_USER`, `DB_PASSWORD`, `DB_DATABASE` y `DB_PORT`.

---

## 📈 Nota sobre la Medición de Tiempos e Interpretación

*   **Redis (< 2ms):** La caché de catálogo y lectura de sesiones deben mostrar latencias ínfimas. Si ves tiempos de caché superiores a 5ms, puede deberse a latencia geográfica del servidor.
*   **MongoDB (5ms - 25ms):** La consulta paginada de productos está totalmente indexada por SKU y Categoría. Las búsquedas por términos de texto completo sin índices de texto pueden tardar ligeramente más.
*   **Cassandra (5ms - 30ms):** Cassandra sobresale al obtener y almacenar datos desnormalizados. Verás tiempos constantes debido a la naturaleza descentralizada de las consultas sobre la clave primaria primaria.
*   **PostgreSQL (15ms - 60ms):** El checkout requiere orquestar transacciones relacionales ACID (escribir pedido, items y registrar pago). Encontrarás que este es el proceso más lento, lo cual es normal debido a las garantías de consistencia física que ofrece PostgreSQL.

---

## 🔮 Posibles Mejoras Futuras

*   **Escalado Horizontal del API:** Implementar réplicas del servicio de Node.js detrás de un balanceador de carga (Nginx / Cloudflare Load Balancer) para distribuir el tráfico web de la API Express.
*   **Réplicas de Lectura en MongoDB Atlas:** Configurar nodos secundarios de MongoDB en regiones geográficas cercanas a tus servidores de Render para reducir la latencia de lectura de catálogo.
*   **Estrategia SAGA para Checkout:** En lugar de realizar la actualización síncrona en bloque de Cassandra (inventario) y PostgreSQL (pedidos), implementar un coordinador SAGA por eventos utilizando Kafka o RabbitMQ. De esta forma, si el inventario falla en Cassandra, se emite un evento compensatorio para cancelar la orden en PostgreSQL de forma asíncrona.
*   **Caché de Segundo Nivel (Redis):** Cachar detalles de producto individuales (`producto:{sku}`) en Redis para evitar llamadas redundantes a MongoDB cuando un producto es altamente demandado.

---

## 🔄 Guía de Migración desde la Versión Monolítica

Si cuentas con datos existentes en una versión monolítica de CompraYa y deseas trasladarlos a este nuevo esquema distribuido, sigue esta estrategia de migración paso a paso:

### Fase 1: Extracción y Limpieza de PostgreSQL
Antes de migrar, ejecuta una consulta de validación en la base de datos relacional para estructurar las relaciones.
1.  **Productos y Atributos:**
    Identifica todos los productos de tu base relacional anterior.
    ```sql
    SELECT p.sku, p.nombre, p.descripcion, c.nombre as categoria, p.precio_base, p.precio_descuento, p.atributos, p.imagen_url
    FROM productos p
    LEFT JOIN categorias c ON p.categoria_id = c.id;
    ```
2.  **Inventario Existente:**
    Extrae las existencias de productos relacionales.
    ```sql
    SELECT sku, stock_total FROM productos;
    ```

### Fase 2: Carga y Mapeo en MongoDB (Productos)
1.  Escribe un script intermedio en Node.js que lea de la base de datos antigua.
2.  Por cada producto de PostgreSQL, genera un UUID representativo (por ejemplo: `crypto.randomUUID()`).
3.  Escribe el JSON transformado a MongoDB en la colección `productos` mapeando:
    *   `precio.base` <- `precio_base`
    *   `precio.descuento` <- `precio_descuento`
    *   `categoria` <- `categoria` (ruta string)
    *   `detalles` <- `atributos` (JSONB mapeado a objeto JSON)
    *   `uuid` <- El UUID autogenerado en el paso anterior.
4.  **Importante:** Guarda localmente o en una tabla temporal de PostgreSQL una relación mapeando el `sku` al nuevo `uuid`.

### Fase 3: Carga del Inventario en Cassandra
1.  Utiliza el listado temporal de `sku` y `uuid` generado en la fase anterior.
2.  Por cada producto con stock existente en PostgreSQL, decide la bodega o distribuye la cantidad:
    *   Por ejemplo, si un producto tiene 100 unidades, inserta en Cassandra:
        ```sql
        INSERT INTO inventario_por_producto (producto_id, bodega_id, cantidad, reservado, umbral_minimo, ultima_actualizacion)
        VALUES (<UUID_mapeado>, 'BODEGA-001', 100, 0, 5, toTimestamp(now()));
        ```

### Fase 4: Migración de Historial de Pedidos y Usuarios
Dado que las tablas de pedidos cambian sus claves numéricas autoincrementales a UUIDs en el esquema distribuido:
1.  Actualiza el tipo de columna de `usuarios.id` en PostgreSQL a `UUID` y utiliza `gen_random_uuid()` para poblar los registros.
2.  Vuelve a mapear las claves foráneas en las tablas de `pedidos` para apuntar a los nuevos IDs de usuarios UUID.
3.  Migra el carrito relacional: El carrito temporal relacional se puede ignorar (los usuarios perderán el carrito temporal actual al hacer la migración) o se puede migrar leyendo la tabla `carrito` de PostgreSQL e insertando directamente en Cassandra con las claves UUID del usuario y del producto.

### Fase 5: Apagado y Switch del API
1.  Despliega la nueva versión distribuida del backend.
2.  Configura las nuevas variables de entorno en producción.
3.  Valida que el Monitor de Latencia en el frontend empiece a reportar actividades concurrentes en los 4 motores de bases de datos.
