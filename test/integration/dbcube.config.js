// Test-local config: points at the disposable pgvector container
// (docker run pgvector/pgvector:pg16 -p 30055:5432, db/user/pass "vectest"/postgres).
module.exports = function (config) {
  config.set({
    databases: {
      vectest: {
        type: "postgres",
        config: {
          HOST: "127.0.0.1",
          PORT: 30055,
          USER: "postgres",
          PASSWORD: "vectest",
          DATABASE: "vectest",
        },
        pool: { maxConnections: 3, minConnections: 1 },
        // ── Bloque AI (aditivo): activa .search/.answer/.add/.chat en las tablas.
        // Proveedor "mock" = determinista, sin claves — ideal para CI y demos.
        // pgvector se usa automáticamente porque la base es postgres.
        ai: {
          embedding: { provider: "mock", dimension: 64 },
          agent: { provider: "mock" },
          dimension: 64,
          chunk: { size: 160, overlap: 20 },
        },
      },
    },
  });
};
