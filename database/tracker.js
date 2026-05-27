const { AsyncLocalStorage } = require('async_hooks');

// Global AsyncLocalStorage instance to store telemetry for the current HTTP request
const trackerStorage = new AsyncLocalStorage();

/**
 * Logs a database query duration and description into the current request context.
 * @param {string} database Database identifier (PostgreSQL, MongoDB, Cassandra, Redis)
 * @param {string} query Details or query string executed
 * @param {number} durationMs Time taken in milliseconds
 */
function trackQuery(database, query, durationMs) {
  const store = trackerStorage.getStore();
  if (store && Array.isArray(store)) {
    store.push({
      database,
      query,
      durationMs: parseFloat(durationMs.toFixed(2))
    });
  }
}

/**
 * Wraps an asynchronous operation to measure its execution time and automatically log it.
 * @param {string} database Database identifier
 * @param {string} query Details or query description
 * @param {Function} asyncFn The async function block to execute
 * @returns {Promise<any>} Resolves to the async function's result
 */
async function trackExecution(database, query, asyncFn) {
  const start = process.hrtime.bigint();
  try {
    return await asyncFn();
  } finally {
    const end = process.hrtime.bigint();
    const durationMs = Number(end - start) / 1e6; // Convert nanoseconds to milliseconds
    trackQuery(database, query, durationMs);
  }
}

module.exports = {
  trackerStorage,
  trackQuery,
  trackExecution
};
