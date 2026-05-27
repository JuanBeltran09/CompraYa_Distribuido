const bcrypt = require('bcryptjs');
const crypto = require('crypto');
const UsuarioRepository = require('../repositories/UsuarioRepository');
const SesionRepository = require('../repositories/SesionRepository');

class AuthController {
  /**
   * Register a new user account in PostgreSQL and sign in.
   * Path: POST /api/auth/register
   */
  async register(req, res) {
    const { email, password, nombre_completo, pais, direccion } = req.body;
    
    if (!email || !password || !nombre_completo) {
      return res.status(400).json({
        success: false,
        message: 'Por favor, completa todos los campos obligatorios (email, password, nombre completo).'
      });
    }

    try {
      // 1. Check if user already exists in PostgreSQL
      const { data: existingUser } = await UsuarioRepository.getByEmail(email);

      if (existingUser) {
        return res.status(409).json({
          success: false,
          message: 'El correo electrónico ya está registrado.'
        });
      }

      // 2. Hash the password
      const salt = await bcrypt.genSalt(10);
      const passwordHash = await bcrypt.hash(password, salt);

      // 3. Create user record in PostgreSQL (id will be UUID)
      const { data: newUser } = await UsuarioRepository.create({
        email,
        passwordHash,
        nombreCompleto: nombre_completo,
        pais: pais || 'Colombia',
        direccion: direccion || {}
      });

      // 4. Create session token in Redis
      const sessionToken = crypto.randomBytes(32).toString('hex');
      const expira = new Date(Date.now() + 24 * 60 * 60 * 1000); // 24 hours (TTL handled in Redis)
      const sessionPayload = { ip: req.ip, userAgent: req.headers['user-agent'] };

      await SesionRepository.createOrUpdateSession(
        sessionToken,
        newUser.id,
        sessionPayload,
        expira
      );

      res.status(201).json({
        success: true,
        message: 'Registro completado con éxito.',
        data: {
          session_id: sessionToken,
          user: {
            id: newUser.id,
            email: newUser.email,
            nombre_completo: newUser.nombre_completo
          }
        }
      });

    } catch (err) {
      console.error('Error during registration:', err);
      res.status(500).json({
        success: false,
        message: 'Ocurrió un error interno en el servidor.'
      });
    }
  }

  /**
   * Authenticate a user and create a Redis session.
   * Path: POST /api/auth/login
   */
  async login(req, res) {
    const { email, password } = req.body;

    if (!email || !password) {
      return res.status(400).json({
        success: false,
        message: 'Por favor, ingresa correo electrónico y contraseña.'
      });
    }

    try {
      // 1. Fetch user by email from PostgreSQL
      const { data: user } = await UsuarioRepository.getByEmail(email);

      if (!user) {
        return res.status(401).json({
          success: false,
          message: 'Correo electrónico o contraseña incorrectos.'
        });
      }

      // 2. Validate password
      let isMatch = false;
      if (user.password_hash === 'hash_demo') {
        isMatch = (password === 'admin123'); // demo seeder bypass
      } else {
        isMatch = await bcrypt.compare(password, user.password_hash);
      }

      if (!isMatch) {
        return res.status(401).json({
          success: false,
          message: 'Correo electrónico o contraseña incorrectos.'
        });
      }

      // 3. Create session token and write to Redis
      const sessionToken = crypto.randomBytes(32).toString('hex');
      const expira = new Date(Date.now() + 24 * 60 * 60 * 1000); // 24 hours
      const sessionPayload = { ip: req.ip, userAgent: req.headers['user-agent'] };

      await SesionRepository.createOrUpdateSession(
        sessionToken,
        user.id,
        sessionPayload,
        expira
      );

      res.status(200).json({
        success: true,
        message: 'Inicio de sesión exitoso.',
        data: {
          session_id: sessionToken,
          user: {
            id: user.id,
            email: user.email,
            nombre_completo: user.nombre_completo
          }
        }
      });

    } catch (err) {
      console.error('Error during login:', err);
      res.status(500).json({
        success: false,
        message: 'Ocurrió un error en el servidor.'
      });
    }
  }

  /**
   * Log out a user by destroying their Redis session.
   * Path: POST /api/auth/logout
   */
  async logout(req, res) {
    if (!req.sessionId) {
      return res.status(200).json({
        success: true,
        message: 'Sesión cerrada (sin sesión activa).'
      });
    }

    try {
      await SesionRepository.destroySession(req.sessionId);

      res.status(200).json({
        success: true,
        message: 'Sesión cerrada con éxito.'
      });
    } catch (err) {
      console.error('Error during logout:', err);
      res.status(500).json({
        success: false,
        message: 'Error al cerrar sesión.'
      });
    }
  }

  /**
   * Check session validity and retrieve active user profile.
   * Path: GET /api/auth/me
   */
  async checkSession(req, res) {
    if (!req.user) {
      return res.status(200).json({
        success: true,
        data: { user: null }
      });
    }

    res.status(200).json({
      success: true,
      data: {
        user: req.user
      }
    });
  }
}

module.exports = new AuthController();
