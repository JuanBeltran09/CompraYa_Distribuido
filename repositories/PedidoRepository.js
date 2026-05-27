const { trackedQuery, trackedTransaction } = require('../database/db');
const CarritoRepository = require('./CarritoRepository');
const InventarioRepository = require('./InventarioRepository');

class PedidoRepository {
  /**
   * Retrieves all orders for a specific user, along with their items and payments, from PostgreSQL.
   * Groups the results by order UUID.
   * @param {string} userId UUID of the user
   * @returns {Promise<{data: Array, queries: Array}>}
   */
  async getOrdersByUserId(userId) {
    const sql = `
      SELECT o.pedido_id, o.estado, o.total, o.moneda, o.direccion, o.creado_en,
             i.producto_sku, i.nombre as nombre_producto, i.cantidad, i.precio_unit,
             p.metodo as pago_metodo, p.estado as pago_estado, p.referencia as pago_referencia, p.procesado_en as pago_fecha
      FROM pedidos o
      LEFT JOIN items_pedido i ON o.pedido_id = i.pedido_id
      LEFT JOIN pagos p ON o.pedido_id = p.pedido_id
      WHERE o.usuario_id = $1
      ORDER BY o.creado_en DESC, i.item_id ASC
    `;
    const result = await trackedQuery(sql, [userId], 'Fetch Order History with Details');
    
    // Group flat rows by order UUID
    const ordersMap = new Map();
    for (const row of result.rows) {
      const orderId = row.pedido_id;
      if (!ordersMap.has(orderId)) {
        ordersMap.set(orderId, {
          id: orderId,
          estado: row.estado,
          total: parseFloat(row.total),
          moneda: row.moneda,
          direccion_entrega: row.direccion, // Map to frontend name expectations
          creado_en: row.creado_en,
          pago: {
            metodo: row.pago_metodo,
            estado: row.pago_estado,
            referencia: row.pago_referencia,
            fecha: row.pago_fecha
          },
          items: []
        });
      }
      if (row.producto_sku) {
        ordersMap.get(orderId).items.push({
          sku: row.producto_sku,
          nombre: row.nombre_producto,
          cantidad: row.cantidad,
          precio_unitario: parseFloat(row.precio_unit)
        });
      }
    }

    return {
      data: Array.from(ordersMap.values()),
      queries: [result]
    };
  }

  /**
   * Performs a distributed checkout transaction:
   * 1. Fetches active cart items from Cassandra.
   * 2. Validates inventory levels in Cassandra.
   * 3. Creates the Order, Items, and Payment records in PostgreSQL in a single ACID transaction.
   * 4. Deducts stock in Cassandra.
   * 5. Clears the user's cart in Cassandra.
   * @param {Object} checkoutConfig Configuration including user, shipping address, and payment method
   * @returns {Promise<{data: Object, queries: Array, durationMs: number}>}
   */
  async createCheckoutOrder({ userId, direccionEntrega, metodoPago }) {
    // 1. Fetch active cart from Cassandra
    const { data: cartItems } = await CarritoRepository.getCartByUserId(userId);
    if (!cartItems || cartItems.length === 0) {
      throw new Error('El carrito de compras está vacío.');
    }

    // 2. Validate Cassandra stock levels before committing to PostgreSQL
    for (const item of cartItems) {
      const available = await InventarioRepository.getAvailableStock(item.producto_id);
      if (available < item.cantidad) {
        throw new Error(`Stock insuficiente para "${item.nombre}". Disponible: ${available}, Requerido: ${item.cantidad}`);
      }
    }

    // Calculate total order cost
    const total = cartItems.reduce((sum, item) => sum + (item.precio_unit * item.cantidad), 0);

    // 3. PostgreSQL ACID Transaction (Create Order, Items, Payment)
    const txResult = await trackedTransaction(async (q) => {
      // Create Order
      const orderSql = `
        INSERT INTO pedidos (usuario_id, estado, total, direccion)
        VALUES ($1, $2, $3, $4)
        RETURNING pedido_id, usuario_id, estado, total, direccion, creado_en
      `;
      const orderRes = await q(
        orderSql, 
        [userId, 'pagado', total, JSON.stringify(direccionEntrega)], 
        'Create SQL Order Record'
      );
      const orderId = orderRes.rows[0].pedido_id;

      // Create Order Items
      for (const item of cartItems) {
        const itemSql = `
          INSERT INTO items_pedido (pedido_id, producto_sku, nombre, cantidad, precio_unit)
          VALUES ($1, $2, $3, $4, $5)
        `;
        await q(
          itemSql, 
          [orderId, item.sku || 'N/A', item.nombre, item.cantidad, item.precio_unit], 
          'Insert SQL Order Item'
        );
      }

      // Create Payment
      const refCode = 'PAY-' + Math.random().toString(36).substring(2, 11).toUpperCase();
      const paymentSql = `
        INSERT INTO pagos (pedido_id, metodo, estado, referencia, monto)
        VALUES ($1, $2, $3, $4, $5)
        RETURNING pago_id, referencia, metodo, estado, monto
      `;
      const paymentRes = await q(
        paymentSql, 
        [orderId, metodoPago, 'aprobado', refCode, total], 
        'Register SQL Payment'
      );

      return {
        order: orderRes.rows[0],
        payment: paymentRes.rows[0]
      };
    }, 'PostgreSQL Checkout Transaction');

    // 4. Deduct Stock in Cassandra (since SQL write was committed successfully)
    for (const item of cartItems) {
      await InventarioRepository.deductStock(item.producto_id, item.cantidad);
    }

    // 5. Clear Cart in Cassandra
    await CarritoRepository.clearCart(userId);

    return {
      data: {
        order: txResult.result.order,
        payment: txResult.result.payment
      },
      durationMs: txResult.durationMs,
      queries: txResult.queries // includes inner SQL queries tracked
    };
  }
}

module.exports = new PedidoRepository();
