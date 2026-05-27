const { getMongoDb, getRedisClient } = require('../database/db');
const { trackExecution } = require('../database/tracker');
const { ObjectId } = require('mongodb');
const InventarioRepository = require('./InventarioRepository');

class ProductoRepository {
  /**
   * Retrieves products with pagination, search (name, SKU, description), and category filters.
   * Integrates Redis caching for page 1 of category filters.
   * @param {Object} params Filters, search, pagination config
   * @returns {Promise<{data: Array, total: number, page: number, limit: number, queries: Array}>}
   */
  async findWithPagination({ search = '', category = null, page = 1, limit = 12 }) {
    const skip = (page - 1) * limit;
    const redis = getRedisClient();
    
    // Caching strategy: Only cache page 1 of category queries without search filters
    const isCacheable = category && page === 1 && (!search || search.trim() === '');
    const cacheKey = `catalogo:${category}`;

    if (isCacheable) {
      try {
        const cachedData = await trackExecution('Redis', `GET ${cacheKey}`, () => {
          return redis.get(cacheKey);
        });
        
        if (cachedData) {
          const parsed = JSON.parse(cachedData);
          return {
            data: parsed.data,
            total: parsed.total,
            page: 1,
            limit,
            queries: [] // logged automatically via trackExecution
          };
        }
      } catch (err) {
        console.error('Redis catalog cache read error:', err.message);
      }
    }

    // Build MongoDB query filter
    const filter = {};
    if (category) {
      // Direct category match
      filter.categoria = category;
    }
    if (search && search.trim() !== '') {
      const regex = new RegExp(search.trim(), 'i');
      filter.$or = [
        { nombre: regex },
        { sku: regex },
        { descripcion: regex }
      ];
    }

    const db = getMongoDb();

    // 1. Get total count
    const total = await trackExecution('MongoDB', `countDocuments productos with filter ${JSON.stringify(filter)}`, () => {
      return db.collection('productos').countDocuments(filter);
    });

    // 2. Fetch paginated products
    const products = await trackExecution('MongoDB', `find productos (skip: ${skip}, limit: ${limit})`, () => {
      return db.collection('productos')
        .find(filter)
        .sort({ created_at: -1, _id: 1 })
        .skip(skip)
        .limit(limit)
        .toArray();
    });

    // Format products for frontend compatibility (map _id to string or uuid as id)
    const formattedProducts = products.map(p => ({
      id: p.uuid || p._id.toString(), // use uuid or _id string representation
      _id: p._id.toString(),
      uuid: p.uuid,
      sku: p.sku,
      tipo: p.tipo,
      nombre: p.nombre,
      descripcion: p.descripcion,
      categoria: p.categoria,
      categoria_nombre: p.categoria,
      marca: p.marca,
      precio_base: p.precio?.base || 0,
      precio_descuento: p.precio?.descuento || null,
      moneda: p.precio?.moneda || 'COP',
      imagen_url: p.imagenes?.[0] || `https://picsum.photos/seed/${p.sku}/400/300`,
      stock_total: p.stock_total || 0, // Cassandra stock can be loaded dynamically, or keep MongoDB stock as fallback
      atributos: p.detalles || {}
    }));

    // Load stocks in parallel from Cassandra for the returned catalog page products
    await Promise.all(formattedProducts.map(async (p) => {
      if (p.uuid) {
        try {
          p.stock_total = await InventarioRepository.getAvailableStock(p.uuid);
        } catch (e) {
          console.error(`Error loading stock for product ${p.sku}:`, e.message);
          p.stock_total = 0;
        }
      }
    }));

    const result = {
      data: formattedProducts,
      total,
      page,
      limit,
      queries: []
    };

    // Store in cache if eligible
    if (isCacheable) {
      try {
        await trackExecution('Redis', `SETEX ${cacheKey} 600`, () => {
          return redis.setEx(cacheKey, 600, JSON.stringify({ data: formattedProducts, total }));
        });
      } catch (err) {
        console.error('Redis catalog cache write error:', err.message);
      }
    }

    return result;
  }

