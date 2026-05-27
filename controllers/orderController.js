const PedidoRepository = require('../repositories/PedidoRepository');

class OrderController {
  /**
   * Run the checkout transaction (Create Order, Register Items, Deduct Stock, Register Payment, Clear Cart).
   * Path: POST /api/checkout
   */
  async checkout(req, res) {
    const { direccion_entrega, metodo_pago } = req.body;

    if (!direccion_entrega || !direccion_entrega.direccion || !direccion_entrega.ciudad || !metodo_pago) {
      return res.status(400).json({
        success: false,
        message: 'Por favor, proporciona una dirección de entrega completa y un método de pago válido.'
      });
    }

    try {
      // Execute the coordinated distributed checkout transaction
      const { data: result } = await PedidoRepository.createCheckoutOrder({
        userId: req.user.id,
        direccionEntrega: direccion_entrega,
        metodoPago: metodo_pago
      });

      res.status(201).json({
        success: true,
        message: 'Pedido realizado y pagado con éxito.',
        data: {
          order: result.order,
          payment: result.payment
        }
      });

    } catch (err) {
      console.error('Error during checkout transaction:', err.message);
      res.status(500).json({
        success: false,
        message: err.message || 'Ocurrió un error al procesar el checkout.'
      });
    }
  }

  /**
   * Get historical orders with items and payments.
   * Path: GET /api/pedidos
   */
  async getOrders(req, res) {
    try {
      const { data } = await PedidoRepository.getOrdersByUserId(req.user.id);

      res.status(200).json({
        success: true,
        data
      });
    } catch (err) {
      console.error('Error fetching orders list:', err);
      res.status(500).json({
        success: false,
        message: 'Error al obtener el historial de pedidos.'
      });
    }
  }
}

module.exports = new OrderController();
