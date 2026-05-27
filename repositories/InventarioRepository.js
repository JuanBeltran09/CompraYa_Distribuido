const { getCassandraClient } = require('../database/db');
const { trackExecution } = require('../database/tracker');
const { types } = require('cassandra-driver');

const Uuid = types.Uuid;

class InventarioRepository {
  /**
   * Retrieves stock levels for a product across all warehouses.
   * @param {string} productId UUID of the product
   * @returns {Promise<{data: Array, queries: Array}>}
   */
  async getInventoryByProductId(productId) {
    const client = getCassandraClient();
    const query = 'SELECT bodega_id, cantidad, reservado, umbral_minimo, ultima_actualizacion FROM inventario_por_producto WHERE producto_id = ?';
    
    const prodUuid = Uuid.fromString(productId);

    const result = await trackExecution('Cassandra', `SELECT FROM inventario_por_producto WHERE product=${productId}`, () => {
      return client.execute(query, [prodUuid], { prepare: true });
    });

    const warehouses = result.rows.map(row => ({
      bodega_id: row.bodega_id,
      cantidad: row.cantidad,
      reservado: row.reservado || 0,
      umbral_minimo: row.umbral_minimo || 0,
      ultima_actualizacion: row.ultima_actualizacion
    }));

    return {
      data: warehouses,
      queries: []
    };
  }

  /**
   * Checks total available stock across all warehouses.
   * @param {string} productId UUID of the product
   * @returns {Promise<number>} Total available stock units
   */
  async getAvailableStock(productId) {
    const { data: warehouses } = await this.getInventoryByProductId(productId);
    // Available stock = sum of (cantidad - reservado)
    return warehouses.reduce((sum, w) => sum + Math.max(0, w.cantidad - w.reservado), 0);
  }

  /**
   * Deducts a specific quantity of a product from the warehouses in Cassandra.
   * Deducts from the warehouses with available stock (greedy strategy).
   * @param {string} productId UUID of the product
   * @param {number} quantity Total units to deduct
   * @returns {Promise<void>}
   */
  async deductStock(productId, quantity) {
    const client = getCassandraClient();
    const { data: warehouses } = await this.getInventoryByProductId(productId);

    const prodUuid = Uuid.fromString(productId);

    // Filter warehouses that have stock and sort descending by available stock
    const sortedWarehouses = warehouses
      .map(w => ({ ...w, available: Math.max(0, w.cantidad - w.reservado) }))
      .filter(w => w.available > 0)
      .sort((a, b) => b.available - a.available);

    const totalAvailable = sortedWarehouses.reduce((sum, w) => sum + w.available, 0);
    if (totalAvailable < quantity) {
      throw new Error(`Stock insuficiente para el producto ${productId}. Solicitado: ${quantity}, Disponible: ${totalAvailable}`);
    }

    let remainingToDeduct = quantity;
    for (const w of sortedWarehouses) {
      if (remainingToDeduct <= 0) break;

      const deductFromThisWarehouse = Math.min(w.available, remainingToDeduct);
      const newCantidad = w.cantidad - deductFromThisWarehouse;

      const updateQuery = `
        UPDATE inventario_por_producto 
        SET cantidad = ?, ultima_actualizacion = toTimestamp(now()) 
        WHERE producto_id = ? AND bodega_id = ?
      `;

      await trackExecution('Cassandra', `UPDATE inventario_por_producto (deduct ${deductFromThisWarehouse} from ${w.bodega_id}, new qty: ${newCantidad})`, () => {
        return client.execute(updateQuery, [newCantidad, prodUuid, w.bodega_id], { prepare: true });
      });

      remainingToDeduct -= deductFromThisWarehouse;
    }
  }

  /**
   * Sets/Inserts stock for a product in a specific warehouse (used for seeding).
   * @param {string} productId UUID of the product
   * @param {string} bodegaId Warehouse code
   * @param {number} cantidad Total stock units
   * @param {number} reservado Reserved units
   * @param {number} umbralMinimo Minimum threshold level
   * @returns {Promise<void>}
   */
  async setStock(productId, bodegaId, cantidad, reservado = 0, umbralMinimo = 5) {
    const client = getCassandraClient();
    const query = `
      INSERT INTO inventario_por_producto (producto_id, bodega_id, cantidad, reservado, umbral_minimo, ultima_actualizacion)
      VALUES (?, ?, ?, ?, ?, toTimestamp(now()))
    `;
    
    const prodUuid = Uuid.fromString(productId);
    const params = [prodUuid, bodegaId, cantidad, reservado, umbralMinimo];

    await trackExecution('Cassandra', `INSERT inventario_por_producto prod=${productId} bodega=${bodegaId} qty=${cantidad}`, () => {
      return client.execute(query, params, { prepare: true });
    });
  }
}

module.exports = new InventarioRepository();
