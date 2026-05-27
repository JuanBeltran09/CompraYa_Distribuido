const { getRedisClient } = require('../database/db');
const { trackExecution } = require('../database/tracker');
const UsuarioRepository = require('./UsuarioRepository');

class SesionRepository {
  /**
   * Retrieves a session from Redis by its token/ID.
   * @param {string} id The session token/ID
   * @returns {Promise<{data: Object|null, queries: Array}>}
   */
  async getSession(id) {
    const client = getRedisClient();
    const key = `session:${id}`;
    
    const data = await trackExecution('Redis', `HGETALL ${key}`, () => {
      return client.hGetAll(key);
    });

    if (!data || Object.keys(data).length === 0) {
      return { data: null, queries: [] };
    }

    return {
      data: {
        id: id,
        user_id: data.user_id,
        email: data.email,
        nombre_completo: data.nombre_completo
      },
      queries: [] // logged automatically via trackExecution
    };
  }

  /**
   * Saves or updates a session in Redis as a Hash with a 1800s TTL.
   * @param {string} id Session token/ID
   * @param {string} userId Associated user UUID
   * @param {Object} payload Session metadata (ip, user-agent)
   * @param {Date} expira Expiration timestamp (managed via Redis TTL)
   * @returns {Promise<{data: Object, queries: Array}>}
   */
  async createOrUpdateSession(id, userId, payload, expira) {
    const client = getRedisClient();
    const key = `session:${id}`;

    // Fetch user details from PostgreSQL to denormalize into the Redis session hash
    const { data: user } = await UsuarioRepository.getById(userId);

    const sessionData = {
      user_id: userId.toString(),
      email: user ? user.email : '',
      nombre_completo: user ? user.nombre_completo : ''
    };

    await trackExecution('Redis', `HSET ${key} & EXPIRE 1800`, async () => {
      // Set the hash fields
      await client.hSet(key, sessionData);
      // Set TTL to 1800 seconds (30 minutes)
      await client.expire(key, 1800);
    });

    return {
      data: {
        id,
        user_id: userId,
        email: sessionData.email,
        nombre_completo: sessionData.nombre_completo
      },
      queries: []
    };
  }

  /**
   * Touches a session to extend its expiration TTL in Redis by 1800s.
   * @param {string} id Session token/ID
   * @param {Date} newExpira Unused in Redis (expiration is relative 1800s)
   * @returns {Promise<{queries: Array}>}
   */
  async touchSession(id, newExpira) {
    const client = getRedisClient();
    const key = `session:${id}`;

    await trackExecution('Redis', `EXPIRE ${key} 1800`, () => {
      return client.expire(key, 1800);
    });

    return { queries: [] };
  }

  /**
   * Deletes a session from Redis (logout).
   * @param {string} id Session token/ID
   * @returns {Promise<{queries: Array}>}
   */
  async destroySession(id) {
    const client = getRedisClient();
    const key = `session:${id}`;

    await trackExecution('Redis', `DEL ${key}`, () => {
      return client.del(key);
    });

    return { queries: [] };
  }

  /**
   * Deletes all expired sessions (handled automatically by Redis TTL).
   * @returns {Promise<{queries: Array}>}
   */
  async clearExpired() {
    // Redis handles expiration automatically via TTL, so this is a no-op
    return { queries: [] };
  }
}

module.exports = new SesionRepository();
