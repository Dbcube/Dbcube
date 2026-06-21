module.exports = function (config) {
    config.set({
        databases: {
            testdb: {
                type: "sqlite",
                config: {
                    DATABASE: "testdb"
                }
            },
            testdb_mysql: {
                type: "mysql",
                config: {
                    HOST: "127.0.0.1",
                    USER: "root",
                    PASSWORD: "dbcube_test",
                    DATABASE: "fulltest",
                    PORT: 30045
                }
            },
            testdb_postgres: {
                type: "postgres",
                config: {
                    HOST: "127.0.0.1",
                    USER: "postgres",
                    PASSWORD: "dbcube_test",
                    DATABASE: "fulltest",
                    PORT: 30046
                }
            },
            // Compose de examples/: docker compose -f ../examples/docker-compose.yml up -d
            testdb_mongo: {
                type: "mongodb",
                config: {
                    HOST: "127.0.0.1",
                    DATABASE: "testdb",
                    PORT: 30047
                }
            }
        }
    });
};
