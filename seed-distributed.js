require('dotenv').config();
const { MongoClient } = require('mongodb');
const cassandra = require('cassandra-driver');
const { createClient } = require('redis');
const { Pool } = require('pg');
const { faker } = require('@faker-js/faker');
const crypto = require('crypto');

// Pre-calculated bcrypt hash for password "admin123" to avoid slow hashing of 5,000 users
const STATIC_PASSWORD_HASH = '$2a$10$tZ2R8/3vM5aVscXkoxDTe.7YyS2eH3b/YV6v7.07e/0XG0n3Wly8m';

// Configuration parameters
const CASSANDRA_CONCURRENCY = 200; // Limit concurrent Cassandra inserts
const MONGO_BATCH_SIZE = 10000;
const PG_BATCH_SIZE = 5000;

// Database Clients
const pgPool = new Pool({
  host: process.env.DB_HOST || 'localhost',
  port: parseInt(process.env.DB_PORT || '5432'),
  database: process.env.DB_DATABASE || 'compraya',
  user: process.env.DB_USER || 'postgres',
  password: process.env.DB_PASSWORD || 'postgres',
  connectionTimeoutMillis: 10000,
});

const mongoClient = new MongoClient(process.env.MONGODB_URI || 'mongodb://localhost:27017/compraya');
const cassandraClient = new cassandra.Client({
  contactPoints: [process.env.CASSANDRA_HOST || '100.82.148.72'],
  localDataCenter: process.env.CASSANDRA_LOCAL_DC || 'datacenter1',
  keyspace: process.env.CASSANDRA_KEYSPACE || 'compraya',
});
const redisClient = createClient({
  url: process.env.REDIS_URL || 'redis://localhost:6379'
});

/**
 * Executes a PostgreSQL multi-row bulk insert safely, managing parameter limits.
 */
async function pgBulkInsert(client, tableName, columns, rows, returningColumn = null) {
  if (rows.length === 0) return [];
  
  // PostgreSQL maximum parameter count is 65535.
  // We keep a safe limit of 50000 parameters per query chunk.
  const maxParams = 50000;
  const colsCount = columns.length;
  const maxRowsPerQuery = Math.floor(maxParams / colsCount);
  
  let returnedValues = [];
  
  for (let offset = 0; offset < rows.length; offset += maxRowsPerQuery) {
    const chunk = rows.slice(offset, offset + maxRowsPerQuery);
    const colNames = columns.join(', ');
    let queryText = `INSERT INTO ${tableName} (${colNames}) VALUES `;
    const valuesArray = [];
    let paramCounter = 1;
    const valuePlaceholders = [];

    for (let i = 0; i < chunk.length; i++) {
      const row = chunk[i];
      const placeholders = [];
      for (let j = 0; j < row.length; j++) {
        placeholders.push(`$${paramCounter++}`);
        valuesArray.push(row[j]);
      }
      valuePlaceholders.push(`(${placeholders.join(', ')})`);
    }

    queryText += valuePlaceholders.join(', ');

    if (returningColumn) {
      queryText += ` RETURNING ${returningColumn}`;
      const res = await client.query(queryText, valuesArray);
      returnedValues = returnedValues.concat(res.rows.map(r => r[returningColumn]));
    } else {
      await client.query(queryText, valuesArray);
    }
  }
  
  return returnedValues;
}

/**
 * Main seeding execution function
 */
