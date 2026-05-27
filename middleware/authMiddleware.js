const SesionRepository = require('../repositories/SesionRepository');

/**
 * Extracts and validates the Redis-backed user session.
 */
async function loadSession(req, res, next) {
  req.user = null;
  req.sessionId = null;

  // Retrieve token from Authorization header or cookies
  let token = req.headers['authorization'] || req.headers['x-session-id'];
  
  if (token && token.startsWith('Bearer ')) {
    token = token.substring(7);
  }

  if (!token && req.headers.cookie) {
    const cookies = Object.fromEntries(
      req.headers.cookie.split(';').map(c => c.trim().split('='))
    );
    token = cookies['session_id'];
  }

  if (token) {
    try {
      const { data: session } = await SesionRepository.getSession(token);

      if (session) {
        req.user = {
          id: session.user_id,
          email: session.email,
          nombre_completo: session.nombre_completo
        };
        req.sessionId = token;

        // Slide session expiration window (touch session) in Redis asynchronously
        SesionRepository.touchSession(token).catch(err => 
          console.error('Error touching Redis session:', err.message)
        );
      }
    } catch (err) {
      console.error('Session loading database error:', err);
    }
  }

  next();
}

/**
 * Guard middleware for routes requiring authentication.
 */
function requireAuth(req, res, next) {
  if (!req.user) {
    return res.status(401).json({
      success: false,
      message: 'Inicia sesión para realizar esta acción.'
    });
  }
  next();
}

module.exports = {
  loadSession,
  requireAuth
};
