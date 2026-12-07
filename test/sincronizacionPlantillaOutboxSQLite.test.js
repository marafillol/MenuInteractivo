
const test = require("node:test");
const assert = require("node:assert/strict");
const { spawnSync } = require("node:child_process");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const crypto = require("node:crypto");

const proyecto = path.resolve(__dirname, "..");

test("plantillas registran INSERT, UPDATE y DELETE atómicos en la outbox SQLite y sincronizan imágenes de fondo", () => {
    const directorio = fs.mkdtempSync(
        path.join(os.tmpdir(), "museo-plantilla-outbox-")
    );

    const rutaDb = path.join(directorio, "prueba.db");
    const rutaSyncId = path.join(directorio, "sync-id.txt");

    const directorioImagenes = path.join(
        proyecto,
        "imagenes",
        "configuracion"
    );

    const carpetaImagenesCreada = !fs.existsSync(directorioImagenes);

    const nombreImagenInsert = `prueba-plantilla-${crypto.randomUUID()}.png`;
    const nombreImagenUpdate = `prueba-plantilla-${crypto.randomUUID()}.png`;

    const rutaImagenInsert = path.join(directorioImagenes, nombreImagenInsert);
    const rutaImagenUpdate = path.join(directorioImagenes, nombreImagenUpdate);

    const bytesInsert = Buffer.from("imagen de prueba para INSERT");
    const bytesUpdate = Buffer.from("imagen actualizada para UPDATE");

    const env = {
        ...process.env,
        MODO_SERVIDOR: "local",
        LOCAL_AUTH_SECRET: "clave-temporal-integracion-plantilla-2026",
        DATABASE_SQLITE_PATH: rutaDb
    };

    const ejecutar = (args) => spawnSync(
        process.execPath,
        args,
        {
            cwd: proyecto,
            env,
            encoding: "utf8"
        }
    );

    try {
        fs.mkdirSync(directorioImagenes, { recursive: true });

        fs.writeFileSync(rutaImagenInsert, bytesInsert);
        fs.writeFileSync(rutaImagenUpdate, bytesUpdate);

        const esquema = ejecutar([
            "scripts/preparar-outbox-fichas-local.js"
        ]);

        assert.equal(
            esquema.status,
            0,
            esquema.stderr || esquema.stdout
        );

        const operacion = ejecutar(["-e", `
            const assert = require("node:assert/strict");
            const fs = require("node:fs");
            const path = require("node:path");
            const crypto = require("node:crypto");

            const db = require("./src/database");
            const Plantilla = require("./src/modelos/plantilla");

            const imagenInsert = ${JSON.stringify(
                `imagenes/configuracion/${nombreImagenInsert}`
            )};

            const imagenUpdate = ${JSON.stringify(
                `imagenes/configuracion/${nombreImagenUpdate}`
            )};

            const rutaSyncId = ${JSON.stringify(rutaSyncId)};

            const bytesInsert = Buffer.from(
                ${JSON.stringify(bytesInsert.toString("base64"))},
                "base64"
            );

            const bytesUpdate = Buffer.from(
                ${JSON.stringify(bytesUpdate.toString("base64"))},
                "base64"
            );

            const run = (sql, values = []) => new Promise((resolve, reject) =>
                db.run(sql, values, function(error) {
                    error ? reject(error) : resolve(this);
                })
            );

            const all = (sql, values = []) => new Promise((resolve, reject) =>
                db.all(sql, values, (error, rows) =>
                    error ? reject(error) : resolve(rows)
                )
            );

            function verificarManifiesto(evento, version, bytesEsperados) {
                const payload = JSON.parse(evento.payload_json);

                assert.equal(
                    payload.storage_key,
                    \`configuracion/\${evento.sync_id}/v\${version}.png\`
                );

                assert.equal(
                    payload.checksum_sha256,
                    crypto.createHash("sha256")
                        .update(bytesEsperados)
                        .digest("hex")
                );

                assert.equal(payload.mime_type, "image/png");

                const rutaStaging = path.join(
                    ${JSON.stringify(path.join(proyecto, "database", ".sync-pending"))},
                    evento.sync_id,
                    \`v\${version}.png\`
                );

                assert.equal(fs.existsSync(rutaStaging), true);

                assert.deepEqual(
                    fs.readFileSync(rutaStaging),
                    bytesEsperados
                );
            }

            (async () => {
                try {
                    await db.preparar();

                    const id = await Plantilla.crear({
                        nombre: "Plantilla de prueba",
                        descripcion: "Prueba de sincronización",
                        activo: 1,
                        plantilla_json: JSON.stringify({
                            campos: [],
                            ventana: {
                                fondoImagen: imagenInsert
                            }
                        })
                    });

                    const filasIniciales = await all(
                        "SELECT * FROM plantilla WHERE id_plantilla = ?",
                        [id]
                    );

                    assert.equal(filasIniciales.length, 1);

                    const plantilla = filasIniciales[0];

                    assert.ok(plantilla.sync_id);

                    fs.writeFileSync(rutaSyncId, plantilla.sync_id);

                    let eventos = await all(
                        \`SELECT * FROM sync_eventos
                         WHERE sync_id = ?
                         ORDER BY id_evento\`,
                        [plantilla.sync_id]
                    );

                    assert.equal(eventos.length, 1);
                    assert.equal(eventos[0].operacion, "INSERT");

                    verificarManifiesto(eventos[0], 1, bytesInsert);

                    await Plantilla.actualizar(id, {
                        nombre: "Plantilla actualizada",
                        descripcion: "Descripción actualizada",
                        activo: 1,
                        plantilla_json: JSON.stringify({
                            campos: [],
                            ventana: {
                                fondoImagen: imagenUpdate
                            }
                        })
                    });

                    eventos = await all(
                        \`SELECT * FROM sync_eventos
                         WHERE sync_id = ?
                         ORDER BY id_evento\`,
                        [plantilla.sync_id]
                    );

                    assert.equal(eventos.length, 2);
                    assert.equal(eventos[1].operacion, "UPDATE");

                    verificarManifiesto(eventos[1], 2, bytesUpdate);

                    await run(\`
                        CREATE TRIGGER provocar_error_update
                        BEFORE INSERT ON sync_eventos
                        WHEN NEW.operacion = 'UPDATE'
                        BEGIN
                            SELECT RAISE(ABORT, 'error de prueba');
                        END
                    \`);

                    await assert.rejects(
                        Plantilla.actualizar(id, {
                            nombre: "Cambio que debe revertirse",
                            descripcion: "Prueba rollback",
                            activo: 1,
                            plantilla_json: JSON.stringify({
                                campos: []
                            })
                        })
                    );

                    await run("DROP TRIGGER provocar_error_update");

                    const plantillaPersistida = await all(
                        "SELECT * FROM plantilla WHERE id_plantilla = ?",
                        [id]
                    );

                    assert.equal(
                        plantillaPersistida[0].nombre,
                        "Plantilla actualizada"
                    );

                    assert.equal(
                        plantillaPersistida[0].sync_version,
                        2
                    );

                    eventos = await all(
                        \`SELECT * FROM sync_eventos
                         WHERE sync_id = ?
                         ORDER BY id_evento\`,
                        [plantilla.sync_id]
                    );

                    assert.equal(eventos.length, 2);

                    const borrado = await Plantilla.eliminar(id);

                    assert.equal(borrado.eliminada, true);
                    assert.equal(borrado.pendienteSincronizacion, true);

                    const plantillaEliminada = await all(
                        "SELECT * FROM plantilla WHERE id_plantilla = ?",
                        [id]
                    );

                    assert.equal(plantillaEliminada.length, 1);
                    assert.ok(plantillaEliminada[0].sync_deleted_at);
                    assert.equal(plantillaEliminada[0].sync_version, 3);

                    eventos = await all(
                        \`SELECT * FROM sync_eventos
                         WHERE sync_id = ?
                         ORDER BY id_evento\`,
                        [plantilla.sync_id]
                    );

                    assert.equal(eventos.length, 3);
                    assert.equal(eventos[2].operacion, "DELETE");
                    assert.equal(eventos[2].version_resultado, 3);

                    process.stdout.write("PRUEBA_PLANTILLA_OK\\\\n");

                    await new Promise((resolve, reject) =>
                        db.close(error => error ? reject(error) : resolve())
                    );
                } catch (error) {
                    console.error(error);

                    try {
                        await new Promise(resolve =>
                            db.close(() => resolve())
                        );
                    } catch {}

                    process.exitCode = 1;
                }
            })();
        `]);

        if (operacion.stdout) {
            process.stdout.write(operacion.stdout);
        }

        if (operacion.stderr) {
            process.stderr.write(operacion.stderr);
        }

        assert.equal(
            operacion.status,
            0,
            operacion.stderr || operacion.stdout
        );

        assert.match(operacion.stdout, /PRUEBA_PLANTILLA_OK/);
    } finally {
        if (fs.existsSync(rutaSyncId)) {
            const syncId = fs.readFileSync(rutaSyncId, "utf8").trim();

            if (/^[0-9a-f-]{36}$/i.test(syncId)) {
                fs.rmSync(
                    path.join(
                        proyecto,
                        "database",
                        ".sync-pending",
                        syncId
                    ),
                    { recursive: true, force: true }
                );
            }
        }

        fs.rmSync(rutaImagenInsert, { force: true });
        fs.rmSync(rutaImagenUpdate, { force: true });

        if (
            carpetaImagenesCreada &&
            fs.existsSync(directorioImagenes) &&
            fs.readdirSync(directorioImagenes).length === 0
        ) {
            fs.rmdirSync(directorioImagenes);
        }

        fs.rmSync(directorio, {
            recursive: true,
            force: true
        });
    }
});
