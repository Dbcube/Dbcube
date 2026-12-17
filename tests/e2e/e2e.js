/**
 * Suite e2e de DBCube — corre contra el motor indicado vía el daemon TCP.
 *
 * Uso:
 *   node e2e.js            → SQLite (default, sin servicios externos)
 *   node e2e.js mysql      → MySQL
 *   node e2e.js postgres   → PostgreSQL
 *   node e2e.js mongodb    → MongoDB
 *
 * Servicios reales (MySQL 30045, PostgreSQL 30046, MongoDB 30047 con replica set):
 *   docker compose -f tests/e2e/docker-compose.yml up -d --wait
 *
 * Requisitos: `bun install && bun run build` en la raíz y el motor en .dbcube/bin
 * (ver engines/README.md).
 */
const fs = require('fs');
const path = require('path');
const assert = require('assert');
const { Database } = require('@dbcube/query-builder');

const ENGINE = (process.argv[2] || 'sqlite').toLowerCase();

// Filas de seed. MongoDB no tiene autoincrement, así que ahí van con id
// explícito; en SQL el id lo asigna la base (y los tests asumen 1,2,3).
const USER_ROWS = [
    { name: 'Ada', email: 'ada@test.com', age: 36, status: 'active' },
    { name: 'Linus', email: 'linus@test.com', age: 54, status: 'active' },
    { name: 'Grace', email: 'grace@test.com', age: 85, status: 'inactive' },
];
const ORDER_ROWS = [
    { user_id: 1, total: 100 },
    { user_id: 1, total: 250 },
    { user_id: 2, total: 50 },
];

const ENGINES = {
    sqlite: {
        dbName: 'testdb',
        // El placeholder de raw() depende del motor subyacente
        ph: () => '?',
        ddl: {
            users: `CREATE TABLE users (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                uuid TEXT,
                name TEXT NOT NULL,
                email TEXT,
                age INTEGER,
                status TEXT DEFAULT 'active'
            )`,
            orders: `CREATE TABLE orders (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                uuid TEXT,
                user_id INTEGER,
                total INTEGER
            )`,
            settings: `CREATE TABLE settings (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                uuid TEXT,
                key TEXT UNIQUE,
                value TEXT
            )`,
        },
    },
    mysql: {
        dbName: 'testdb_mysql',
        ph: () => '?',
        ddl: {
            users: `CREATE TABLE users (
                id INT PRIMARY KEY AUTO_INCREMENT,
                uuid VARCHAR(64),
                name VARCHAR(200) NOT NULL,
                email VARCHAR(150),
                age INT,
                status VARCHAR(20) DEFAULT 'active'
            )`,
            orders: `CREATE TABLE orders (
                id INT PRIMARY KEY AUTO_INCREMENT,
                uuid VARCHAR(64),
                user_id INT,
                total INT
            )`,
            settings: `CREATE TABLE settings (
                id INT PRIMARY KEY AUTO_INCREMENT,
                uuid VARCHAR(64),
                \`key\` VARCHAR(100) UNIQUE,
                value VARCHAR(255)
            )`,
        },
    },
    mongodb: {
        dbName: 'testdb_mongo',
        ph: () => '?', // no aplica: raw usa command documents
        ddl: null,     // sin DDL: las colecciones nacen al insertar
    },
    postgres: {
        dbName: 'testdb_postgres',
        ph: (i) => `$${i}`,
        ddl: {
            users: `CREATE TABLE users (
                id SERIAL PRIMARY KEY,
                uuid TEXT,
                name TEXT NOT NULL,
                email TEXT,
                age INT,
                status TEXT DEFAULT 'active'
            )`,
            orders: `CREATE TABLE orders (
                id SERIAL PRIMARY KEY,
                uuid TEXT,
                user_id INT,
                total INT
            )`,
            settings: `CREATE TABLE settings (
                id SERIAL PRIMARY KEY,
                uuid TEXT,
                key TEXT UNIQUE,
                value TEXT
            )`,
        },
    },
};

const spec = ENGINES[ENGINE === 'mongo' ? 'mongodb' : ENGINE];
if (!spec) {
    console.error(`Motor desconocido: ${ENGINE}. Usa: sqlite | mysql | postgres | mongodb`);
    process.exit(1);
}
const IS_MONGO = spec.dbName === 'testdb_mongo';

const DB_FILE = path.join(__dirname, 'testdb.db');

let passed = 0;
let failed = 0;
const failures = [];

