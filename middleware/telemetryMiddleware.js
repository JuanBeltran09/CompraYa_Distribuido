const { trackerStorage } = require('../database/tracker');

/**
 * Express Middleware that initializes a query tracking context for each request.
 * Intercepts res.json to attach DB query statistics and write response headers.
 */
function telemetryMiddleware(req, res, next) {
  const queries = [];
  
  // Run the rest of the request within the AsyncLocalStorage storage context
  trackerStorage.run(queries, () => {
    // Keep reference to original json method
    const originalJson = res.json;

    // Override res.json to inject query telemetry data
    res.json = function (body) {
      const activeQueries = trackerStorage.getStore() || queries;
      const totalTimeMs = activeQueries.reduce((sum, q) => sum + q.durationMs, 0);

      // Set X-Query-Time header (total latency sum in milliseconds)
      res.setHeader('X-Query-Time', totalTimeMs.toFixed(2));

      // Output telemetry log to server console
      if (activeQueries.length > 0) {
        console.log(`\n📊 [DATABASE TELEMETRY] ${req.method} ${req.originalUrl}`);
        console.log(`⏱️ Total DB Time: ${totalTimeMs.toFixed(2)} ms | Total Queries: ${activeQueries.length}`);
        activeQueries.forEach((q, idx) => {
          console.log(`  [Query #${idx + 1}] (${q.database}) ${q.query.substring(0, 120)}${q.query.length > 120 ? '...' : ''} -> ${q.durationMs}ms`);
        });
        console.log(`--------------------------------------------------`);
      }

      // Inject query information in the body for frontend consumption
      if (body && typeof body === 'object') {
        body.meta = body.meta || {};
        body.meta.queries = activeQueries.map(q => ({
          operation: q.database,
          sql: q.query,
          durationMs: q.durationMs
        }));
        body.meta.totalQueryTimeMs = parseFloat(totalTimeMs.toFixed(2));
      }

      return originalJson.call(this, body);
    };

    next();
  });
}

module.exports = telemetryMiddleware;
