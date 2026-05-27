const CarritoRepository = require('../repositories/CarritoRepository');
const ProductoRepository = require('../repositories/ProductoRepository');

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const isValidUuid = (id) => typeof id === 'string' && UUID_REGEX.test(id);

class CartController {
  /**
   * Get the active user's cart from Cassandra.
   * Path: GET /api/carrito
   */
  async getCart(req, res) {
    try {
      const { data } = await CarritoRepository.getCartByUserId(req.user.id);

      res.status(200).json({
        success: true,
        data
      });
    } catch (err) {
      console.error('Error fetching cart:', err);
      res.status(500).json({
        success: false,
        message: 'Error al obtener el carrito de compras.'
      });
    }
  }

  /**
   * Add a product or increment its quantity in the Cassandra cart.
   * Path: POST /api/carrito/items
   */
  async addItem(req, res) {
    const { producto_id, cantidad } = req.body;
    const qty = parseInt(cantidad || 1);

    if (!producto_id || !isValidUuid(producto_id) || isNaN(qty) || qty <= 0) {
      return res.status(400).json({
        success: false,
        message: 'Producto o cantidad inválida.'
      });
    }

    try {
      // 1. Verify product exists in MongoDB catalog
      const { data: product } = await ProductoRepository.getById(producto_id);

      if (!product) {
        return res.status(404).json({
          success: false,
          message: 'El producto seleccionado no existe.'
        });
      }

      // 2. Perform Cassandra Cart upsert/increment
      const { data: cartItem } = await CarritoRepository.addOrIncrementItem(
        req.user.id,
        producto_id,
        qty
      );

      res.status(200).json({
        success: true,
        message: `Se agregaron ${qty} unidades de "${product.nombre}" al carrito.`,
        data: cartItem
      });
    } catch (err) {
      console.error('Error adding to cart:', err);
      res.status(500).json({
        success: false,
        message: 'Error al agregar el producto al carrito.'
      });
    }
  }

  /**
   * Set specific quantity of a product in the Cassandra cart.
   * Path: PUT /api/carrito/items/:producto_id
   */
  async updateQuantity(req, res) {
    const { producto_id } = req.params;
    const { cantidad } = req.body;
    const qty = parseInt(cantidad);

    if (!producto_id || !isValidUuid(producto_id) || isNaN(qty) || qty <= 0) {
      return res.status(400).json({
        success: false,
        message: 'Parámetros inválidos o cantidad incorrecta.'
      });
    }

    try {
      const { data: product } = await ProductoRepository.getById(producto_id);

      if (!product) {
        return res.status(404).json({
          success: false,
          message: 'El producto no existe.'
        });
      }

      const { data: cartItem } = await CarritoRepository.setItemQuantity(
        req.user.id,
        producto_id,
        qty
      );

      res.status(200).json({
        success: true,
        message: 'Cantidad actualizada correctamente.',
        data: cartItem
      });
    } catch (err) {
      console.error('Error updating cart quantity:', err);
      res.status(500).json({
        success: false,
        message: 'Error al actualizar cantidad en el carrito.'
      });
    }
  }

  /**
   * Remove an item from the Cassandra cart.
   * Path: DELETE /api/carrito/items/:producto_id
   */
  async removeItem(req, res) {
    const { producto_id } = req.params;
    
    if (!producto_id || !isValidUuid(producto_id)) {
      return res.status(400).json({
        success: false,
        message: 'Identificador de producto inválido.'
      });
    }

    try {
      await CarritoRepository.removeItem(req.user.id, producto_id);

      res.status(200).json({
        success: true,
        message: 'Producto removido del carrito.'
      });
    } catch (err) {
      console.error('Error removing cart item:', err);
      res.status(500).json({
        success: false,
        message: 'Error al remover producto del carrito.'
      });
    }
  }

  /**
   * Synchronize guest local cart to the Cassandra cart upon login.
   * Receives an array of { producto_id, cantidad } and batch inserts/upserts them.
   * Path: POST /api/carrito/sync
   */
  async syncCart(req, res) {
    const { items } = req.body;
    
    if (!Array.isArray(items)) {
      return res.status(400).json({
        success: false,
        message: 'La lista de ítems a sincronizar debe ser un arreglo.'
      });
    }

    try {
      for (const item of items) {
        const prodId = item.producto_id;
        const qty = parseInt(item.cantidad);
        if (prodId && isValidUuid(prodId) && !isNaN(qty) && qty > 0) {
          await CarritoRepository.addOrIncrementItem(
            req.user.id,
            prodId,
            qty
          );
        } else {
          console.warn(`[Sync Cart] Ignorando item inválido o con ID de legado: ${prodId}`);
        }
      }

      // Fetch the final merged cart from Cassandra to return
      const { data: finalCart } = await CarritoRepository.getCartByUserId(req.user.id);

      res.status(200).json({
        success: true,
        message: 'Carrito sincronizado exitosamente.',
        data: finalCart
      });
    } catch (err) {
      console.error('Error syncing cart:', err);
      res.status(500).json({
        success: false,
        message: 'Error al sincronizar el carrito de compras.'
      });
    }
  }
}

module.exports = new CartController();
