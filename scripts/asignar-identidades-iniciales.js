require("dotenv").config();
const crypto = require("node:crypto");
const sqlite3 = require("sqlite3").verbose();
const { Client } = require("pg");

if (process.env.SYNC_CONFIRMAR_IDENTIDADES_INICIALES !== "true") {
    throw new Error("Operación bloqueada. Requiere SYNC_CONFIRMAR_IDENTIDADES_INICIALES=true.");
}

const path = require("node:path");
const fs = require("node:fs");

const ruta = process.env.DATABASE_SQLITE_PATH ||
    path.resolve(__dirname, "../database/museo.db");

const remoto = process.env.SYNC_POSTGRES_URL ||
    process.env.DATABASE_URL;

if (!fs.existsSync(ruta)) {
    throw new Error(`No existe la base SQLite: ${ruta}`);
}

if (!remoto) {
    throw new Error("No está configurada DATABASE_URL.");
}

const entidades = [
    ["plantilla", ["id_plantilla"]], ["menu", ["id_menu"]], ["ficha", ["id_ficha"]],
    ["etiqueta", ["id_etiqueta"]], ["ficha_etiqueta", ["id_ficha", "id_etiqueta"]],
    ["relacion_ficha", ["id_relacion"]], ["multimedia", ["id_multi"]]
];
const uuid = (tabla, clave) => {
    const bytes = crypto.createHash("sha1").update(`museo-malvinas-inicial:${tabla}:${clave}`).digest().subarray(0, 16);
    bytes[6] = (bytes[6] & 15) | 80; bytes[8] = (bytes[8] & 63) | 128;
    const hex = bytes.toString("hex");
    return `${hex.slice(0,8)}-${hex.slice(8,12)}-${hex.slice(12,16)}-${hex.slice(16,20)}-${hex.slice(20)}`;
};
const all = (db, sql, args=[]) => new Promise((ok, no) => db.all(sql, args, (e, r) => e ? no(e) : ok(r)));
const run = (db, sql, args=[]) => new Promise((ok, no) => db.run(sql, args, e => e ? no(e) : ok()));

