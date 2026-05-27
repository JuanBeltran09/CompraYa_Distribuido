const { getCassandraClient } = require('../database/db');
const { trackExecution } = require('../database/tracker');
const ProductoRepository = require('./ProductoRepository');

class CarritoRepository {
  /**
   * Fetches all products in a user's cart from Cassandra and joins stock from inventario_por_producto.
   * @param {string} userId UUID of the user
   * @returns {Promise<{data: Array, queries: Array}>}
   */
  async getCartByUserId(userId) {
    const client = getCassandraClient();
    const query = 'SELECT producto_id, nombre, cantidad, precio_unit, imagen_url, agregado_en FROM carrito_por_usuario WHERE usuario_id = ?';
    
    const result = await trackExecution('Cassandra', `SELECT FROM carrito_por_usuario WHERE usuario_id = ${userId}`, () => {
      return client.execute(query, [userId], { prepare: true });
    });

    const items = [];
    for (const row of result.rows) {
      const prodId = row.producto_id;
      
      // Query inventory stock dynamically for this product across all warehouses
      const stockQuery = 'SELECT cantidad, reservado FROM inventario_por_producto WHERE producto_id = ?';
      const stockRes = await trackExecution('Cassandra', `SELECT FROM inventario_por_producto FOR stock: ${prodId}`, () => {
        return client.execute(stockQuery, [prodId], { prepare: true });
      });

      let stockTotal = 0;
      for (const stockRow of stockRes.rows) {
        stockTotal += (stockRow.cantidad || 0); // available stock = quantity sum
      }

      const price = parseFloat(row.precio_unit.toString());

      items.push({
        producto_id: prodId.toString(),
        nombre: row.nombre,
        cantidad: row.cantidad,
        precio_base: price, // matched to frontend state
        precio_descuento: null,
        precio_unit: price,
        imagen_url: row.imagen_url,
        stock_total: stockTotal,
        agregado_en: row.agregado_en
      });
    }

    return {
      data: items,
      queries: []
    };
  }

  /**
   * Adds a product to the cart in Cassandra, incrementing quantity if it exists.
   * Fetches product details from MongoDB to store denormalized attributes.
   * @param {string} userId UUID of the user
   * @param {string} productId UUID of the product
   * @param {number} cantidad Quantity to add
   * @returns {Promise<{data: Object, queries: Array}>}
   */
  async addOrIncrementItem(userId, productId, cantidad) {
    const client = getCassandraClient();

    // 1. Check if the item already exists in the user's cart
    const checkQuery = 'SELECT cantidad FROM carrito_por_usuario WHERE usuario_id = ? AND producto_id = ?';
    const checkRes = await trackExecution('Cassandra', `SELECT qty FROM carrito_por_usuario WHERE user=${userId} AND prod=${productId}`, () => {
      return client.execute(checkQuery, [userId, productId], { prepare: true });
    });

    let newQty = cantidad;
    if (checkRes.rows.length > 0) {
      newQty += checkRes.rows[0].cantidad;
    }

    // 2. Retrieve product metadata from MongoDB
    const { data: product } = await ProductoRepository.getById(productId);
    if (!product) {
      throw new Error('Producto no encontrado en el catálogo.');
    }

    const price = product.precio_descuento ? parseFloat(product.precio_descuento) : parseFloat(product.precio_base);

    // 3. Upsert denormalized document in Cassandra
    const insertQuery = `
      INSERT INTO carrito_por_usuario (usuario_id, producto_id, nombre, cantidad, precio_unit, imagen_url, agregado_en)
      VALUES (?, ?, ?, ?, ?, ?, toTimestamp(now()))
    `;
    const params = [
      userId,
      productId,
      product.nombre,
      newQty,
      price,
      product.imagen_url
    ];

    await trackExecution('Cassandra', `INSERT INTO carrito_por_usuario user=${userId} prod=${productId} qty=${newQty}`, () => {
      return client.execute(insertQuery, params, { prepare: true });
    });

    return {
      data: {
        usuario_id: userId,
        producto_id: productId,
        cantidad: newQty
      },
      queries: []
    };
  }

  /**
   * Sets the exact quantity of a product in the user's cart in Cassandra.
   * @param {string} userId UUID of the user
   * @param {string} productId UUID of the product
   * @param {number} cantidad Exact quantity
   * @returns {Promise<{data: Object, queries: Array}>}
   */
  async setItemQuantity(userId, productId, cantidad) {
    const client = getCassandraClient();

    // Retrieve product metadata from MongoDB
    const { data: product } = await ProductoRepository.getById(productId);
    if (!product) {
      throw new Error('Producto no encontrado en el catálogo.');
    }

    const price = product.precio_descuento ? parseFloat(product.precio_descuento) : parseFloat(product.precio_base);

    const insertQuery = `
      INSERT INTO carrito_por_usuario (usuario_id, producto_id, nombre, cantidad, precio_unit, imagen_url, agregado_en)
      VALUES (?, ?, ?, ?, ?, ?, toTimestamp(now()))
    `;
    const params = [
      userId,
      productId,
      product.nombre,
      cantidad,
      price,
      product.imagen_url
    ];

    await trackExecution('Cassandra', `INSERT INTO carrito_por_usuario (set quantity) user=${userId} prod=${productId} qty=${cantidad}`, () => {
      return client.execute(insertQuery, params, { prepare: true });
    });

    return {
      data: {
        usuario_id: userId,
        producto_id: productId,
        cantidad: cantidad
      },
      queries: []
    };
  }

  /**
   * Removes a single product from the user's cart.
   * @param {string} userId UUID of the user
   * @param {string} productId UUID of the product
   * @returns {Promise<{queries: Array}>}
   */
  async removeItem(userId, productId) {
    const client = getCassandraClient();
    const query = 'DELETE FROM carrito_por_usuario WHERE usuario_id = ? AND producto_id = ?';

    await trackExecution('Cassandra', `DELETE FROM carrito_por_usuario user=${userId} prod=${productId}`, () => {
      return client.execute(query, [userId, productId], { prepare: true });
    });

    return { queries: [] };
  }

  /**
   * Clears the user's cart completely.
   * @param {string} userId UUID of the user
   * @returns {Promise<{queries: Array}>}
   */
  async clearCart(userId) {
    const client = getCassandraClient();
    const query = 'DELETE FROM carrito_por_usuario WHERE usuario_id = ?';

    await trackExecution('Cassandra', `DELETE FROM carrito_por_usuario (clear) user=${userId}`, () => {
      return client.execute(query, [userId], { prepare: true });
    });

    return { queries: [] };
  }
}

module.exports = new CarritoRepository();
