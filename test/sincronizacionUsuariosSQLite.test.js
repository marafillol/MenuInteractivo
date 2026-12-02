const test = require("node:test");
const assert = require("node:assert/strict");
const { spawnSync } = require("node:child_process");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const proyecto = path.resolve(__dirname, "..");

test("recibe usuarios remotos sin sobrescribir cuentas locales independientes", () => {
    const directorio = fs.mkdtempSync(path.join(os.tmpdir(), "museo-usuarios-sync-"));
    const env = {
        ...process.env,
        MODO_SERVIDOR: "local",
        LOCAL_AUTH_SECRET: "clave-temporal-usuarios-sync-2026-123456",
        DATABASE_SQLITE_PATH: path.join(directorio, "usuarios.db"),
        SYNC_REMOTE_URL: "https://servidor-prueba.invalid",
        SYNC_SHARED_SECRET: "secreto-temporal-usuarios-sync-2026-123456789",
        SYNC_DATA_ROOT: path.join(directorio, "datos"),
        SYNC_ALLOW_SCHEMA_MIGRATION: "true",
        SYNC_SCHEMA_CONFIRMATION: "I_HAVE_A_BACKUP_AND_APPROVE",
    };

    const ejecutar = (args) => spawnSync(process.execPath, args, {
        cwd: proyecto,
        env,
        encoding: "utf8"
    });

    try {
        const esquemaSync = ejecutar(["scripts/preparar-esquema-sincronizacion.js"]);
        assert.equal(esquemaSync.status, 0, esquemaSync.stderr || esquemaSync.stdout);

        const esquema = ejecutar(["scripts/preparar-outbox-fichas-local.js"]);
        assert.equal(esquema.status, 0, esquema.stderr || esquema.stdout);

        const operacion = ejecutar(["-e", `
            const assert = require("node:assert/strict");
            const db = require("./src/database");
            const Usuario = require("./src/modelos/usuario");
            const cliente = require("./src/servicios/sincronizacion/cliente");

            const run = (sql, values = []) => new Promise((resolve, reject) =>
                db.run(sql, values, error => error ? reject(error) : resolve())
            );

            const get = (sql, values = []) => new Promise((resolve, reject) =>
                db.get(sql, values, (error, row) => error ? reject(error) : resolve(row))
            );

            const uuid = n =>
                "00000000-0000-4000-8000-" + String(n).padStart(12, "0");

            (async () => {
                await db.preparar();

                // Cuenta local independiente: no debe vincularse por email.
                const local = await Usuario.crearUsuarioLocal({
                    nombre: "Cuenta local",
                    email: "conflicto@prueba.invalid",
                    rol: "editor",
                    activo: 1,
                    password_hash: "HASH_LOCAL_INDEPENDIENTE"
                });

                // Cuenta ya vinculada: debe actualizarse sin tocar su hash local.
                const vinculada = await Usuario.crearUsuario({
                    supabase_uid: uuid(2),
                    nombre: "Nombre anterior",
                    email: "vinculada@prueba.invalid",
                    rol: "consulta",
                    activo: 1
                });

                await run(
                    "UPDATE usuario SET password_hash = ? WHERE id_usuario = ?",
                    ["HASH_LOCAL_VINCULADA", vinculada.id_usuario]
                );

                const solicitudes = [];

                global.fetch = async (url, opciones = {}) => {
                    solicitudes.push({ url, opciones });

                    return {
                        ok: true,
                        status: 200,
                        async json() {
                            return {
                                usuarios: [
                                    {
                                        supabase_uid: uuid(1),
                                        nombre: "Usuario remoto nuevo",
                                        email: "nuevo@prueba.invalid",
                                        rol: "consulta",
                                        activo: 1
                                    },
                                    {
                                        supabase_uid: uuid(2),
                                        nombre: "Nombre actualizado",
                                        email: "vinculada@prueba.invalid",
                                        rol: "editor",
                                        activo: 1
                                    },
                                    {
                                        supabase_uid: uuid(3),
                                        nombre: "No debe vincularse",
                                        email: "conflicto@prueba.invalid",
                                        rol: "admin",
                                        activo: 1
                                    }
                                ]
                            };
                        }
                    };
                };

                const resultado = await cliente.sincronizarUsuariosRemotos();

                assert.deepEqual(resultado, {
                    creados: 1,
                    actualizados: 1,
                    conflictos: 1
                });

                assert.equal(solicitudes.length, 1);
                assert.match(solicitudes[0].url, /\\/users\\/list$/);
                assert.equal(
                    solicitudes[0].opciones.headers.Authorization,
                    "Bearer " + process.env.SYNC_SHARED_SECRET
                );

                // El perfil remoto nuevo se crea sin contraseña ni hash.
                const nuevo = await Usuario.obtenerPorSupabaseUID(uuid(1));
                assert.ok(nuevo);
                assert.equal(nuevo.nombre, "Usuario remoto nuevo");
                assert.equal(nuevo.email, "nuevo@prueba.invalid");
                assert.equal(nuevo.password_hash, null);

                // El perfil vinculado se actualiza y conserva su hash local.
                const actualizado = await Usuario.obtenerPorSupabaseUID(uuid(2));
                assert.equal(actualizado.nombre, "Nombre actualizado");
                assert.equal(actualizado.rol, "editor");
                assert.equal(actualizado.password_hash, "HASH_LOCAL_VINCULADA");

                // El email coincidente no debe provocar una vinculación automática.
                const cuentaLocal = await Usuario.obtenerPorId(local.id_usuario);
                assert.equal(cuentaLocal.supabase_uid, null);
                assert.equal(cuentaLocal.nombre, "Cuenta local");
                assert.equal(cuentaLocal.rol, "editor");
                assert.equal(cuentaLocal.password_hash, "HASH_LOCAL_INDEPENDIENTE");

                // La ausencia en el listado remoto no elimina cuentas locales.
                assert.ok(cuentaLocal);
                // Las bajas remotas eliminan perfiles vinculados, pero no cuentas locales.
                const paraEliminar = await Usuario.crearUsuario({
                    supabase_uid: uuid(4),
                    nombre: "Usuario remoto eliminado",
                    email: "eliminar@prueba.invalid",
                    rol: "consulta",
                    activo: 1
                });

                global.fetch = async (url, opciones = {}) => {
                    solicitudes.push({ url, opciones });

                    return {
                        ok: true,
                        status: 200,
                        async json() {
                            return {
                                bajas: [uuid(4)]
                            };
                        }
                    };
                };

                const bajas = await cliente.sincronizarBajasUsuariosRemotas();

                assert.deepEqual(bajas, { eliminados: 1 });

                const eliminado = await Usuario.obtenerPorId(
                    paraEliminar.id_usuario
                );
                assert.equal(eliminado, undefined);

                // La cuenta local independiente debe seguir existiendo.
                const localDespuesDeBajas = await Usuario.obtenerPorId(
                    local.id_usuario
                );
                assert.ok(localDespuesDeBajas);
                assert.equal(localDespuesDeBajas.supabase_uid, null);
                assert.equal(
                    localDespuesDeBajas.password_hash,
                    "HASH_LOCAL_INDEPENDIENTE"
                );

                const solicitudBajas = solicitudes.at(-1);
                assert.match(solicitudBajas.url, /\\/users\\/deletions$/);
                assert.equal(
                    solicitudBajas.opciones.headers.Authorization,
                    "Bearer " + process.env.SYNC_SHARED_SECRET
                );


                // Si falla el envío de una actualización, debe conservarse en la cola.
                await run(
                    "INSERT INTO cola_sync_usuarios (operacion, supabase_uid, datos) VALUES (?, ?, ?)",
                    [
                        "actualizar",
                        uuid(2),
                        JSON.stringify({
                            nombre: "Cambio pendiente",
                            email: "vinculada@prueba.invalid",
                            rol: "editor",
                            activo: 1
                        })
                    ]
                );

                global.fetch = async () => ({
                    ok: false,
                    status: 503
                });

                const reintento = await cliente.procesarColaUsuarios();

                assert.equal(reintento.procesados, 0);

                const pendiente = await get(
                    "SELECT intentos, ultimo_error FROM cola_sync_usuarios WHERE supabase_uid = ?",
                    [uuid(2)]
                );

                assert.ok(pendiente);
                assert.equal(pendiente.intentos, 1);
                assert.match(pendiente.ultimo_error, /503/);

                console.log("Prueba de sincronización de usuarios completada.");
            })().catch(error => {
                console.error(error);
                process.exitCode = 1;
            });
        `]);

        assert.equal(operacion.status, 0, operacion.stderr || operacion.stdout);
    } finally {
        fs.rmSync(directorio, { recursive: true, force: true });
    }
});