(async () => {
    const local = new sqlite3.Database(ruta);
    const pg = new Client({ connectionString: remoto });
    await pg.connect();
    try {
        await run(local, "BEGIN IMMEDIATE"); await pg.query("BEGIN");
        for (const [tabla, claves] of entidades) {
            const locales = await all(
                local,
                `SELECT ${claves.join(",")}, sync_id FROM ${tabla}`
            );

            const remotos = (await pg.query(
                `SELECT ${claves.join(",")}, sync_id FROM ${tabla}`
            )).rows;
            const key = fila => claves.map(c => fila[c]).join(":");

            const localesPorClave = new Map(locales.map(fila => [key(fila), fila]));
            const remotosPorClave = new Map(remotos.map(fila => [key(fila), fila]));

            if (locales.length !== remotos.length ||
                remotos.some(fila => !localesPorClave.has(key(fila)))) {
                throw new Error(`${tabla} no coincide entre ambas bases.`);
            }


            // Las identidades existentes deben coincidir.
            for (const filaLocal of locales) {
                const filaRemota = remotosPorClave.get(key(filaLocal));

                if (
                    filaLocal.sync_id &&
                    filaRemota.sync_id &&
                    filaLocal.sync_id !== filaRemota.sync_id
                ) {
                    throw new Error(
                        `La entidad ${tabla} tiene sync_id diferentes entre las bases.`
                    );
                }

                // Reutilizar una identidad existente o generar una determinística.
                const syncIdCompartido =
                    filaLocal.sync_id ||
                    filaRemota.sync_id ||
                    uuid(tabla, key(filaLocal));

                const condicionesLocal = claves
                    .map(c => `${c} = ?`)
                    .join(" AND ");

                await run(
                    local,
                    `UPDATE ${tabla}
                     SET sync_id = ?,
                         sync_version = COALESCE(sync_version, 1)
                     WHERE ${condicionesLocal} AND sync_id IS NULL`,
                    [syncIdCompartido, ...claves.map(c => filaLocal[c])]
                );

                const condicionesRemotas = claves
                    .map((c, i) => `${c} = $${i + 2}`)
                    .join(" AND ");

                await pg.query(
                    `UPDATE ${tabla}
                     SET sync_id = $1,
                         sync_version = COALESCE(sync_version, 1)
                     WHERE ${condicionesRemotas} AND sync_id IS NULL`,
                    [syncIdCompartido, ...claves.map(c => filaLocal[c])]
                );
            }

            for (const fila of remotos) {
                const condiciones = claves.map((c,i) => `${c} = $${i+2}`).join(" AND ");
                await pg.query(`UPDATE ${tabla} SET sync_id=$1, sync_version=COALESCE(sync_version,1) WHERE ${condiciones} AND sync_id IS NULL`, [uuid(tabla,key(fila)), ...claves.map(c=>fila[c])]);
            }
        }


        // =====================================================
        // IDENTIDADES INICIALES DE CONFIGURACIONES PERMITIDAS
        // =====================================================

        const clavesConfiguracion = [
            "apariencia_general_personalizada",
            "apariencia_explorador_personalizada",
            "textos_generales",
            "estilo_visitante"
        ];

        for (const clave of clavesConfiguracion) {

            const [filaLocal] = await all(
                local,
                `SELECT clave, valor, sync_id, sync_version
                 FROM configuracion
                 WHERE clave = ?`,
                [clave]
            );

            const resultadoRemoto = await pg.query(
                `SELECT clave, valor, sync_id, sync_version
                 FROM configuracion
                 WHERE clave = $1`,
                [clave]
            );

            const filaRemota = resultadoRemoto.rows[0];

            // Deben existir en ambas bases o en ninguna.
            if (Boolean(filaLocal) !== Boolean(filaRemota)) {
                throw new Error(
                    `La configuración ${clave} existe solamente en una base.`
                );
            }

            // Si no existe en ninguna, no necesita identidad inicial.
            if (!filaLocal && !filaRemota) {
                console.log(`Sin personalización inicial: ${clave}`);
                continue;
            }

            // No asignar identidades si los valores son diferentes.
            if (String(filaLocal.valor) !== String(filaRemota.valor)) {
                throw new Error(
                    `Los valores de ${clave} son diferentes entre las bases.`
                );
            }

            const syncIdEsperado = uuid("configuracion", clave);

            // No reemplazar identidades previamente asignadas.
            for (const fila of [filaLocal, filaRemota]) {
                if (fila.sync_id && fila.sync_id !== syncIdEsperado) {
                    throw new Error(
                        `La configuración ${clave} ya tiene una identidad diferente.`
                    );
                }
            }

            await run(
                local,
                `UPDATE configuracion
                 SET sync_id = ?,
                     sync_version = COALESCE(sync_version, 1)
                 WHERE clave = ? AND sync_id IS NULL`,
                [syncIdEsperado, clave]
            );

            await pg.query(
                `UPDATE configuracion
                 SET sync_id = $1,
                     sync_version = COALESCE(sync_version, 1)
                 WHERE clave = $2 AND sync_id IS NULL`,
                [syncIdEsperado, clave]
            );

            console.log(`Identidad verificada: ${clave}`);
        }

        await run(local, "COMMIT"); await pg.query("COMMIT");
        console.log("Identidades iniciales asignadas en SQLite y PostgreSQL.");
    } catch (e) { await run(local,"ROLLBACK").catch(()=>{}); await pg.query("ROLLBACK").catch(()=>{}); throw e; }
    finally { await new Promise(ok=>local.close(ok)); await pg.end(); }
})().catch(e=>{ console.error("No se asignaron identidades:",e.message); process.exitCode=1; });
