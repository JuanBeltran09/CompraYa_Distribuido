require('dotenv').config();
const express = require('express');
const cors = require('cors');
const path = require('path');
const { initConnections } = require('./database/db');

// Controllers
const authController = require('./controllers/authController');
const catalogController = require('./controllers/catalogController');
const cartController = require('./controllers/cartController');
const orderController = require('./controllers/orderController');

// Middlewares
const { loadSession, requireAuth } = require('./middleware/authMiddleware');
const telemetryMiddleware = require('./middleware/telemetryMiddleware');

const app = express();
const PORT = process.env.PORT || 3000;

// Enable CORS and body parsing
app.use(cors());
app.use(express.json());
app.use(express.urlencoded({ extended: true }));

// Serve static frontend assets
app.use(express.static(path.join(__dirname, 'public')));

// Global Middlewares for API requests
// Note: telemetryMiddleware MUST run before loadSession to capture session query execution times
app.use('/api', telemetryMiddleware);
app.use('/api', loadSession);

// API Endpoints: Authentication
app.post('/api/auth/register', (req, res) => authController.register(req, res));
app.post('/api/auth/login', (req, res) => authController.login(req, res));
app.post('/api/auth/logout', (req, res) => authController.logout(req, res));
app.get('/api/auth/me', (req, res) => authController.checkSession(req, res));

// API Endpoints: Catalog
app.get('/api/categorias', (req, res) => catalogController.getCategories(req, res));
app.get('/api/productos', (req, res) => catalogController.getProducts(req, res));
app.get('/api/productos/:sku', (req, res) => catalogController.getProductBySku(req, res));
app.get('/api/inventario/:producto_id', (req, res) => catalogController.getProductInventory(req, res));

// API Endpoints: Shopping Cart (Require authentication)
app.get('/api/carrito', requireAuth, (req, res) => cartController.getCart(req, res));
app.post('/api/carrito/items', requireAuth, (req, res) => cartController.addItem(req, res));
app.put('/api/carrito/items/:producto_id', requireAuth, (req, res) => cartController.updateQuantity(req, res));
app.delete('/api/carrito/items/:producto_id', requireAuth, (req, res) => cartController.removeItem(req, res));
app.post('/api/carrito/sync', requireAuth, (req, res) => cartController.syncCart(req, res));

// API Endpoints: Checkout & Order History (Require authentication)
app.post('/api/checkout', requireAuth, (req, res) => orderController.checkout(req, res));
app.get('/api/pedidos', requireAuth, (req, res) => orderController.getOrders(req, res));

// SPA Fallback: serve index.html for any unmatched client-side routes
app.get('*', (req, res) => {
  res.sendFile(path.join(__dirname, 'public', 'index.html'));
});

// Connect to all database services, then boot the HTTP server
initConnections().then(() => {
  app.listen(PORT, () => {
    console.log(`===================================================`);
    console.log(`🚀 CompraYa Distributed Server is running on port ${PORT}`);
    console.log(`🔗 Local Address: http://localhost:${PORT}`);
    console.log(`===================================================`);
  });
}).catch(err => {
  console.error('❌ Failed to initialize database connections:', err);
  process.exit(1);
});
