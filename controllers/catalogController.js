const ProductoRepository = require('../repositories/ProductoRepository');
const InventarioRepository = require('../repositories/InventarioRepository');

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const isValidUuid = (id) => typeof id === 'string' && UUID_REGEX.test(id);

class CatalogController {
  /**
   * Fetch distinct categories from MongoDB.
   */
  async getCategories(req, res) {
    try {
      const { data } = await ProductoRepository.getCategories();
      res.status(200).json({
        success: true,
        data
      });
    } catch (err) {
      console.error('Error fetching categories:', err);
      res.status(500).json({
        success: false,
        message: 'Error al obtener las categorías.'
      });
    }
  }

  /**
   * Fetch paginated and filtered list of products from MongoDB.
   * Path: GET /api/productos?categoria=&busqueda=&pagina=
   */
  async getProducts(req, res) {
    // Map the new requested query parameters
    const category = req.query.categoria || null;
    const search = req.query.busqueda || '';
    const page = req.query.pagina ? parseInt(req.query.pagina) : 1;
    const limit = req.query.limit ? parseInt(req.query.limit) : 12;

    try {
      const { data, total, page: activePage, limit: activeLimit } = 
        await ProductoRepository.findWithPagination({
          search,
          category,
          page,
          limit
        });

      res.status(200).json({
        success: true,
        data,
        pagination: {
          total_items: total,
          total_pages: Math.ceil(total / activeLimit),
          current_page: activePage,
          limit: activeLimit
        }
      });
    } catch (err) {
      console.error('Error fetching products:', err);
      res.status(500).json({
        success: false,
        message: 'Error al obtener los productos del catálogo.'
      });
    }
  }

  /**
   * Fetch product details by its unique SKU.
   * Path: GET /api/productos/:sku
   */
  async getProductBySku(req, res) {
    const sku = req.params.sku;
    
    if (!sku) {
      return res.status(400).json({
        success: false,
        message: 'SKU de producto no especificado.'
      });
    }

    try {
      let { data } = await ProductoRepository.getBySku(sku);

      // Fallback: if not found by SKU, check if it's a valid ID or UUID
      if (!data) {
        const fallbackRes = await ProductoRepository.getById(sku);
        data = fallbackRes.data;
      }

      if (!data) {
        return res.status(404).json({
          success: false,
          message: 'El producto solicitado no existe.'
        });
      }

      res.status(200).json({
        success: true,
        data
      });
    } catch (err) {
      console.error('Error fetching product details by SKU:', err);
      res.status(500).json({
        success: false,
        message: 'Error al obtener detalles del producto.'
      });
    }
  }

  /**
   * Fetch inventory stock per warehouse from Cassandra.
   * Path: GET /api/inventario/:producto_id
   */
  async getProductInventory(req, res) {
    const { producto_id } = req.params;

    if (!producto_id || !isValidUuid(producto_id)) {
      return res.status(400).json({
        success: false,
        message: 'Identificador de producto no especificado o inválido.'
      });
    }

    try {
      const { data } = await InventarioRepository.getInventoryByProductId(producto_id);
      res.status(200).json({
        success: true,
        data
      });
    } catch (err) {
      console.error('Error fetching product inventory from Cassandra:', err);
      res.status(500).json({
        success: false,
        message: 'Error al obtener el inventario del producto.'
      });
    }
  }
}

module.exports = new CatalogController();