async function test(name, fn) {
    try {
        await fn();
        passed++;
        console.log(`  ✅ ${name}`);
    } catch (err) {
        failed++;
        failures.push({ name, err });
        console.log(`  ❌ ${name}`);
        console.log(`     ${err.message}`);
    }
}

async function main() {
    if (ENGINE === 'sqlite') {
        // DB limpia en cada corrida
        for (const f of [DB_FILE, `${DB_FILE}-shm`, `${DB_FILE}-wal`]) {
            try { fs.unlinkSync(f); } catch { /* no existe */ }
        }
        fs.writeFileSync(DB_FILE, '');
    }

    const db = new Database(spec.dbName);

    console.log(`\n🧪 DBCube e2e — ${ENGINE} + daemon\n`);

    // ---- Setup de esquema ----
    if (IS_MONGO) {
        // Sin DDL: basta con dropear las colecciones (tolerante si no existen)
        for (const coll of ['orders', 'settings', 'users']) {
            try { await db.raw(JSON.stringify({ drop: coll })); } catch { /* ns not found */ }
        }
    } else {
        for (const table of ['orders', 'settings', 'users']) {
            await db.raw(`DROP TABLE IF EXISTS ${table}`);
        }
        for (const table of ['users', 'orders', 'settings']) {
            await db.raw(spec.ddl[table]);
        }
    }

    // ---- CRUD básico ----
    await test('insert + get', async () => {
        // Mongo no tiene autoincrement: id explícito para que find/whereIn
        // se comporten igual que en SQL
        const rows = IS_MONGO ? USER_ROWS.map((r, i) => ({ id: i + 1, ...r })) : USER_ROWS;
        await db.table('users').insert(rows);
        const inserted = await db.table('users').get();
        assert.strictEqual(inserted.length, 3);
    });

    await test('where filtra correctamente', async () => {
        const rows = await db.table('users').where('age', '>', 50).get();
        assert.strictEqual(rows.length, 2);
    });

    await test('find(id) respeta el filtro (regresión: find ignoraba where)', async () => {
        const user = await db.table('users').find(2);
        assert.ok(user, 'find(2) no devolvió fila');
        assert.strictEqual(user.name, 'Linus');
    });

    await test('first() devuelve una sola fila', async () => {
        const user = await db.table('users').where('status', '=', 'inactive').first();
        assert.strictEqual(user.name, 'Grace');
    });

    await test('update exige WHERE', async () => {
        await assert.rejects(() => db.table('users').update({ status: 'x' }), /WHERE/);
    });

    await test('delete exige WHERE', async () => {
        await assert.rejects(() => db.table('users').delete(), /WHERE/);
    });

    await test('update con WHERE', async () => {
        await db.table('users').where('id', '=', 1).update({ status: 'admin' });
        const user = await db.table('users').find(1);
        assert.strictEqual(user.status, 'admin');
    });

    // ---- Lecturas avanzadas ----
    await test('whereGroup aplica las condiciones del grupo (regresión: el grupo quedaba vacío)', async () => {
        // status='admin'... no: tras el update, ids: 1=admin. Usamos edades:
        // active AND (age < 40 OR age > 80) → solo Ada (36; Grace es inactive)
        const rows = await db.table('users')
            .where('status', '!=', 'inactive')
            .whereGroup(q => { q.where('age', '<', 40).orWhere('age', '>', 80); })
            .get();
        assert.strictEqual(rows.length, 1);
        assert.strictEqual(rows[0].name, 'Ada');
    });

    await test('whereIn / whereNotIn', async () => {
        const inRows = await db.table('users').whereIn('id', [1, 2]).get();
        assert.strictEqual(inRows.length, 2);
        const notInRows = await db.table('users').whereNotIn('id', [1, 2]).get();
        assert.strictEqual(notInRows.length, 1);
    });

    await test('orderBy + limit + offset', async () => {
        const rows = await db.table('users').orderBy('age', 'DESC').limit(1).offset(1).get();
        assert.strictEqual(rows.length, 1);
        assert.strictEqual(rows[0].name, 'Linus');
    });

    await test('count devuelve número', async () => {
        const total = await db.table('users').count();
        assert.strictEqual(Number(total), 3);
    });

    await test('exists()', async () => {
        assert.strictEqual(await db.table('users').where('age', '>', 80).exists(), true);
        assert.strictEqual(await db.table('users').where('age', '>', 200).exists(), false);
    });

    await test('paginate() devuelve la forma {items,total,...}', async () => {
        const page = await db.table('users').paginate(1, 2);
        assert.strictEqual(page.items.length, 2);
        assert.strictEqual(Number(page.total), 3);
        assert.strictEqual(page.totalPages, 2);
        assert.strictEqual(page.hasNext, true);
        assert.strictEqual(page.hasPrev, false);
    });

    await test('chunk() recorre todo y permite cortar', async () => {
        let seen = 0;
        await db.table('users').chunk(2, rows => { seen += rows.length; });
        assert.strictEqual(seen, 3);

        let calls = 0;
        await db.table('users').chunk(1, () => { calls++; return false; });
        assert.strictEqual(calls, 1);
    });

    // ---- Escrituras avanzadas ----
    await test('increment / decrement atómicos', async () => {
        await db.table('users').where('id', '=', 1).increment('age', 4);
        let user = await db.table('users').find(1);
        assert.strictEqual(Number(user.age), 40);
        await db.table('users').where('id', '=', 1).decrement('age', 4);
        user = await db.table('users').find(1);
        assert.strictEqual(Number(user.age), 36);
    });

    await test('upsert: inserta y luego actualiza en conflicto', async () => {
        await db.table('settings').upsert([{ key: 'theme', value: 'dark' }], ['key']);
        await db.table('settings').upsert([{ key: 'theme', value: 'light' }], ['key']);
        const rows = await db.table('settings').where('key', '=', 'theme').get();
        assert.strictEqual(rows.length, 1);
        assert.strictEqual(rows[0].value, 'light');
    });

    await test('upsert rechaza identificadores inválidos (anti-inyección)', async () => {
        await assert.rejects(
            () => db.table('settings').upsert([{ 'value" --': 'x' }], ['key']),
            /Invalid/
        );
    });

    // ---- Transacciones ----
    await test('transaction: commit', async () => {
        await db.transaction(async (trx) => {
            await trx.table('users').where('id', '=', 1).update({ status: 'tx-ok' });
            await trx.table('users').where('id', '=', 2).update({ status: 'tx-ok' });
        });
        const rows = await db.table('users').where('status', '=', 'tx-ok').get();
        assert.strictEqual(rows.length, 2);
    });

    await test('batch: N escrituras atómicas en un solo round-trip', async () => {
        const beforeAge = Number((await db.table('users').find(1)).age);
        await db.batch(b => {
            b.table('users').where('id', '=', 1).increment('age', 10);
            b.table('users').where('id', '=', 2).decrement('age', 10);
            b.table('users').where('id', '=', 3).update({ status: 'batched' });
        });
        const u1 = await db.table('users').find(1);
        const u3 = await db.table('users').find(3);
        assert.strictEqual(Number(u1.age), beforeAge + 10);
        assert.strictEqual(u3.status, 'batched');
        // restaurar
        await db.batch(b => {
            b.table('users').where('id', '=', 1).decrement('age', 10);
            b.table('users').where('id', '=', 2).increment('age', 10);
        });
    });

    if (!IS_MONGO) {
        await test('batch: rollback total si una operación falla', async () => {
            const before = Number((await db.table('users').find(1)).age);
            // la 2ª op viola NOT NULL (name) → la 1ª también debe revertirse
            await assert.rejects(
                db.batch(b => {
                    b.table('users').where('id', '=', 1).update({ age: -777 });
                    b.table('users').insert([{ email: 'broken@test.com', age: 1 }]);
                }),
                /.+/,
                'el batch con NOT NULL violado no lanzó'
            );
            const after = Number((await db.table('users').find(1)).age);
            assert.strictEqual(after, before, 'el batch fallido dejó cambios aplicados');
        });
    }

    await test('transaction: rollback automático al lanzar', async () => {
        await assert.rejects(
            db.transaction(async (trx) => {
                await trx.table('users').where('id', '=', 3).update({ status: 'tx-fail' });
                throw new Error('boom');
            }),
            /boom/
        );
        const rows = await db.table('users').where('status', '=', 'tx-fail').get();
        assert.strictEqual(rows.length, 0, 'el rollback no revirtió el update');
    });

    // ---- Eager loading ----
    await test('with(): hasMany batched desde .cube foreigns', async () => {
        await db.table('orders').insert(
            IS_MONGO ? ORDER_ROWS.map((r, i) => ({ id: i + 1, ...r })) : ORDER_ROWS
        );
        const users = await db.table('users').with('orders').orderBy('id', 'ASC').get();
        assert.strictEqual(users[0].orders.length, 2);
        assert.strictEqual(users[1].orders.length, 1);
        assert.strictEqual(users[2].orders.length, 0);
    });

    await test('with(): belongsTo como objeto', async () => {
        const orders = await db.table('orders')
            .with('user', { table: 'users', foreignKey: 'user_id', type: 'one' })
            .get();
        assert.ok(orders[0].user);
        assert.strictEqual(orders[0].user.name, 'Ada');
    });

    // ---- raw ----
    await test(IS_MONGO ? 'raw() con command document' : 'raw() con bind params', async () => {
        if (IS_MONGO) {
            const res = await db.raw(JSON.stringify({
                find: 'users',
                filter: { age: { $gt: 50 } },
                sort: { age: -1 },
            }));
            const batch = res?.[0]?.cursor?.firstBatch ?? [];
            assert.strictEqual(batch.length, 2);
            assert.strictEqual(batch[0].name, 'Grace');
        } else {
            const rows = await db.raw(`SELECT name FROM users WHERE age > ${spec.ph(1)} ORDER BY age DESC`, [50]);
            assert.strictEqual(rows.length, 2);
            assert.strictEqual(rows[0].name, 'Grace');
        }
    });

    if (!IS_MONGO) {
        await test('raw() acepta placeholders ? y $n en cualquier motor', async () => {
            const q = await db.raw('SELECT name FROM users WHERE age > ? AND age < ? ORDER BY age DESC', [50, 200]);
            assert.strictEqual(q.length, 2);
            assert.strictEqual(q[0].name, 'Grace');
            const d = await db.raw('SELECT name FROM users WHERE age > $1 AND age < $2 ORDER BY age DESC', [50, 200]);
            assert.deepStrictEqual(d, q);
            // $n fuera de orden y repetido
            const r = await db.raw('SELECT name FROM users WHERE age < $2 AND age > $1 AND age <> $1 ORDER BY age DESC', [50, 200]);
            assert.deepStrictEqual(r, q);
            // LIMIT parametrizado
            const l = await db.raw('SELECT name FROM users ORDER BY age DESC LIMIT ?', [1]);
            assert.strictEqual(l.length, 1);
        });

        await test('nombres de columna con SQL no llegan crudos a la consulta', async () => {
            const before = Number(await db.table('users').count());
            const payloads = [
                "(SELECT 1)",
                "users.id); DELETE FROM users; --",
                "1=1 OR id",
            ];
            for (const p of payloads) {
                await assert.rejects(() => db.table('users').where(p, '=', 1).get(), `where(${p})`);
                await assert.rejects(() => db.table('users').orderBy(p, 'ASC').get(), `orderBy(${p})`);
            }
            await assert.rejects(() => db.table('users').join('orders', 'orders.user_id', '= 1 OR 1', 'users.id').get());
            assert.strictEqual(Number(await db.table('users').count()), before);
            // Los usos legítimos siguen funcionando
            const one = await db.table('users').where('users.age', '>', 50).orderBy('users.age', 'DESC').get();
            assert.ok(one.length >= 1);
            const groups = await db.table('users').select(['age']).selectRaw(['COUNT(*) AS n'])
                .groupBy('age').having('COUNT(*)', '>=', 1).get();
            assert.ok(groups.length >= 1);
        });
    }

    if (IS_MONGO) {
        await test('operadores de MongoDB en columnas y valores no actúan como operadores', async () => {
            const t = () => db.table('users');
            const before = Number(await t().count());
            for (const column of ['$where', '$expr', 'name.$where']) {
                await assert.rejects(() => t().where(column, '=', 'return true').get(), `where(${column})`);
                await assert.rejects(() => t().orderBy(column, 'ASC').get(), `orderBy(${column})`);
                await assert.rejects(() => t().sum(column), `sum(${column})`);
            }
            const payloads = [
                { $ne: null },
                { $gt: '' },
                { $regex: '.*' },
                { $regularExpression: { pattern: '.*', options: '' } },
            ];
            for (const p of payloads) {
                const label = JSON.stringify(p);
                await assert.rejects(() => t().where('name', '=', p).get(), `= ${label}`);
                await assert.rejects(() => t().where('name', '!=', p).get(), `!= ${label}`);
                await assert.rejects(() => t().where('name', 'IN', [p]).get(), `IN ${label}`);
                await assert.rejects(() => t().where('name', '=', p).update({ status: 'x' }), `update ${label}`);
                await assert.rejects(() => t().where('name', '=', p).delete(), `delete ${label}`);
            }
            assert.strictEqual(Number(await t().count()), before);
            // Un _id devuelto por el motor sirve para la consulta siguiente
            const [row] = await t().limit(1).get();
            for (const q of [t().where('_id', '=', row._id), t().where('_id', 'IN', [row._id])]) {
                const same = await q.get();
                assert.strictEqual(same.length, 1);
                assert.strictEqual(same[0].name, row.name);
            }
        });
    }

    await test('where sin valor falla en vez de ignorarse', async () => {
        const t = () => db.table('users');
        const before = Number(await t().count());
        // La función arma la consulta: el error puede saltar al encadenar o al ejecutar
        const fails = (label, fn) => assert.rejects(async () => fn(), label);
        const empty = {
            'where undefined': () => t().where('id', '=', undefined),
            'where + undefined': () => t().where('age', '>', 0).where('id', '=', undefined),
            'orWhere undefined': () => t().where('age', '>', 0).orWhere('id', '=', undefined),
            'IN []': () => t().where('id', 'IN', []),
            'whereIn []': () => t().where('age', '>', 0).whereIn('id', []),
            'whereNotIn []': () => t().where('age', '>', 0).whereNotIn('id', []),
            'whereBetween': () => t().where('age', '>', 0).whereBetween('age', [1, undefined]),
            'grupo undefined': () => t().whereGroup(q => { q.where('id', '=', undefined); }),
        };
        if (!IS_MONGO) empty['where null'] = () => t().where('id', '=', null);
        for (const [label, q] of Object.entries(empty)) {
            await fails(`get ${label}`, () => q().get());
            await fails(`update ${label}`, () => q().update({ status: 'x' }));
            await fails(`delete ${label}`, () => q().delete());
        }
        await fails('find undefined', () => t().find(undefined));
        await fails('delete grupo vacío', () => t().whereGroup(() => {}).delete());
        assert.strictEqual(Number(await t().count()), before);
        assert.strictEqual(Number(await t().where('status', '=', 'x').count()), 0);

        // Valores "falsy" legítimos y NULL explícito siguen funcionando
        assert.strictEqual((await t().where('age', '=', 0).get()).length, 0);
        assert.strictEqual((await t().where('name', '=', '').get()).length, 0);
        assert.strictEqual((await t().whereNotNull('name').get()).length, before);
    });

    if (IS_MONGO) {
        await test('upsert() compara la clave de conflicto de forma literal', async () => {
            const s = () => db.table('upsert_literal');
            await s().upsert([{ key: 'a', value: '1' }], ['key']);
            await s().upsert([{ key: { $ne: null }, value: 'hacked' }], ['key']).catch(() => {});
            assert.strictEqual((await s().where('key', '=', 'a').first()).value, '1');
            await s().upsert([{ key: 'a', value: '2' }], ['key']);
            assert.strictEqual((await s().where('key', '=', 'a').first()).value, '2');
            await assert.rejects(() => s().upsert([{ key: undefined, value: 'x' }], ['key']));
            await s().truncate();
        });
    }

    await test('valores con comillas y backslashes se guardan intactos', async () => {
        const tricky = `O'Brien \\ "quoted" 'x`;
        await db.table('users').insert([{ name: tricky, email: 'q@test.com', age: 1 }]);
        const row = await db.table('users').where('email', '=', 'q@test.com').first();
        assert.strictEqual(row.name, tricky);
    });

    // ---- truncate ----
    await test('truncate() vacía la tabla', async () => {
        await db.table('settings').truncate();
        const total = await db.table('settings').count();
        assert.strictEqual(Number(total), 0);
    });

    // ---- Resumen ----
    console.log(`\n${'─'.repeat(40)}`);
    console.log(`  [${ENGINE}] ${passed} pasaron · ${failed} fallaron`);
    if (failed > 0) {
        console.log('\nFallos:');
        for (const f of failures) console.log(`  - ${f.name}: ${f.err.message}`);
    }
    console.log('');

    try { await db.disconnect(); } catch { /* daemon ya cerrado */ }
    process.exit(failed > 0 ? 1 : 0);
}

main().catch(err => {
    console.error('💥 Error fatal en la suite:', err);
    process.exit(1);
});
