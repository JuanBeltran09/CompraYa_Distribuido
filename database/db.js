require('dotenv').config();
const { Pool } = require('pg');
const { MongoClient } = require('mongodb');
const cassandra = require('cassandra-driver');
const { createClient } = require('redis');
const { trackExecution, trackQuery } = require('./tracker');

// --- PostgreSQL Setup ---
const pool = new Pool({
  host: process.env.DB_HOST || 'localhost',
  port: parseInt(process.env.DB_PORT || '5432'),
  database: process.env.DB_DATABASE || 'compraya',
  user: process.env.DB_USER || 'postgres',
  password: process.env.DB_PASSWORD || 'postgres',
  max: 20, // maximum number of clients in the pool
  idleTimeoutMillis: 30000,
  connectionTimeoutMillis: 5000,
});

/**
 * Executes a PostgreSQL query and measures performance.
 * @param {string} text SQL Query string
 * @param {Array} params Query parameters
 * @param {string} operationDescription Logical name of the operation for logging
 * @returns {Promise<any>}
 */
async function trackedQuery(text, params = [], operationDescription = 'SQL Query') {
  const queryStr = text.trim().replace(/\s+/g, ' ');
  return trackExecution('PostgreSQL', queryStr, () => {
    return pool.query(text, params);
  });
}

/**
 * Helper to run a series of queries in a single tracked transaction.
 * @param {function(client): Promise<any>} transactionFn Function that executes queries on the client
 * @param {string} operationDescription Logical name of the transaction
 */
async function trackedTransaction(transactionFn, operationDescription = 'Transaction') {
  const client = await pool.connect();
  const start = process.hrtime.bigint();
  
  // Tracked client query wrapper
  const trackedClientQuery = async (text, params = [], desc = 'Tx Query') => {
    const qStart = process.hrtime.bigint();
    try {
      const res = await client.query(text, params);
      const qEnd = process.hrtime.bigint();
      const qDurationMs = Number(qEnd - qStart) / 1e6;
      trackQuery('PostgreSQL', text.trim().replace(/\s+/g, ' '), qDurationMs);
      return res;
    } catch (err) {
      throw err;
    }
  };

  try {
    await client.query('BEGIN');
    const result = await transactionFn(trackedClientQuery);
    await client.query('COMMIT');
    
    const end = process.hrtime.bigint();
    const durationMs = Number(end - start) / 1e6;
    
    return {
      result,
      durationMs: parseFloat(durationMs.toFixed(2)),
      operation: operationDescription
    };
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
}

// --- MongoDB Setup ---
const mongoClient = new MongoClient(process.env.MONGODB_URI || 'mongodb://localhost:27017/compraya');
let mongoDb = null;

// --- Cassandra Setup ---
let cassandraClient = null;
const cassandraHost = process.env.CASSANDRA_HOST || '100.82.148.72';
const cassandraKeyspace = process.env.CASSANDRA_KEYSPACE || 'compraya';
const cassandraLocalDC = process.env.CASSANDRA_LOCAL_DC || 'datacenter1';

if (cassandraHost) {
  cassandraClient = new cassandra.Client({
    contactPoints: [cassandraHost],
    localDataCenter: cassandraLocalDC,
    keyspace: cassandraKeyspace,
    queryOptions: { prepare: true }
  });
}

// --- Redis Setup ---
let redisClient = null;
const redisUrl = process.env.REDIS_URL || 'redis://localhost:6379';

if (redisUrl) {
  redisClient = createClient({
    url: redisUrl
  });
  redisClient.on('error', err => console.error('Redis Client Error:', err));
}

// Connect all database clients
async function initConnections() {
  console.log('🔌 Connecting to database services...');
  
  // 1. Test PostgreSQL pool connectivity
  try {
    const testClient = await pool.connect();
    testClient.release();
    console.log('✅ PostgreSQL connection established.');
  } catch (err) {
    console.error('❌ PostgreSQL connection failed:', err.message);
  }

  // 2. Connect MongoDB
  try {
    await mongoClient.connect();
    mongoDb = mongoClient.db();
    console.log('✅ MongoDB connection established.');
  } catch (err) {
    console.error('❌ MongoDB connection failed:', err.message);
  }

  // 3. Connect Cassandra
  if (cassandraClient) {
    try {
      await cassandraClient.connect();
      console.log('✅ Cassandra connection established.');
    } catch (err) {
      console.error('❌ Cassandra connection failed:', err.message);
    }
  }

  // 4. Connect Redis
  if (redisClient) {
    try {
      await redisClient.connect();
      console.log('✅ Redis connection established.');
    } catch (err) {
      console.error('❌ Redis connection failed:', err.message);
    }
  }
}

function getMongoDb() {
  if (!mongoDb) throw new Error('MongoDB has not been initialized. Call initConnections first.');
  return mongoDb;
}

function getCassandraClient() {
  if (!cassandraClient) throw new Error('Cassandra has not been initialized.');
  return cassandraClient;
}

function getRedisClient() {
  if (!redisClient) throw new Error('Redis client has not been initialized.');
  return redisClient;
}

module.exports = {
  pool,
  trackedQuery,
  trackedTransaction,
  initConnections,
  getMongoDb,
  getCassandraClient,
  getRedisClient,
  mongoClient,
  cassandraClient,
  redisClient
};
