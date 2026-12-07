const test = require("node:test");
const assert = require("node:assert/strict");
const { spawnSync } = require("node:child_process");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const proyecto = path.resolve(__dirname, "..");

test("el cliente envía eventos, transfiere multimedia, recibe archivos y persiste el cursor", () => {
    const directorio = fs.mkdtempSync(path.join(os.tmpdir(), "museo-cliente-sync-"));
    const rutaDb = path.join(directorio, "cliente.db");
    const env = {
        ...process.env,
        MODO_SERVIDOR: "local",
        LOCAL_AUTH_SECRET: "clave-temporal-cliente-sync-2026-123456",
        DATABASE_SQLITE_PATH: rutaDb,
        SYNC_REMOTE_URL: "https://servidor-prueba.invalid",
        SYNC_SHARED_SECRET: "secreto-temporal-cliente-sync-2026-123456789",
        SYNC_DATA_ROOT: path.join(directorio, "datos"),
        SYNC_ALLOW_SCHEMA_MIGRATION: "true",
        SYNC_SCHEMA_CONFIRMATION: "I_HAVE_A_BACKUP_AND_APPROVE",
    };
    const ejecutar = (args) => spawnSync(process.execPath, args, {
        cwd: proyecto, env, encoding: "utf8"
    });

    try {
        const esquemaSync = ejecutar(["scripts/preparar-esquema-sincronizacion.js"]);
        assert.equal(esquemaSync.status, 0, esquemaSync.stderr || esquemaSync.stdout);
        const esquema = ejecutar(["scripts/preparar-outbox-fichas-local.js"]);
        assert.equal(esquema.status, 0, esquema.stderr || esquema.stdout);

        const operacion = ejecutar(["-e", `
            const db = require("./src/database");
            const fs = require("node:fs");
            const path = require("node:path");
            const crypto = require("node:crypto");
            const { obtenerIdDispositivo } = require("./src/servicios/sincronizacion/dispositivo");
            const { registrarEvento } = require("./src/servicios/sincronizacion/outbox");
            const cliente = require("./src/servicios/sincronizacion/cliente");
            const all = (sql, values = []) => new Promise((resolve, reject) =>
                db.all(sql, values, (error, rows) => error ? reject(error) : resolve(rows))
            );
            const run = (sql, values = []) => new Promise((resolve, reject) =>
                db.run(sql, values, error => error ? reject(error) : resolve())
            );
            const uuid = n => "00000000-0000-4000-8000-" + String(n).padStart(12, "0");
            (async () => {
                await db.preparar();
                const deviceId = await obtenerIdDispositivo();
                await run("INSERT INTO plantilla (nombre, plantilla_json, sync_id) VALUES (?, ?, ?)", [
                    "Plantilla local", "{}", uuid(1)
                ]);
                await run("INSERT INTO menu (nombre, id_plantilla, sync_id) VALUES (?, ?, ?)", [
                    "Menú local", 1, uuid(2)
                ]);
                const Ficha = require("./src/modelos/ficha");

                const bytesImagenFicha = Buffer.from("imagen de ficha de prueba");
                const rutaImagenFicha = "imagenes/fichas/prueba.png";
                const carpetaFichas = path.join(
                    process.env.SYNC_DATA_ROOT,
                    "imagenes",
                    "fichas"
                );

                await fs.promises.mkdir(carpetaFichas, { recursive: true });
                await fs.promises.writeFile(
                    path.join(carpetaFichas, "prueba.png"),
                    bytesImagenFicha
                );

                const idFicha = await Ficha.crear({
                    id_menu: 1,
                    titulo: "Ficha local",
                    resumen: "Resumen de prueba",
                    texto: "Texto de prueba",
                    imagen: rutaImagenFicha,
                    datos_json: "{}",
                    visible: 1
                });

                const fichaLocalAntes = (await all(
                    "SELECT sync_id, imagen FROM ficha WHERE id_ficha = ?",
                    [idFicha]
                ))[0];

                if (!fichaLocalAntes.sync_id) {
                    throw new Error("La ficha de prueba no generó sync_id");
                }

                const syncFicha = fichaLocalAntes.sync_id;
                const claveImagenFicha = "fichas/" + syncFicha + "/v1.png";

                const bytesSalida = Buffer.from("archivo multimedia de salida");
                const checksumSalida = crypto.createHash("sha256").update(bytesSalida).digest("hex");
                const syncMediaSalida = uuid(20);
                const claveSalida = "multimedia/imagen/" + syncMediaSalida + "/v1.png";
                const staging = path.join(process.env.SYNC_DATA_ROOT, "database", ".sync-pending", syncMediaSalida);
                await fs.promises.mkdir(staging, { recursive: true });
                await fs.promises.writeFile(path.join(staging, "v1.png"), bytesSalida);

                const bytesConfiguracionSalida = Buffer.from(
                    "imagen de fondo de configuracion saliente"
                );
                const checksumConfiguracionSalida = crypto
                    .createHash("sha256")
                    .update(bytesConfiguracionSalida)
                    .digest("hex");

                const syncConfiguracionSalida = uuid(25);
                const claveConfiguracionSalida =
                    "configuracion/" + syncConfiguracionSalida + "/v1.webp";

                const stagingConfiguracion = path.join(
                    process.env.SYNC_DATA_ROOT,
                    "database",
                    ".sync-pending",
                    syncConfiguracionSalida
                );

                await fs.promises.mkdir(stagingConfiguracion, { recursive: true });
                await fs.promises.writeFile(
                    path.join(stagingConfiguracion, "v1.webp"),
                    bytesConfiguracionSalida
                );

                const valorConfiguracionSalida = JSON.stringify({
                    colorPanel: "#041018",
                    colorTexto: "#EEE9DC",
                    colorAcento: "#DBB060",
                    fondoImagen: "imagenes/configuracion/fondo-salida.webp"
                });

                await db.withTransaction(async consultar => {
                    await registrarEvento(consultar, {
                        dispositivoId: deviceId, entidad: "plantilla", operacion: "INSERT",
                        syncId: uuid(10), versionBase: 0, versionResultado: 1,
                        payload: { nombre: "Plantilla enviada", plantilla_json: "{}", activo: 1 }
                    });
                    await registrarEvento(consultar, {
                        dispositivoId: deviceId, entidad: "multimedia", operacion: "INSERT",
                        syncId: syncMediaSalida, versionBase: 0, versionResultado: 1,
                        payload: {
                            ficha_sync_id: syncFicha, descripcion: "Salida",
                            tipo_multi: "imagen", miniatura: "🖼️", activo: 1,
                            checksum_sha256: checksumSalida, mime_type: "image/png",
                            tamano_bytes: bytesSalida.length, storage_key: claveSalida
                        }
                    });
                    await registrarEvento(consultar, {
                        dispositivoId: deviceId,
                        entidad: "configuracion",
                        operacion: "INSERT",
                        syncId: syncConfiguracionSalida,
                        versionBase: 0,
                        versionResultado: 1,
                        payload: {
                            clave: "apariencia_explorador_personalizada",
                            valor: valorConfiguracionSalida,
                            storage_key: claveConfiguracionSalida,
                            checksum_sha256: checksumConfiguracionSalida,
                            mime_type: "image/webp"
                        }
                    });
                });

                const carpetaMedia = path.join(process.env.SYNC_DATA_ROOT, "imagenes", "multimedia", "imagen");
                await fs.promises.mkdir(carpetaMedia, { recursive: true });
                const archivoHuerfano = path.join(carpetaMedia, uuid(55) + "-v1.png");
                await fs.promises.writeFile(archivoHuerfano, "archivo sin registro");

                const bytesEntrada = Buffer.from("archivo multimedia de entrada");
                const checksumEntrada = crypto.createHash("sha256").update(bytesEntrada).digest("hex");
                const syncMediaEntrada = uuid(30);
                const claveEntrada = "multimedia/imagen/" + syncMediaEntrada + "/v1.png";

                const bytesConfiguracionEntrada = Buffer.from(
                    "imagen de fondo de configuracion entrante"
                );
                const checksumConfiguracionEntrada = crypto
                    .createHash("sha256")
                    .update(bytesConfiguracionEntrada)
                    .digest("hex");

                const syncConfiguracionEntrada = uuid(40);
                const claveConfiguracionEntrada =
                    "configuracion/" + syncConfiguracionEntrada + "/v1.webp";

                const valorConfiguracionEntrada = JSON.stringify({
                    colorPanel: "#123456",
                    colorTexto: "#ffffff",
                    colorAcento: "#DBB060",
                    fondoImagen: "https://storage.invalid/" + claveConfiguracionEntrada
                });

                const llamadas = [];
                let solicitud;

                global.fetch = async (url, opciones = {}) => {
                    if (url.endsWith("/media/upload")) {
                        const archivo = opciones.body.get("file");
                        const contenido = Buffer.from(await archivo.arrayBuffer());
                        llamadas.push({
                            tipo: "upload",
                            clave: opciones.body.get("storage_key"),
                            checksum: opciones.body.get("checksum_sha256"),
                            contenido
                        });
                        return {
                            ok: true,
                            status: 200,
                            async json() {
                                return {
                                    public_url: "https://storage.invalid/" + opciones.body.get("storage_key")
                                };
                            }
                        };
                    }
                    if (url.startsWith("https://servidor-prueba.invalid/api/sync/v1/media/download")) {
                        const clave = new URL(url).searchParams.get("key");

                        llamadas.push({ tipo: "download", url, clave });

                        const contenido = clave === claveConfiguracionEntrada
                            ? bytesConfiguracionEntrada
                            : bytesEntrada;

                        return {
                            ok: true,
                            status: 200,
                            async arrayBuffer() {
                                return contenido.buffer.slice(
                                    contenido.byteOffset,
                                    contenido.byteOffset + contenido.byteLength
                                );
                            }
                        };
                    }

                    solicitud = { url, opciones, cuerpo: JSON.parse(opciones.body) };
                    return {
                        ok: true,
                        status: 200,
                        async json() {
                            return {
                                device_id: uuid(999),
                                acknowledged: solicitud.cuerpo.events.map(evento => evento.evento_id),
                                rejected: [{
                                    evento_id: solicitud.cuerpo.events.find(
                                        evento => evento.entidad === "multimedia"
                                    ).evento_id,
                                    estado: "conflicto",
                                    conflicto_id: uuid(990),
                                    motivo: "Conflicto de versión de prueba"
                                }],
                                events: [
                                    {
                                        id_evento: 7, evento_id: uuid(701), origen_device_id: uuid(999),
                                        entidad: "plantilla", operacion: "INSERT", sync_id: uuid(702),
                                        version_base: 0, version_resultado: 1,
                                        payload_json: { nombre: "Plantilla recibida", descripcion: null, plantilla_json: "{}", activo: 1 }
                                    },
                                    {
                                        id_evento: 8, evento_id: uuid(703), origen_device_id: uuid(999),
                                        entidad: "multimedia", operacion: "INSERT", sync_id: syncMediaEntrada,
                                        version_base: 0, version_resultado: 1,
                                        payload_json: {
                                            ficha_sync_id: syncFicha, descripcion: "Entrada",
                                            tipo_multi: "imagen", miniatura: "🖼️", activo: 1,
                                            checksum_sha256: checksumEntrada, mime_type: "image/png",
                                            tamano_bytes: bytesEntrada.length, storage_key: claveEntrada,
                                            ruta_archivo: "https://storage.invalid/original.png"
                                        }
                                    },
                                    {
                                        id_evento: 9,
                                        evento_id: uuid(705),
                                        origen_device_id: uuid(999),
                                        entidad: "configuracion",
                                        operacion: "INSERT",
                                        sync_id: syncConfiguracionEntrada,
                                        version_base: 0,
                                        version_resultado: 1,
                                        payload_json: {
                                            clave: "apariencia_explorador_personalizada",
                                            valor: valorConfiguracionEntrada,
                                            storage_key: claveConfiguracionEntrada,
                                            checksum_sha256: checksumConfiguracionEntrada,
                                            mime_type: "image/webp"
                                        }
                                    }
                                ],
                                next_cursor: 9
                            };
                        }
                    };
                };

                const resultado = await cliente.sincronizarUnaVez();
                if (resultado.enviados !== 4 || resultado.recibidos !== 3 || resultado.conflictos !== 1 ||
                    resultado.multimediaHuerfanaEliminada !== 1 || resultado.cursor !== 9) {
                    throw new Error("Resumen del intercambio incorrecto: " + JSON.stringify(resultado));
                }
                const subida = llamadas.find(
                    item => item.tipo === "upload" && item.clave === claveSalida
                );
                const subidaFicha = llamadas.find(
                    item => item.tipo === "upload" && item.clave === claveImagenFicha
                );
                const subidaConfiguracion = llamadas.find(
                    item => item.tipo === "upload" &&
                        item.clave === claveConfiguracionSalida
                );
                if (
                    !subidaFicha ||
                    !subidaFicha.contenido.equals(bytesImagenFicha)
                ) {
                    throw new Error("La imagen de la ficha no se transfirió correctamente a Storage");
                }
                if (
                    !subidaConfiguracion ||
                    subidaConfiguracion.checksum !== checksumConfiguracionSalida ||
                    !subidaConfiguracion.contenido.equals(bytesConfiguracionSalida)
                ) {
                    throw new Error("No se transfirió correctamente el fondo de configuración saliente");
                }

                const eventoFichaEnviado = solicitud.cuerpo.events.find(
                    evento => evento.entidad === "ficha"
                );

                if (!eventoFichaEnviado) {
                    throw new Error("No se envió el evento de la ficha");
                }

                const payloadFichaEnviado = typeof eventoFichaEnviado.payload_json === "string"
                    ? JSON.parse(eventoFichaEnviado.payload_json)
                    : eventoFichaEnviado.payload_json;

                const urlEsperada = "https://storage.invalid/" + claveImagenFicha;

                if (payloadFichaEnviado.imagen !== urlEsperada) {
                    throw new Error("El evento de ficha no contiene la URL pública de su imagen");
                }

                const fichaDespues = (await all(
                    "SELECT imagen FROM ficha WHERE id_ficha = ?",
                    [idFicha]
                ))[0];

                if (fichaDespues.imagen !== rutaImagenFicha) {
                    throw new Error("La sincronización modificó la ruta original de la imagen en SQLite");
                }

                const descarga = llamadas.find(item => item.tipo === "download");
                if (!subida || subida.clave !== claveSalida || !subida.contenido.equals(bytesSalida)) {
                    throw new Error("No se transfirió el archivo local a Storage");
                }
                if (!descarga) throw new Error("No se descargó el archivo remoto");

                const descargaConfiguracion = llamadas.find(
                    item => item.tipo === "download" &&
                        item.clave === claveConfiguracionEntrada
                );

                if (!descargaConfiguracion) {
                    throw new Error("No se descargó el fondo de configuración entrante");
                }
                const salida = await all("SELECT aplicado FROM sync_eventos WHERE entidad = 'multimedia' AND sync_id = ?", [syncMediaSalida]);
                const salidaConfiguracion = await all(
                    "SELECT aplicado FROM sync_eventos WHERE entidad = 'configuracion' AND sync_id = ?",
                    [syncConfiguracionSalida]
                );
                const entrada = await all("SELECT * FROM multimedia WHERE sync_id = ?", [syncMediaEntrada]);
                const plantilla = await all("SELECT nombre FROM plantilla WHERE sync_id = ?", [uuid(702)]);
                const configuracionRecibida = (await all(
                    "SELECT valor, sync_id, sync_version FROM configuracion WHERE clave = ?",
                    ["apariencia_explorador_personalizada"]
                ))[0];
                const cursor = await all(
                    "SELECT valor FROM configuracion WHERE clave = 'sync.cursor.supabase'"
                );
                const conflictos = await all("SELECT entidad, sync_id, resuelto, version_remota_json FROM sync_conflictos");
                if (salida[0].aplicado !== 1 ||
                    !salidaConfiguracion[0] ||
                    salidaConfiguracion[0].aplicado !== 1 ||
                    entrada[0].checksum_sha256 !== checksumEntrada ||
                    plantilla[0].nombre !== "Plantilla recibida" ||
                    cursor[0].valor !== "9" ||
                    conflictos.length !== 1 ||
                    conflictos[0].entidad !== "multimedia" ||
                    conflictos[0].resuelto !== 0 ||
                    !conflictos[0].version_remota_json.includes("Conflicto de versión de prueba")) {
                    throw new Error("El cliente no persistió el intercambio completo");
                }

                if (!fs.existsSync(path.join(staging, "v1.png"))) {
                    throw new Error("Se eliminó el archivo multimedia que tenía un conflicto pendiente");
                }
                const rutaEntrada = path.resolve(process.env.SYNC_DATA_ROOT, entrada[0].ruta_archivo);
                if (!fs.readFileSync(rutaEntrada).equals(bytesEntrada)) {
                    throw new Error("El archivo recibido no coincide con su checksum");
                }
                if (
                    !configuracionRecibida ||
                    configuracionRecibida.sync_id !== syncConfiguracionEntrada ||
                    configuracionRecibida.sync_version !== 1
                ) {
                    throw new Error("No se guardó la configuración entrante");
                }

                const objetoConfiguracionRecibida = JSON.parse(
                    configuracionRecibida.valor
                );

                const rutaImagenConfiguracion = objetoConfiguracionRecibida.fondoImagen;

                if (
                    typeof rutaImagenConfiguracion !== "string" ||
                    !rutaImagenConfiguracion.startsWith("imagenes/configuracion/")
                ) {
                    throw new Error("La configuración recibida no contiene una ruta local de imagen");
                }

                const archivoConfiguracionRecibida = path.resolve(
                    process.env.SYNC_DATA_ROOT,
                    rutaImagenConfiguracion
                );

                const bytesConfiguracionGuardados = await fs.promises.readFile(
                    archivoConfiguracionRecibida
                );

                if (
                    !bytesConfiguracionGuardados.equals(bytesConfiguracionEntrada) ||
                    crypto.createHash("sha256")
                        .update(bytesConfiguracionGuardados)
                        .digest("hex") !== checksumConfiguracionEntrada
                ) {
                    throw new Error("La imagen de configuración recibida no coincide con su checksum");
                }

                if (fs.existsSync(path.join(stagingConfiguracion, "v1.webp"))) {
                    throw new Error("No se limpió el staging de configuración confirmado");
                }
                if (fs.existsSync(archivoHuerfano)) {
                    throw new Error("No se eliminó el archivo multimedia generado sin referencia");
                }
                await fs.promises.unlink(rutaEntrada);
                await fs.promises.unlink(archivoConfiguracionRecibida);

                process.stdout.write(JSON.stringify({ enviados: resultado.enviados, recibidos: resultado.recibidos }) + "\\\\n");
                await new Promise((resolve, reject) => db.close(error => error ? reject(error) : resolve()));
            })().catch(error => { console.error(error); process.exitCode = 1; });
        `]);
        assert.equal(operacion.status, 0, operacion.stderr || operacion.stdout);
    } finally {
        fs.rmSync(directorio, { recursive: true, force: true });
    }
});