async function seed() {
  console.log('🚀 Iniciando siembra distribuida masiva CompraYa...');
  const totalStart = Date.now();

  let pgClient = null;

  try {
    // 1. Establish database connections
    console.log('🔌 Estableciendo conexiones con bases de datos...');
    pgClient = await pgPool.connect();
    await mongoClient.connect();
    const mongoDb = mongoClient.db();
    await cassandraClient.connect();
    await redisClient.connect();
    console.log('✅ Bases de datos conectadas.');

    // 2. Prepare Cassandra Keyspace and Tables
    console.log('🏗️ Configurando tablas en Cassandra...');
    await cassandraClient.execute(`
      CREATE TABLE IF NOT EXISTS inventario_por_producto (
          producto_id UUID,
          bodega_id TEXT,
          cantidad INT,
          reservado INT,
          umbral_minimo INT,
          ultima_actualizacion TIMESTAMP,
          PRIMARY KEY (producto_id, bodega_id)
      )
    `);
    await cassandraClient.execute(`
      CREATE TABLE IF NOT EXISTS carrito_por_usuario (
          usuario_id UUID,
          producto_id UUID,
          nombre TEXT,
          cantidad INT,
          precio_unit DECIMAL,
          imagen_url TEXT,
          agregado_en TIMESTAMP,
          PRIMARY KEY (usuario_id, producto_id)
      ) WITH default_time_to_live = 86400
    `);

    // Initialize PostgreSQL schema if tables do not exist
    console.log('🏗️ Inicializando esquema de PostgreSQL si no existe...');
    const fs = require('fs');
    const path = require('path');
    const schemaPath = path.join(__dirname, 'database', 'schema.sql');
    const schemaSql = fs.readFileSync(schemaPath, 'utf8');
    await pgClient.query(schemaSql);
    console.log('✅ Esquema de PostgreSQL inicializado.');

    // Clean databases for a fresh seed
    console.log('🧹 Limpiando bases de datos existentes...');
    // PostgreSQL
    await pgClient.query('TRUNCATE TABLE pagos, items_pedido, pedidos, usuarios CASCADE');
    // MongoDB
    await mongoDb.collection('productos').deleteMany({});
    // Cassandra
    await cassandraClient.execute('TRUNCATE inventario_por_producto');
    await cassandraClient.execute('TRUNCATE carrito_por_usuario');
    // Redis
    const redisKeys = await redisClient.keys('session:*');
    const catalogKeys = await redisClient.keys('catalogo:*');
    const allRedisKeys = [...redisKeys, ...catalogKeys];
    if (allRedisKeys.length > 0) {
      await redisClient.del(allRedisKeys);
    }
    console.log('✅ Limpieza completada.');

    // Configure MongoDB Indexes
    console.log('📇 Creando índices en MongoDB...');
    await mongoDb.collection('productos').createIndex({ sku: 1 }, { unique: true });
    await mongoDb.collection('productos').createIndex({ uuid: 1 });
    await mongoDb.collection('productos').createIndex({ categoria: 1 });
    console.log('✅ Índices creados.');

    // 3. Seed 5,000 Users in PostgreSQL
    console.log('👤 Generando 5,000 usuarios en PostgreSQL...');
    const userIds = [];
    const userRows = [];
    const userColumns = ['id', 'email', 'password_hash', 'nombre_completo', 'pais', 'direccion'];
    
    for (let i = 0; i < 5000; i++) {
      const uId = crypto.randomUUID();
      userIds.push(uId);

      const email = `usuario${i}@compraya.com`;
      const nombreCompleto = faker.person.fullName();
      const direccion = {
        ciudad: faker.helpers.arrayElement(['Bogotá', 'Medellín', 'Cali', 'Barranquilla', 'Bucaramanga']),
        nomenclatura: faker.location.streetAddress(),
        codigo_postal: faker.location.zipCode()
      };

      userRows.push([
        uId,
        email,
        STATIC_PASSWORD_HASH,
        nombreCompleto,
        'Colombia',
        JSON.stringify(direccion)
      ]);
    }

    await pgBulkInsert(pgClient, 'usuarios', userColumns, userRows);
    console.log(`✅ 5,000 usuarios insertados (Contraseña: "admin123").`);

    // 4. Seed 1,500,000 Products in MongoDB and Inventories in Cassandra
    console.log('📦 Generando 1,500,000 productos para MongoDB y Cassandra...');
    const totalProducts = 1500000;
    const sampleProducts = []; // To save a subset of products in memory to associate with orders
    const maxSampleProducts = 10000; // sample catalog size in memory

    // Define category structures
    const categories = [
      'tecnologia/laptops', 'tecnologia/celulares', 'tecnologia/televisores',
      'ropa/camisetas', 'ropa/pantalones', 'ropa/calzado',
      'libros/novelas', 'libros/academico', 'libros/autoayuda',
      'hogar/muebles', 'hogar/decoracion', 'deportes/fitness',
      'belleza/maquillaje', 'belleza/perfumes', 'mascotas/alimentos'
    ];

    const laptopSpecs = {
      procesadores: ['Intel Core i5', 'Intel Core i7', 'AMD Ryzen 5', 'AMD Ryzen 7', 'Apple M2'],
      rams: ['8GB', '16GB', '32GB'],
      discos: ['256GB SSD', '512GB SSD', '1TB SSD'],
      pantallas: ['13.3 pulgadas', '14 pulgadas', '15.6 pulgadas']
    };

    const camisetaSpecs = {
      tallas: ['S', 'M', 'L', 'XL'],
      materiales: ['100% Algodón', 'Poliéster deportivo', 'Mezcla Algodón/Poliéster']
    };

    // Prepare Cassandra insert query statement
    const cassandraQuery = `
      INSERT INTO inventario_por_producto (producto_id, bodega_id, cantidad, reservado, umbral_minimo, ultima_actualizacion)
      VALUES (?, ?, ?, ?, ?, toTimestamp(now()))
    `;

    let productsCount = 0;
    
    while (productsCount < totalProducts) {
      const mongoBatch = [];
      const cassandraBatchQueries = [];
      const currentBatchCount = Math.min(MONGO_BATCH_SIZE, totalProducts - productsCount);

      for (let j = 0; j < currentBatchCount; j++) {
        const globalIndex = productsCount + j;
        const pId = crypto.randomUUID();
        const sku = `PROD-${faker.string.alphanumeric(8).toUpperCase()}-${globalIndex}`;
        const nombre = faker.commerce.productName();
        const descripcion = `${faker.commerce.productDescription()}. SKU: ${sku}`;
        const marca = faker.company.name();
        
        // Price base
        const precioBase = parseFloat(faker.commerce.price({ min: 15000, max: 5000000, dec: 0 }));
        const precioDescuento = globalIndex % 4 === 0 ? Math.round(precioBase * 0.85) : null;
        
        // Random category
        const categoria = faker.helpers.arrayElement(categories);
        const tipo = categoria.startsWith('tecnologia/laptops') ? 'laptop' : (categoria.startsWith('ropa') ? 'camiseta' : (categoria.startsWith('libros') ? 'libro' : 'general'));

        // Attributes flexible structure based on type
        let detalles = {};
        if (tipo === 'laptop') {
          detalles = {
            procesador: faker.helpers.arrayElement(laptopSpecs.procesadores),
            ram_gb: faker.helpers.arrayElement(laptopSpecs.rams),
            almacenamiento: faker.helpers.arrayElement(laptopSpecs.discos),
            pantalla: faker.helpers.arrayElement(laptopSpecs.pantallas)
          };
        } else if (tipo === 'camiseta') {
          detalles = {
            talla: faker.helpers.arrayElement(camisetaSpecs.tallas),
            color: faker.color.human(),
            material: faker.helpers.arrayElement(camisetaSpecs.materiales)
          };
        } else if (tipo === 'libro') {
          detalles = {
            isbn: faker.commerce.isbn(),
            autor: faker.person.fullName(),
            paginas: faker.number.int({ min: 100, max: 1200 })
          };
        } else {
          detalles = {
            color: faker.color.human(),
            peso: `${faker.number.int({ min: 1, max: 10 })} kg`
          };
        }

        // MongoDB product structure
        mongoBatch.push({
          uuid: pId,
          sku,
          tipo,
          nombre,
          descripcion,
          categoria,
          marca,
          precio: {
            base: precioBase,
            descuento: precioDescuento,
            moneda: 'COP'
          },
          envio: {
            peso_kg: parseFloat(faker.number.float({ min: 0.1, max: 25.0, precision: 0.1 })),
            dimensiones: {
              alto: faker.number.int({ min: 5, max: 100 }),
              ancho: faker.number.int({ min: 5, max: 100 }),
              largo: faker.number.int({ min: 5, max: 100 })
            }
          },
          detalles,
          imagenes: [`https://picsum.photos/seed/${sku}/400/300`],
          activo: true,
          created_at: new Date()
        });

        // Cassandra stock: distribute product stock into 1 or 2 warehouses out of 10
        const numWarehouses = faker.number.int({ min: 1, max: 2 });
        const selectedWarehouses = faker.helpers.arrayElements(
          Array.from({ length: 10 }, (_, i) => `BODEGA-${String(i+1).padStart(3, '0')}`),
          numWarehouses
        );

        for (const bodega of selectedWarehouses) {
          const qty = faker.number.int({ min: 10, max: 1000 });
          cassandraBatchQueries.push({
            query: cassandraQuery,
            params: [cassandra.types.Uuid.fromString(pId), bodega, qty, 0, 5]
          });
        }

        // Save a sample of products in memory to populate orders
        if (sampleProducts.length < maxSampleProducts) {
          sampleProducts.push({
            uuid: pId,
            sku,
            nombre,
            precio_base: precioDescuento || precioBase
          });
        }
      }

      // Bulk write to MongoDB
      await mongoDb.collection('productos').insertMany(mongoBatch);

      // Execute Cassandra writes concurrently with pool size limiting
      const { executeConcurrent } = cassandra.concurrent;
      await executeConcurrent(cassandraClient, cassandraQuery, cassandraBatchQueries.map(q => q.params), {
        concurrencyLevel: CASSANDRA_CONCURRENCY
      });

      productsCount += currentBatchCount;
      if (productsCount % 100000 === 0) {
        console.log(`   👉 ${productsCount} productos y stocks insertados...`);
      }
    }
    console.log(`✅ 1,500,000 productos y stocks cargados exitosamente.`);

    // 5. Seed 500,000 Orders, Order Items, and Payments in PostgreSQL
    console.log('🛒 Generando 500,000 pedidos, detalles y pagos en PostgreSQL...');
    const totalOrders = 500000;
    
    const orderColumns = ['usuario_id', 'estado', 'total', 'moneda', 'direccion'];
    const itemColumns = ['pedido_id', 'producto_sku', 'nombre', 'cantidad', 'precio_unit'];
    const paymentColumns = ['pedido_id', 'metodo', 'estado', 'referencia', 'monto'];

    for (let i = 0; i < totalOrders; i += PG_BATCH_SIZE) {
      const orderRows = [];
      const orderItemsGroup = [];
      const orderPaymentsGroup = [];
      const currentBatchCount = Math.min(PG_BATCH_SIZE, totalOrders - i);

      for (let j = 0; j < currentBatchCount; j++) {
        const uId = faker.helpers.arrayElement(userIds);
        const estado = faker.helpers.arrayElement(['pagado', 'enviado', 'entregado', 'pendiente', 'cancelado']);
        
        // Generate random items (1 to 4 items)
        const numItems = faker.number.int({ min: 1, max: 4 });
        const items = [];
        let orderTotal = 0;

        for (let k = 0; k < numItems; k++) {
          const prod = faker.helpers.arrayElement(sampleProducts);
          const cantidad = faker.number.int({ min: 1, max: 3 });
          orderTotal += prod.precio_base * cantidad;
          
          items.push({
            sku: prod.sku,
            nombre: prod.nombre,
            cantidad,
            precio_unit: prod.precio_base
          });
        }

        const direccion = {
          direccion: faker.location.streetAddress(),
          ciudad: faker.helpers.arrayElement(['Bogotá', 'Medellín', 'Cali', 'Barranquilla'])
        };

        orderRows.push([
          uId,
          estado,
          orderTotal,
          'COP',
          JSON.stringify(direccion)
        ]);

        orderItemsGroup.push(items);

        // Payment setup
        const metodoPago = faker.helpers.arrayElement(['tarjeta', 'PSE', 'efectivo']);
        const estadoPago = estado === 'cancelado' ? 'rechazado' : (estado === 'pendiente' ? 'pendiente' : 'aprobado');
        const referencia = `PAY-${faker.string.alphanumeric(10).toUpperCase()}`;

        orderPaymentsGroup.push({
          metodo: metodoPago,
          estado: estadoPago,
          referencia,
          monto: orderTotal
        });
      }

      // Insert PG orders and retrieve auto-generated UUIDs
      const orderIds = await pgBulkInsert(pgClient, 'pedidos', orderColumns, orderRows, 'pedido_id');

      const itemRowsToInsert = [];
      const paymentRowsToInsert = [];

      for (let j = 0; j < orderIds.length; j++) {
        const orderId = orderIds[j];
        
        // Map items
        const items = orderItemsGroup[j];
        for (const item of items) {
          itemRowsToInsert.push([
            orderId,
            item.sku,
            item.nombre,
            item.cantidad,
            item.precio_unit
          ]);
        }

        // Map payment
        const payment = orderPaymentsGroup[j];
        paymentRowsToInsert.push([
          orderId,
          payment.metodo,
          payment.estado,
          payment.referencia,
          payment.monto
        ]);
      }

      // Bulk insert items and payments in PG
      await pgBulkInsert(pgClient, 'items_pedido', itemColumns, itemRowsToInsert);
      await pgBulkInsert(pgClient, 'pagos', paymentColumns, paymentRowsToInsert);

      if ((i + PG_BATCH_SIZE) % 50000 === 0) {
        console.log(`   👉 ${i + PG_BATCH_SIZE} pedidos insertados con items y pagos...`);
      }
    }
    console.log('✅ 500,000 pedidos, detalles y pagos cargados exitosamente.');

    // 6. Seed Test Sessions in Redis
    console.log('🔑 Generando sesiones de prueba en Redis...');
    for (let i = 0; i < 5; i++) {
      const testSessionToken = `token_de_prueba_redis_${i}`;
      const sessionKey = `session:${testSessionToken}`;
      const uId = userIds[i];
      const userMail = `usuario${i}@compraya.com`;
      const userName = userRows[i][3]; // nombre_completo from rows

      await redisClient.hSet(sessionKey, {
        user_id: uId,
        email: userMail,
        nombre_completo: userName
      });
      await redisClient.expire(sessionKey, 1800); // 30 minutes
    }
    console.log('✅ Sesiones de prueba configuradas.');

    // Print summary stats
    const totalDuration = ((Date.now() - totalStart) / 1000).toFixed(2);
    console.log(`\n🎉 ¡Siembra distribuida completada con éxito!`);
    console.log(`⏱️  Tiempo total de ejecución: ${totalDuration} segundos.`);
    console.log(`📊 Total Registros Creados:`);
    console.log(`   - Usuarios (PostgreSQL): 5,000`);
    console.log(`   - Productos (MongoDB): ${totalProducts}`);
    console.log(`   - Inventarios (Cassandra): ~${totalProducts * 1.5}`);
    console.log(`   - Pedidos (PostgreSQL): ${totalOrders}`);
    console.log(`   - Items Pedidos (PostgreSQL): ~${totalOrders * 2.5}`);
    console.log(`   - Pagos (PostgreSQL): ${totalOrders}`);
    console.log(`   - Sesiones Demo (Redis): 5`);

  } catch (err) {
    console.error('❌ Error fatal durante la siembra de base de datos:', err);
  } finally {
    if (pgClient) pgClient.release();
    await pgPool.end();
    await mongoClient.close();
    await cassandraClient.shutdown();
    await redisClient.quit();
  }
}

seed();