  /**
   * Finds a single product by MongoDB ID or UUID.
   * @param {string} id 
   * @returns {Promise<{data: Object|null, queries: Array}>}
   */
  async getById(id) {
    const db = getMongoDb();
    const filter = {};
    
    if (ObjectId.isValid(id)) {
      filter._id = new ObjectId(id);
    } else {
      filter.uuid = id;
    }

    const product = await trackExecution('MongoDB', `findOne productos by id/uuid: ${id}`, () => {
      return db.collection('productos').findOne(filter);
    });

    if (!product) {
      return { data: null, queries: [] };
    }

    let stockTotal = 0;
    if (product.uuid) {
      try {
        stockTotal = await InventarioRepository.getAvailableStock(product.uuid);
      } catch (e) {
        console.error(`Error loading stock for product details ID=${id}:`, e.message);
      }
    }

    return {
      data: {
        id: product.uuid || product._id.toString(),
        _id: product._id.toString(),
        uuid: product.uuid,
        sku: product.sku,
        tipo: product.tipo,
        nombre: product.nombre,
        descripcion: product.descripcion,
        categoria: product.categoria,
        categoria_nombre: product.categoria,
        marca: product.marca,
        precio_base: product.precio?.base || 0,
        precio_descuento: product.precio?.descuento || null,
        moneda: product.precio?.moneda || 'COP',
        imagen_url: product.imagenes?.[0] || `https://picsum.photos/seed/${product.sku}/400/300`,
        stock_total: stockTotal,
        atributos: product.detalles || {}
      },
      queries: []
    };
  }

  /**
   * Finds a product by SKU.
   * @param {string} sku 
   * @returns {Promise<{data: Object|null, queries: Array}>}
   */
  async getBySku(sku) {
    const db = getMongoDb();
    const product = await trackExecution('MongoDB', `findOne productos by sku: ${sku}`, () => {
      return db.collection('productos').findOne({ sku });
    });

    if (!product) {
      return { data: null, queries: [] };
    }

    let stockTotal = 0;
    if (product.uuid) {
      try {
        stockTotal = await InventarioRepository.getAvailableStock(product.uuid);
      } catch (e) {
        console.error(`Error loading stock for product details SKU=${sku}:`, e.message);
      }
    }

    return {
      data: {
        id: product.uuid || product._id.toString(),
        _id: product._id.toString(),
        uuid: product.uuid,
        sku: product.sku,
        tipo: product.tipo,
        nombre: product.nombre,
        descripcion: product.descripcion,
        categoria: product.categoria,
        categoria_nombre: product.categoria,
        marca: product.marca,
        precio_base: product.precio?.base || 0,
        precio_descuento: product.precio?.descuento || null,
        moneda: product.precio?.moneda || 'COP',
        imagen_url: product.imagenes?.[0] || `https://picsum.photos/seed/${product.sku}/400/300`,
        stock_total: stockTotal,
        atributos: product.detalles || {}
      },
      queries: []
    };
  }

  /**
   * Extracts distinct categories from the MongoDB products.
   * @returns {Promise<{data: Array, queries: Array}>}
   */
  async getCategories() {
    const db = getMongoDb();
    const categories = await trackExecution('MongoDB', 'distinct productos.categoria', () => {
      return db.collection('productos').distinct('categoria');
    });

    const formatted = categories.map(cat => ({
      id: cat, // path is the ID, e.g. "tecnologia/laptops"
      nombre: cat.split('/').map(w => w.charAt(0).toUpperCase() + w.slice(1)).join(' -> '),
      descripcion: `Productos en la categoría ${cat}`
    }));

    return {
      data: formatted,
      queries: []
    };
  }

  /**
   * Inserts a single product document.
   * @param {Object} p Product details
   * @returns {Promise<{data: Object, queries: Array}>}
   */
  async create({ uuid, sku, tipo, nombre, descripcion, categoria, marca, precio, envio, detalles, imagenes, activo = true }) {
    const db = getMongoDb();
    const doc = {
      uuid,
      sku,
      tipo,
      nombre,
      descripcion,
      categoria,
      marca,
      precio,
      envio,
      detalles,
      imagenes,
      activo,
      created_at: new Date()
    };

    const res = await trackExecution('MongoDB', `insertOne productos SKU: ${sku}`, () => {
      return db.collection('productos').insertOne(doc);
    });

    return {
      data: { id: doc.uuid, ...doc, _id: res.insertedId.toString() },
      queries: []
    };
  }
}

module.exports = new ProductoRepository();
