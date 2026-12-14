const db = require("../../database");
const fs = require("node:fs");
const path = require("node:path");
const { createHash } = require("node:crypto");
const { esModoLocal } = require("../../config/modoServidor");
const { obtenerIdDispositivo } = require("./dispositivo");
const { ENTIDADES, procesarLote } = require("./protocolo");
const { estaPreparado } = require("./esquema");
const Usuario = require("../../modelos/usuario");
const {
    RAIZ_DATOS,
    obtenerRutaImagenes,
    obtenerRutaArchivosPendientes
} = require("../../config/rutasDatos");

const CLAVE_CURSOR = "sync.cursor.supabase";
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const LIMITE_LOTE = 100;
let temporizador = null;
let enCurso = false;



function all(sql, valores = []) {
    return new Promise((resolve, reject) => db.all(sql, valores, (error, filas) =>
        error ? reject(error) : resolve(filas || [])
    ));
}

function parsearPayload(evento) {
    if (typeof evento.payload_json !== "string") return evento;
    try {
        return { ...evento, payload_json: JSON.parse(evento.payload_json) };
    } catch {
        return evento;
    }
}

function obtenerUrlIntercambio() {
    const base = String(process.env.SYNC_REMOTE_URL || "").trim();
    if (!base) return null;
    if (/\/api\/sync\/v1\/exchange\/?$/i.test(base)) return base.replace(/\/$/, "");
    return base.replace(/\/$/, "") + "/api/sync/v1/exchange";
}

async function leerCursor() {
    const filas = await all("SELECT valor FROM configuracion WHERE clave = ?", [CLAVE_CURSOR]);
    const cursor = Number(filas[0]?.valor || 0);
    if (!Number.isSafeInteger(cursor) || cursor < 0) {
        throw new Error("El cursor local de sincronizaciÃ³n no es vÃ¡lido.");
    }
    return cursor;
}

const CLAVES_CONFIGURACION_BOOTSTRAP = new Set([
    "apariencia_general_personalizada",
    "apariencia_explorador_personalizada",
    "textos_generales",
    "estilo_visitante"
]);

const ORDEN_BOOTSTRAP = [
    "plantilla",
    "menu",
    "etiqueta",
    "ficha",
    "ficha_etiqueta",
    "relacion_ficha",
    "multimedia",
    "configuracion"
];

function obtenerUrlBootstrap() {
    const url = obtenerUrlIntercambio();
    return url ? url.replace(/\/exchange\/?$/i, "/bootstrap") : null;
}

async function bootstrapPendiente() {
    const tablas = await all(`
        SELECT name
        FROM sqlite_master
        WHERE type = 'table'
          AND name = 'sync_instalacion_estado'
    `);

    // Las instalaciones anteriores no tienen este marcador:
    // no se bloquea su sincronizaciÃ³n.
    if (!tablas.length) return false;

    const filas = await all(`
        SELECT valor
        FROM sync_instalacion_estado
        WHERE clave = 'bootstrap_contenido'
    `);

    return filas[0]?.valor === "pendiente";
}

function validarSnapshotBootstrap(snapshot) {
    if (
        !snapshot ||
        snapshot.version !== 1 ||
        !Number.isSafeInteger(Number(snapshot.cursor)) ||
        Number(snapshot.cursor) < 0 ||
        !snapshot.entidades ||
        typeof snapshot.entidades !== "object" ||
        Array.isArray(snapshot.entidades) ||
        !Array.isArray(snapshot.manifiestos)
    ) {
        throw new Error("El snapshot inicial recibido no tiene un formato vÃ¡lido.");
    }

    for (const entidad of ORDEN_BOOTSTRAP) {
        const filas = snapshot.entidades[entidad];

        if (!Array.isArray(filas)) {
            throw new Error(`El snapshot no contiene una colecciÃ³n vÃ¡lida para ${entidad}.`);
        }

        for (const fila of filas) {
            if (
                !fila ||
                !UUID_RE.test(String(fila.sync_id || "")) ||
                !Number.isSafeInteger(Number(fila.sync_version)) ||
                Number(fila.sync_version) < 1
            ) {
                throw new Error(`El snapshot contiene una identidad o versiÃ³n invÃ¡lida en ${entidad}.`);
            }
        }
    }

    for (const manifiesto of snapshot.manifiestos) {
        if (
            !manifiesto ||
            !["plantilla", "configuracion"].includes(manifiesto.entidad) ||
            !UUID_RE.test(String(manifiesto.sync_id || "")) ||
            !Number.isSafeInteger(Number(manifiesto.version_resultado)) ||
            Number(manifiesto.version_resultado) < 1
        ) {
            throw new Error("El snapshot contiene un manifiesto de imagen invÃ¡lido.");
        }
    }
}

async function descargarMultimediaBootstrap(fila, url, secreto, archivosNuevos) {
    if (!fila.storage_key) return fila;

    const storageKey = String(fila.storage_key);
    const checksumEsperado = String(fila.checksum_sha256 || "").toLowerCase();
    const extension = path.extname(storageKey).toLowerCase();
    const mimeType = MIME_IMAGENES[extension];

    if (
        !storageKey.startsWith("multimedia/") ||
        !/^[a-f0-9]{64}$/.test(checksumEsperado) ||
        !mimeType ||
        mimeType !== fila.mime_type
    ) {
        throw new Error(`Los metadatos de multimedia ${fila.sync_id} no son vÃ¡lidos.`);
    }

    const tipo = String(fila.tipo_multi || "archivo")
        .replace(/[^a-z0-9_-]/gi, "")
        .toLowerCase() || "archivo";

    const carpeta = obtenerRutaImagenes("multimedia", tipo);
    await fs.promises.mkdir(carpeta, { recursive: true });

    const destino = path.join(
        carpeta,
        `${fila.sync_id}-v${fila.sync_version}${extension}`
    );

    // Si ya existe, solo se reutiliza cuando el checksum coincide.
    try {
        const existente = await fs.promises.readFile(destino);
        const checksumExistente = createHash("sha256")
            .update(existente)
            .digest("hex");

        if (checksumExistente !== checksumEsperado) {
            throw new Error(`Ya existe una multimedia diferente para ${fila.sync_id}.`);
        }

        return {
            ...fila,
            ruta_archivo: path.relative(RAIZ_DATOS, destino)
                .split(path.sep).join("/")
        };
    } catch (error) {
        if (error.code !== "ENOENT") throw error;
    }

    const endpoint = url.replace(/\/exchange\/?$/i, "/media/download") +
        "?key=" + encodeURIComponent(storageKey);

    const respuesta = await fetch(endpoint, {
        headers: { authorization: `Bearer ${secreto}` },
        signal: typeof AbortSignal?.timeout === "function"
            ? AbortSignal.timeout(60000)
            : undefined
    });

    if (!respuesta.ok) {
        throw new Error(`No se pudo descargar multimedia ${fila.sync_id} (HTTP ${respuesta.status}).`);
    }

    const contenido = Buffer.from(await respuesta.arrayBuffer());
    const checksum = createHash("sha256").update(contenido).digest("hex");

    if (checksum !== checksumEsperado) {
        throw new Error(`El checksum de multimedia ${fila.sync_id} no coincide.`);
    }

    const temporal = destino + ".sync-tmp";
    let temporalCreado = false;

    try {
        await fs.promises.writeFile(temporal, contenido, { flag: "wx" });
        temporalCreado = true;
        await fs.promises.rename(temporal, destino);
        temporalCreado = false;

        archivosNuevos.push(destino);
    } catch (error) {
        if (temporalCreado) {
            await fs.promises.unlink(temporal).catch((limpieza) => {
                if (limpieza.code !== "ENOENT") throw limpieza;
            });
        }
        throw error;
    }

    return {
        ...fila,
        ruta_archivo: path.relative(RAIZ_DATOS, destino)
            .split(path.sep).join("/")
    };
}


async function prepararManifiestosBootstrap(snapshot, url, secreto, archivosNuevos) {
    const plantillas = new Map(
        snapshot.entidades.plantilla.map(fila => [fila.sync_id, fila])
    );

    const configuraciones = new Map(
        snapshot.entidades.configuracion.map(fila => [fila.sync_id, fila])
    );

    for (const manifiesto of snapshot.manifiestos) {
        const fila = manifiesto.entidad === "plantilla"
            ? plantillas.get(manifiesto.sync_id)
            : configuraciones.get(manifiesto.sync_id);

        if (!fila || fila.sync_deleted_at) continue;

        const payloadManifiesto = typeof manifiesto.payload_json === "string"
            ? JSON.parse(manifiesto.payload_json)
            : manifiesto.payload_json;

        if (
            !payloadManifiesto ||
            typeof payloadManifiesto !== "object" ||
            Array.isArray(payloadManifiesto)
        ) {
            throw new Error("El contenido de un manifiesto de imagen no es válido.");
        }

        const payloadActual = manifiesto.entidad === "plantilla"
            ? fila.plantilla_json
            : fila.valor;

        const datosActuales = typeof payloadActual === "string"
            ? JSON.parse(payloadActual)
            : payloadActual;

        if (!datosActuales || typeof datosActuales !== "object") continue;

        const rutaActual = manifiesto.entidad === "plantilla"
            ? datosActuales.ventana?.fondoImagen
            : datosActuales.fondoImagen;

        const storageKey = payloadManifiesto.storage_key;

        if (
            typeof rutaActual !== "string" ||
            typeof storageKey !== "string"
        ) continue;

        const rutaNormalizada = rutaActual.replace(/\\/g, "/");
        const rutaRemota = /^https?:\/\//i.test(rutaNormalizada)
            ? new URL(rutaNormalizada).pathname.replace(/^\/+/, "")
            : rutaNormalizada;

        if (!rutaRemota.endsWith(storageKey)) continue;

        const payload = {
            ...payloadManifiesto,
            ...(manifiesto.entidad === "plantilla"
                ? { plantilla_json: fila.plantilla_json }
                : { valor: fila.valor })
        };

        const evento = {
            evento_id: `bootstrap-${manifiesto.entidad}-${manifiesto.sync_id}`,
            entidad: manifiesto.entidad,
            operacion: "UPDATE",
            sync_id: manifiesto.sync_id,
            version_resultado: Number(fila.sync_version),
            payload_json: payload
        };

        const preparado = await prepararImagenConfiguracionEntrante(
            evento,
            url,
            secreto,
            archivosNuevos
        );

        const resultado = obtenerPayload(preparado);

        if (manifiesto.entidad === "plantilla") {
            fila.plantilla_json = resultado.plantilla_json;
        } else {
            fila.valor = resultado.valor;
        }
    }
}


function serializarJSONBootstrap(valor) {
    if (valor === null || valor === undefined) return null;
    return typeof valor === "string" ? valor : JSON.stringify(valor);
}

function obtenerIdPadre(mapa, syncId, descripcion) {
    if (syncId === null || syncId === undefined || syncId === "") return null;

    const id = mapa.get(String(syncId));

    if (!id) {
        throw new Error(`No se encontrÃ³ el registro relacionado: ${descripcion} (${syncId}).`);
    }

    return id;
}

async function insertarBootstrap(consultar, tabla, columnas, valores) {
    const placeholders = columnas.map(() => "?").join(", ");

    const resultado = await consultar(
        `INSERT INTO ${tabla} (${columnas.join(", ")})
         VALUES (${placeholders})`,
        valores
    );

    return Number(resultado.lastID || 0);
}

async function importarSnapshotBootstrap(snapshot) {
    const mapas = {
        plantilla: new Map(),
        menu: new Map(),
        etiqueta: new Map(),
        ficha: new Map()
    };

    await db.withTransaction(async (consultar) => {
        const estado = await consultar(`
            SELECT valor
            FROM sync_instalacion_estado
            WHERE clave = 'bootstrap_contenido'
        `);

        if (estado.rows?.[0]?.valor !== "pendiente") {
            throw new Error("El estado del bootstrap cambiÃ³; se cancela la importaciÃ³n.");
        }

        // No se permite importar encima de contenido preexistente.
        for (const tabla of [
            "plantilla", "menu", "ficha", "etiqueta",
            "ficha_etiqueta", "relacion_ficha", "multimedia"
        ]) {
            const conteo = await consultar(`SELECT COUNT(*) AS cantidad FROM ${tabla}`);

            if (Number(conteo.rows?.[0]?.cantidad || 0) !== 0) {
                throw new Error(
                    `La tabla ${tabla} ya contiene datos. Se cancela el bootstrap para no sobrescribirlos.`
                );
            }
        }

        const configuracionesExistentes = await consultar(`
            SELECT clave
            FROM configuracion
            WHERE clave IN (?, ?, ?, ?)
        `, [...CLAVES_CONFIGURACION_BOOTSTRAP]);

        if (configuracionesExistentes.rows?.length) {
            throw new Error("Ya existen configuraciones de contenido; se cancela el bootstrap.");
        }

        // 1. Plantillas
        for (const fila of snapshot.entidades.plantilla) {
            const id = await insertarBootstrap(
                consultar,
                "plantilla",
                [
                    "nombre", "descripcion", "plantilla_json", "activo",
                    "creado", "actualizado", "sync_id", "sync_version",
                    "sync_deleted_at"
                ],
                [
                    fila.nombre,
                    fila.descripcion,
                    serializarJSONBootstrap(fila.plantilla_json),
                    fila.activo,
                    fila.creado,
                    fila.actualizado,
                    fila.sync_id,
                    fila.sync_version,
                    fila.sync_deleted_at
                ]
            );

            mapas.plantilla.set(fila.sync_id, id);
        }

        // 2. MenÃºs
        for (const fila of snapshot.entidades.menu) {
            const idPlantilla = obtenerIdPadre(
                mapas.plantilla,
                fila.plantilla_sync_id,
                "plantilla del menÃº"
            );

            const id = await insertarBootstrap(
                consultar,
                "menu",
                [
                    "nombre", "descripcion", "imagen", "id_plantilla",
                    "visible", "creado", "actualizado",
                    "apariencia_explorador_json",
                    "sync_id", "sync_version", "sync_deleted_at"
                ],
                [
                    fila.nombre,
                    fila.descripcion,
                    fila.imagen,
                    idPlantilla,
                    fila.visible,
                    fila.creado,
                    fila.actualizado,
                    fila.apariencia_explorador_json,
                    fila.sync_id,
                    fila.sync_version,
                    fila.sync_deleted_at
                ]
            );

            mapas.menu.set(fila.sync_id, id);
        }

        // 3. Etiquetas
        for (const fila of snapshot.entidades.etiqueta) {
            const id = await insertarBootstrap(
                consultar,
                "etiqueta",
                [
                    "nombre", "descripcion", "activo",
                    "sync_id", "sync_version", "sync_deleted_at"
                ],
                [
                    fila.nombre,
                    fila.descripcion,
                    fila.activo,
                    fila.sync_id,
                    fila.sync_version,
                    fila.sync_deleted_at
                ]
            );

            mapas.etiqueta.set(fila.sync_id, id);
        }

        // 4. Fichas. No se importan usuarios ni referencias de usuario.
        for (const fila of snapshot.entidades.ficha) {
            const idMenu = obtenerIdPadre(
                mapas.menu,
                fila.menu_sync_id,
                "menÃº de la ficha"
            );

            const id = await insertarBootstrap(
                consultar,
                "ficha",
                [
                    "id_menu", "titulo", "resumen", "texto", "imagen",
                    "datos_json", "visible", "id_usuario", "creado",
                    "actualizado", "sync_id", "sync_version", "sync_deleted_at"
                ],
                [
                    idMenu,
                    fila.titulo,
                    fila.resumen,
                    fila.texto,
                    fila.imagen,
                    serializarJSONBootstrap(fila.datos_json),
                    fila.visible,
                    null,
                    fila.creado,
                    fila.actualizado,
                    fila.sync_id,
                    fila.sync_version,
                    fila.sync_deleted_at
                ]
            );

            mapas.ficha.set(fila.sync_id, id);
        }

        // 5. Relaciones ficha-etiqueta
        for (const fila of snapshot.entidades.ficha_etiqueta) {
            const idFicha = obtenerIdPadre(
                mapas.ficha,
                fila.ficha_sync_id,
                "ficha de la relaciÃ³n con etiqueta"
            );

            const idEtiqueta = obtenerIdPadre(
                mapas.etiqueta,
                fila.etiqueta_sync_id,
                "etiqueta de la relaciÃ³n"
            );

            await insertarBootstrap(
                consultar,
                "ficha_etiqueta",
                ["id_ficha", "id_etiqueta", "creado", "sync_id", "sync_version", "sync_deleted_at"],
                [
                    idFicha,
                    idEtiqueta,
                    fila.creado,
                    fila.sync_id,
                    fila.sync_version,
                    fila.sync_deleted_at
                ]
            );
        }

        // 6. Relaciones entre fichas
        for (const fila of snapshot.entidades.relacion_ficha) {
            const idOrigen = obtenerIdPadre(
                mapas.ficha,
                fila.ficha_origen_sync_id,
                "ficha de origen de la relaciÃ³n"
            );

            const idDestino = obtenerIdPadre(
                mapas.ficha,
                fila.ficha_destino_sync_id,
                "ficha de destino de la relaciÃ³n"
            );

            await insertarBootstrap(
                consultar,
                "relacion_ficha",
                [
                    "id_ficha_origen", "id_ficha_destino", "tipo_relacion",
                    "sync_id", "sync_version", "sync_deleted_at"
                ],
                [
                    idOrigen,
                    idDestino,
                    fila.tipo_relacion,
                    fila.sync_id,
                    fila.sync_version,
                    fila.sync_deleted_at
                ]
            );
        }

        // 7. Multimedia
        for (const fila of snapshot.entidades.multimedia) {
            const idFicha = obtenerIdPadre(
                mapas.ficha,
                fila.ficha_sync_id,
                "ficha de multimedia"
            );

            await insertarBootstrap(
                consultar,
                "multimedia",
                [
                    "id_ficha", "descripcion", "ruta_archivo", "tipo_multi",
                    "miniatura", "activo", "creado", "actualizado",
                    "sync_id", "sync_version", "sync_deleted_at",
                    "checksum_sha256", "mime_type", "tamano_bytes",
                    "storage_key", "sync_previous_path"
                ],
                [
                    idFicha,
                    fila.descripcion,
                    fila.ruta_archivo,
                    fila.tipo_multi,
                    fila.miniatura,
                    fila.activo,
                    fila.creado,
                    fila.actualizado,
                    fila.sync_id,
                    fila.sync_version,
                    fila.sync_deleted_at,
                    fila.checksum_sha256,
                    fila.mime_type,
                    fila.tamano_bytes,
                    fila.storage_key,
                    fila.sync_previous_path
                ]
            );
        }

        // 8. Solo las cuatro configuraciones autorizadas.
        for (const fila of snapshot.entidades.configuracion) {
            if (!CLAVES_CONFIGURACION_BOOTSTRAP.has(fila.clave)) continue;

            await consultar(
                `INSERT INTO configuracion (
                    clave, valor, actualizado, sync_id, sync_version, sync_deleted_at
                ) VALUES (?, ?, ?, ?, ?, ?)
                ON CONFLICT (clave) DO UPDATE SET
                    valor = excluded.valor,
                    actualizado = excluded.actualizado,
                    sync_id = excluded.sync_id,
                    sync_version = excluded.sync_version,
                    sync_deleted_at = excluded.sync_deleted_at`,
                [
                    fila.clave,
                    fila.valor,
                    fila.actualizado,
                    fila.sync_id,
                    fila.sync_version,
                    fila.sync_deleted_at
                ]
            );
        }

        // Cursor y estado se confirman junto con el contenido.
        await consultar(
            `INSERT INTO configuracion (clave, valor, actualizado)
             VALUES (?, ?, CURRENT_TIMESTAMP)
             ON CONFLICT (clave) DO UPDATE SET
                valor = excluded.valor,
                actualizado = CURRENT_TIMESTAMP`,
            [CLAVE_CURSOR, String(snapshot.cursor)]
        );

        await consultar(`
            UPDATE sync_instalacion_estado
            SET valor = 'completado'
            WHERE clave = 'bootstrap_contenido'
        `);
    });
}

async function completarBootstrapInicial() {
    if (!esModoLocal || !await bootstrapPendiente()) {
        return { estado: "no_necesario" };
    }

    const url = obtenerUrlIntercambio();
    const endpoint = obtenerUrlBootstrap();
    const secreto = process.env.SYNC_SHARED_SECRET;

    if (!url || !endpoint || typeof secreto !== "string" || secreto.length < 32) {
        return { estado: "sin_configurar" };
    }

    if (typeof fetch !== "function") {
        throw new Error("Este entorno de Node.js no incluye fetch.");
    }

    if (!await estaPreparado(Object.keys(ENTIDADES))) {
        return { estado: "esquema_pendiente" };
    }

    const respuesta = await fetch(endpoint, {
        method: "POST",
        headers: {
            authorization: `Bearer ${secreto}`
        },
        signal: typeof AbortSignal?.timeout === "function"
            ? AbortSignal.timeout(60000)
            : undefined
    });

    if (!respuesta.ok) {
        const detalle = await respuesta.text();
        throw new Error(
            `El servidor rechazÃ³ el bootstrap (HTTP ${respuesta.status}): ${detalle.slice(0, 500)}`
        );
    }

    const snapshot = await respuesta.json();
    validarSnapshotBootstrap(snapshot);

    const archivosNuevos = [];

    try {
        // Se preparan primero las imÃ¡genes de configuraciÃ³n y plantillas.
        await prepararManifiestosBootstrap(
            snapshot,
            url,
            secreto,
            archivosNuevos
        );

        // Se descargan los archivos multimedia que todavÃ­a no fueron borrados.
        const multimedia = snapshot.entidades.multimedia;

        for (let i = 0; i < multimedia.length; i++) {
            if (multimedia[i].sync_deleted_at) continue;

            multimedia[i] = await descargarMultimediaBootstrap(
                multimedia[i],
                url,
                secreto,
                archivosNuevos
            );
        }

        await importarSnapshotBootstrap(snapshot);

        return {
            estado: "completado",
            cursor: Number(snapshot.cursor)
        };

    } catch (error) {
        // Se retiran solo archivos creados por este intento.
        for (const ruta of archivosNuevos) {
            try {
                await fs.promises.unlink(ruta);
            } catch (limpieza) {
                if (limpieza.code !== "ENOENT") {
                    console.warn("[bootstrap] No se pudo limpiar un archivo temporal:", limpieza.message);
                }
            }
        }

        throw error;
    }
}

function obtenerPayload(evento) {
    if (evento.payload_json && typeof evento.payload_json === "object") return evento.payload_json;
    try { return JSON.parse(evento.payload_json || "{}"); } catch { return {}; }
}

function obtenerRutaStaging(evento) {
    if (!UUID_RE.test(String(evento.sync_id || "")) ||
        !Number.isSafeInteger(Number(evento.version_resultado)) || Number(evento.version_resultado) < 1) {
        throw new Error("La identidad o versiÃ³n del archivo pendiente no es vÃ¡lida.");
    }
    const payload = obtenerPayload(evento);
    const extension = path.extname(String(payload.storage_key || ""));
    if (!/^\.[a-z0-9]{1,10}$/i.test(extension)) throw new Error("La extensiÃ³n del archivo pendiente no es vÃ¡lida.");
    const raiz = obtenerRutaArchivosPendientes();
    const ruta = path.resolve(raiz, evento.sync_id, `v${evento.version_resultado}${extension}`);
    if (!ruta.startsWith(raiz + path.sep)) throw new Error("La ruta de staging multimedia no es vÃ¡lida.");
    return ruta;
}

async function obtenerBytesPendientes(evento, ruta, payload) {
    try {
        return await fs.promises.readFile(ruta);
    } catch (error) {
        if (error.code !== "ENOENT") throw error;
    }

    // Compatibilidad con eventos creados antes del staging por versiÃ³n:
    // se recupera el archivo actual solo si su checksum coincide exactamente.
    const filas = await all("SELECT ruta_archivo FROM multimedia WHERE sync_id = ?", [evento.sync_id]);
    const rutaLocal = String(filas[0]?.ruta_archivo || "");
    const raizProyecto = RAIZ_DATOS;
    const raizMultimedia = obtenerRutaImagenes("multimedia");
    const absoluta = path.resolve(raizProyecto, rutaLocal);
    const relativa = path.relative(raizMultimedia, absoluta);
    if (!rutaLocal || path.isAbsolute(rutaLocal) || relativa === "" ||
        relativa === ".." || relativa.startsWith(".." + path.sep) || path.isAbsolute(relativa)) {
        throw new Error("No existe una copia local verificable del archivo multimedia pendiente.");
    }
    const contenido = await fs.promises.readFile(absoluta);
    const checksum = createHash("sha256").update(contenido).digest("hex");
    if (checksum !== payload.checksum_sha256) {
        throw new Error("El archivo local cambiÃ³ y ya no coincide con el evento multimedia pendiente.");
    }
    await fs.promises.mkdir(path.dirname(ruta), { recursive: true });
    await fs.promises.writeFile(ruta, contenido);
    return contenido;
}

async function subirMultimediaPendiente(evento, url, secreto) {
    if (evento.entidad !== "multimedia" || evento.operacion === "DELETE") return;

    const payload = obtenerPayload(evento);

    // Los eventos nuevos de metadatos no necesitan transferir archivos.
    // Los eventos antiguos sin esta propiedad conservan su compatibilidad.
    if (
        evento.operacion === "UPDATE" &&
        payload.archivo_cambiado === false
    ) {
        return;
    }
    const ruta = obtenerRutaStaging(evento);
    const contenido = await obtenerBytesPendientes(evento, ruta, payload);
    const checksum = createHash("sha256").update(contenido).digest("hex");
    if (checksum !== payload.checksum_sha256) {
        throw new Error("El archivo multimedia pendiente no coincide con su checksum.");
    }
    const formulario = new FormData();
    formulario.append("storage_key", payload.storage_key);
    formulario.append("checksum_sha256", payload.checksum_sha256);
    formulario.append("mime_type", payload.mime_type || "application/octet-stream");
    formulario.append("file", new Blob([contenido], {
        type: payload.mime_type || "application/octet-stream"
    }), path.basename(ruta));

    const endpoint = url.replace(/\/exchange\/?$/i, "/media/upload");
    const respuesta = await fetch(endpoint, {
        method: "POST",
        headers: { authorization: `Bearer ${secreto}` },
        body: formulario,
        signal: typeof AbortSignal?.timeout === "function" ? AbortSignal.timeout(60000) : undefined
    });
    if (!respuesta.ok) throw new Error(`No se pudo transferir multimedia (HTTP ${respuesta.status}).`);
}



async function prepararMultimediaEntrante(evento, url, secreto, archivosNuevos = []) {
    if (evento.entidad !== "multimedia" || evento.operacion === "DELETE") {
        return parsearPayload(evento);
    }

    if (
        !UUID_RE.test(String(evento.sync_id || "")) ||
        !Number.isSafeInteger(Number(evento.version_resultado)) ||
        Number(evento.version_resultado) < 1
    ) {
        throw new Error("La identidad o versiÃ³n del archivo remoto no es vÃ¡lida.");
    }

    const payload = obtenerPayload(evento);

    // Consultar primero el archivo que ya existe en la instalaciÃ³n local.
    const registros = await all(
        `SELECT ruta_archivo, storage_key, checksum_sha256
         FROM multimedia
         WHERE sync_id = ?`,
        [evento.sync_id]
    );

    const actual = registros[0] || null;

    // Un UPDATE de metadatos conserva el archivo local.
    // No necesita checksum remoto ni descarga.
    if (
        evento.operacion === "UPDATE" &&
        payload.archivo_cambiado === false
    ) {
        if (!actual || !actual.ruta_archivo) {
            throw new Error(
                `No existe un archivo local para aplicar el UPDATE de metadatos. Evento: ${evento.evento_id}.`
            );
        }

        return {
            ...evento,
            payload_json: {
                ...payload,
                ruta_archivo: actual.ruta_archivo
            }
        };
    }

    const checksumRemoto = String(payload.checksum_sha256 || "").toLowerCase();

    if (!/^[a-f0-9]{64}$/.test(checksumRemoto)) {
        throw new Error("El checksum del archivo remoto no es vÃ¡lido.");
    }

    if (actual && actual.ruta_archivo) {
        const raizProyecto = RAIZ_DATOS;
        const rutaRegistrada = String(actual.ruta_archivo);

        // Solo comprobar archivos locales, nunca intentar leer una URL.
        if (!/^https?:\/\//i.test(rutaRegistrada)) {
            const rutaLocal = path.resolve(raizProyecto, rutaRegistrada);
            const rutaRelativa = path.relative(raizProyecto, rutaLocal);

            // Evitar salir de la carpeta del proyecto.
            const perteneceAlProyecto =
                rutaRelativa !== "" &&
                !rutaRelativa.startsWith("..") &&
                !path.isAbsolute(rutaRelativa);

            if (perteneceAlProyecto) {
                try {
                    const contenidoLocal = await fs.promises.readFile(rutaLocal);
                    const checksumLocal = createHash("sha256")
                        .update(contenidoLocal)
                        .digest("hex");

                    // Si el contenido local coincide con el remoto,
                    // conservar el archivo y evitar una descarga innecesaria.
                    if (checksumLocal === checksumRemoto) {
                        return {
                            ...evento,
                            payload_json: {
                                ...payload,
                                ruta_archivo: actual.ruta_archivo
                            }
                        };
                    }
                } catch (error) {
                    if (error.code !== "ENOENT") {
                        throw error;
                    }
                }
            }
        }
    }

    // Si el archivo no existe o su contenido cambiÃ³,
    // descargarlo y validar su integridad.
    const endpoint = url.replace(/\/exchange\/?$/i, "/media/download") +
        "?key=" + encodeURIComponent(payload.storage_key || "");

    const respuesta = await fetch(endpoint, {
        headers: { authorization: `Bearer ${secreto}` },
        signal: typeof AbortSignal?.timeout === "function"
            ? AbortSignal.timeout(60000)
            : undefined
    });

    if (!respuesta.ok) {
        throw new Error(
            `No se pudo descargar multimedia (HTTP ${respuesta.status}). ` +
            `Evento: ${evento.evento_id}. ` +
            `Storage key: ${payload.storage_key || "(vacÃ­a)"}.`
        );
    }

    const contenido = Buffer.from(await respuesta.arrayBuffer());
    const checksum = createHash("sha256")
        .update(contenido)
        .digest("hex");

    if (checksum !== checksumRemoto) {
        throw new Error("El checksum de multimedia recibida no coincide.");
    }

    const tipo = String(payload.tipo_multi || "archivo")
        .replace(/[^a-z0-9_-]/gi, "")
        .toLowerCase() || "archivo";

    const extension = path.extname(String(payload.storage_key || ""));

    if (!/^\.[a-z0-9]{1,10}$/i.test(extension)) {
        throw new Error("La extensiÃ³n multimedia recibida no es vÃ¡lida.");
    }

    const raizProyecto = RAIZ_DATOS;
    const carpeta = obtenerRutaImagenes("multimedia", tipo);

    await fs.promises.mkdir(carpeta, { recursive: true });

    const nombre = `${evento.sync_id}-v${evento.version_resultado}${extension}`;
    const destino = path.join(carpeta, nombre);
    const temporal = destino + ".sync-tmp";

    let existia = true;

    try {
        await fs.promises.access(destino);
    } catch (error) {
        if (error.code !== "ENOENT") throw error;
        existia = false;
    }

    await fs.promises.writeFile(temporal, contenido, { flag: "wx" }).catch(async (error) => {
        if (error.code !== "EEXIST") throw error;

        await fs.promises.unlink(temporal).catch(() => {});

        throw new Error(
            "Ya existe una descarga temporal para este archivo; se evita sobrescribirla."
        );
    });

    await fs.promises.rename(temporal, destino);

    if (!existia) {
        archivosNuevos.push({
            evento_id: evento.evento_id,
            ruta: destino
        });
    }

    return {
        ...evento,
        payload_json: {
            ...payload,
            ruta_archivo: path.relative(raizProyecto, destino)
                .split(path.sep)
                .join("/")
        }
    };
}




async function limpiarStagingConfirmado(eventos, idsConfirmados, idsEnConflicto = []) {
    const confirmados = new Set(idsConfirmados);
    const conflictos = new Set(idsEnConflicto);

    for (const evento of eventos) {
        if (
            !confirmados.has(evento.evento_id) ||
            conflictos.has(evento.evento_id) ||
            !["multimedia", "configuracion", "plantilla"].includes(evento.entidad) ||
            evento.operacion === "DELETE"
        ) continue;

        const payload = obtenerPayload(evento);

        // Los UPDATE de metadatos no tienen archivos en staging.
        if (
            evento.entidad === "multimedia" &&
            evento.operacion === "UPDATE" &&
            payload.archivo_cambiado === false
        ) continue;

        // Solo configuraciones y plantillas con imagen tienen archivos en staging.
        if (
            ["configuracion", "plantilla"].includes(evento.entidad) &&
            payload.storage_key === undefined
        ) continue;

        const ruta = obtenerRutaStaging(evento);

        try {
            await fs.promises.unlink(ruta);
            await fs.promises.rmdir(path.dirname(ruta));
        } catch (error) {
            if (!["ENOENT", "ENOTEMPTY", "EEXIST"].includes(error.code)) {
                throw error;
            }
        }
    }
}

async function guardarConfirmaciones(ids) {
    if (!ids.length) return;
    await db.withTransaction(async (consultar) => {
        const placeholders = ids.map(() => "?").join(", ");
        await consultar(
            `UPDATE sync_eventos SET aplicado = 1 WHERE evento_id IN (${placeholders})`,
            ids
        );
    });
}

async function persistirConflictosRemotos(rechazados, eventosEnviados) {
    const porEvento = new Map(eventosEnviados.map((evento) => [evento.evento_id, parsearPayload(evento)]));
    const conflictos = rechazados.filter((item) => item?.estado === "conflicto" && porEvento.has(item.evento_id));
    if (!conflictos.length) return 0;

    await db.withTransaction(async (consultar) => {
        for (const rechazo of conflictos) {
            const evento = porEvento.get(rechazo.evento_id);
            const definicion = ENTIDADES[evento.entidad];
            if (!definicion) continue;
            const actual = await consultar(
                `SELECT * FROM ${definicion.tabla} WHERE sync_id = ?`,
                [evento.sync_id]
            );
            const hash = createHash("sha256").update(String(evento.evento_id)).digest("hex").slice(0, 32);
            const variante = ((parseInt(hash[16], 16) & 3) | 8).toString(16);
            const conflictoId = `${hash.slice(0, 8)}-${hash.slice(8, 12)}-5${hash.slice(13, 16)}-${variante}${hash.slice(17, 20)}-${hash.slice(20, 32)}`;
            await consultar(`
                INSERT INTO sync_conflictos (
                    conflicto_id, entidad, sync_id, version_local_json,
                    version_remota_json, detectado, resuelto, resolucion
                ) VALUES (?, ?, ?, ?, ?, CURRENT_TIMESTAMP, 0, ?)
                ON CONFLICT (conflicto_id) DO NOTHING
            `, [
                conflictoId, evento.entidad, evento.sync_id,
                JSON.stringify(actual.rows[0] || null),
                JSON.stringify({
                    evento_id: evento.evento_id,
                    version_base: evento.version_base,
                    version_resultado: evento.version_resultado,
                    payload: obtenerPayload(evento),
                    rechazo
                }),
                null
            ]);
        }
    });
    return conflictos.length;
}

async function limpiarDescargasNoAplicadas(archivos, idsNoAplicados) {
    const noAplicados = new Set(idsNoAplicados);
    for (const archivo of archivos) {
        if (!noAplicados.has(archivo.evento_id)) continue;
        try { await fs.promises.unlink(archivo.ruta); }
        catch (error) { if (error.code !== "ENOENT") throw error; }
    }
}

// Solo recolecta archivos generados por el cliente de sincronizaciÃ³n
// (UUID-vN.ext). Nunca toca URLs, rutas heredadas ni archivos subidos manualmente.
async function limpiarMultimediaHuerfana() {
    const raizProyecto = RAIZ_DATOS;
    const raizMultimedia = obtenerRutaImagenes("multimedia");
    const filas = await all("SELECT ruta_archivo FROM multimedia WHERE ruta_archivo IS NOT NULL");
    const referenciados = new Set(filas.map((fila) =>
        path.resolve(raizProyecto, String(fila.ruta_archivo))
    ));
    let carpetas;
    try { carpetas = await fs.promises.readdir(raizMultimedia, { withFileTypes: true }); }
    catch (error) {
        if (error.code === "ENOENT") return 0;
        throw error;
    }
    let eliminados = 0;
    for (const carpeta of carpetas) {
        if (!carpeta.isDirectory() || !/^[a-z0-9_-]+$/i.test(carpeta.name)) continue;
        const rutaCarpeta = path.join(raizMultimedia, carpeta.name);
        const archivos = await fs.promises.readdir(rutaCarpeta, { withFileTypes: true });
        for (const archivo of archivos) {
            if (!archivo.isFile() ||
                !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}-v[1-9][0-9]*\.[a-z0-9]{1,10}$/i.test(archivo.name)) continue;
            const ruta = path.resolve(rutaCarpeta, archivo.name);
            if (referenciados.has(ruta)) continue;
            await fs.promises.unlink(ruta);
            eliminados++;
        }
    }
    return eliminados;
}

async function aplicarEventosEntrantes(eventos, cursor) {
    return db.withTransaction(async (consultar) => {
        const resultado = await procesarLote(
            consultar,
            eventos.map(parsearPayload),
            { registrarRecepcion: true }
        );
        const errores = resultado.rechazados.filter((item) => item.estado === "error" || item.estado === "no_soportado");
        if (errores.length) {
            throw new Error("Hay eventos remotos pendientes de reconciliar; se conserva el cursor para reintentar.");
        }
        await consultar(
            `INSERT INTO configuracion (clave, valor, actualizado)
             VALUES (?, ?, CURRENT_TIMESTAMP)
             ON CONFLICT (clave) DO UPDATE SET valor = excluded.valor, actualizado = CURRENT_TIMESTAMP`,
            [CLAVE_CURSOR, String(cursor)]
        );
        return resultado;
    });
}

const MIME_IMAGENES = Object.freeze({
    ".png": "image/png",
    ".jpg": "image/jpeg",
    ".jpeg": "image/jpeg",
    ".webp": "image/webp",
    ".gif": "image/gif",
    ".svg": "image/svg+xml",
    ".mp4": "video/mp4",
    ".webm": "video/webm",
    ".mp3": "audio/mpeg",
    ".wav": "audio/wav",
    ".ogg": "audio/ogg",
    ".m4a": "audio/mp4",
    ".pdf": "application/pdf"
});

async function prepararImagenFichaSaliente(evento, url, secreto) {
    if (evento.entidad !== "ficha" || evento.operacion === "DELETE") {
        return evento;
    }

    const payload = obtenerPayload(evento);
    const imagen = String(payload.imagen || "").trim();

    if (!imagen) return evento;

    // Las imÃ¡genes que ya tienen URL pÃºblica no necesitan transferirse.
    if (/^https?:\/\//i.test(imagen)) {
        let urlImagen;
        try {
            urlImagen = new URL(imagen);
        } catch {
            throw new Error("La URL de imagen de la ficha no es vÃ¡lida.");
        }

        if (!["http:", "https:"].includes(urlImagen.protocol)) {
            throw new Error("El protocolo de la imagen de la ficha no es vÃ¡lido.");
        }

        return evento;
    }

    if (/^[a-z][a-z0-9+.-]*:/i.test(imagen) || imagen.startsWith("/")) {
        throw new Error("La imagen de la ficha tiene una ruta absoluta no permitida.");
    }

    // Normalizar separadores de Windows sin modificar la ruta almacenada.
    const rutaNormalizada = imagen.replace(/\\/g, "/");
    const segmentos = rutaNormalizada.split("/");

    // Solo se permiten las carpetas conocidas de imÃ¡genes de fichas.
    const carpetasPermitidas = [
        ["imagenes", "fichas"],
        ["imagenes", "importadas-supabase", "migracion", "fichas"]
    ];

    const carpetaRelativa = carpetasPermitidas.find((partes) =>
        segmentos.length > partes.length &&
        partes.every((parte, indice) => segmentos[indice] === parte)
    );

    if (
        !carpetaRelativa ||
        segmentos.some(segmento =>
            !segmento || segmento === "." || segmento === ".."
        )
    ) {
        throw new Error(
            `No se puede transferir automÃ¡ticamente esta ruta de imagen: ${imagen}`
        );
    }

    const raizProyecto = RAIZ_DATOS;
    const carpetaFichas = path.resolve(raizProyecto, ...carpetaRelativa);
    const rutaAbsoluta = path.resolve(raizProyecto, ...segmentos);

    // La ruta resuelta debe permanecer dentro de la carpeta permitida.
    const relativa = path.relative(carpetaFichas, rutaAbsoluta);

    if (
        !relativa ||
        relativa === ".." ||
        relativa.startsWith(".." + path.sep) ||
        path.isAbsolute(relativa)
    ) {
        throw new Error("La ruta de imagen intenta salir de una carpeta permitida.");
    }

    // Verificar tambiÃ©n las ubicaciones reales para impedir escapes
    // mediante enlaces simbÃ³licos.
    const carpetaReal = await fs.promises.realpath(carpetaFichas);
    const archivoReal = await fs.promises.realpath(rutaAbsoluta);
    const relativaReal = path.relative(carpetaReal, archivoReal);

    if (
        !relativaReal ||
        relativaReal === ".." ||
        relativaReal.startsWith(".." + path.sep) ||
        path.isAbsolute(relativaReal)
    ) {
        throw new Error("La imagen no pertenece fÃ­sicamente a la carpeta permitida.");
    }


    if (
        !UUID_RE.test(String(evento.sync_id || "")) ||
        !Number.isSafeInteger(Number(evento.version_resultado)) ||
        Number(evento.version_resultado) < 1
    ) {
        throw new Error("La identidad o versiÃ³n de la ficha no es vÃ¡lida para transferir su imagen.");
    }

    const extension = path.posix.extname(rutaNormalizada).toLowerCase();
    const mimeType = MIME_IMAGENES[extension];

    if (!mimeType) {
        throw new Error(
            `Formato de imagen no admitido para sincronizaciÃ³n: ${extension || "(sin extensiÃ³n)"}`
        );
    }
    const informacion = await fs.promises.stat(archivoReal);

    if (!informacion.isFile()) {
        throw new Error("La ruta de imagen no corresponde a un archivo.");
    }

    const contenido = await fs.promises.readFile(archivoReal);
    const checksum = createHash("sha256").update(contenido).digest("hex");

    // Clave determinista: un archivo diferente por ficha y versiÃ³n.
    const storageKey =
        `fichas/${evento.sync_id}/v${evento.version_resultado}${extension}`;
    const formulario = new FormData();
    formulario.append("storage_key", storageKey);
    formulario.append("checksum_sha256", checksum);
    formulario.append("mime_type", mimeType);
    formulario.append(
        "file",
        new Blob([contenido], { type: mimeType }),
        path.posix.basename(rutaNormalizada)
    );

    const endpoint = url.replace(/\/exchange\/?$/i, "/media/upload");

    const respuesta = await fetch(endpoint, {
        method: "POST",
        headers: { authorization: `Bearer ${secreto}` },
        body: formulario,
        signal: typeof AbortSignal?.timeout === "function"
            ? AbortSignal.timeout(60000)
            : undefined
    });

    if (!respuesta.ok) {
        throw new Error(`No se pudo transferir la imagen de la ficha (HTTP ${respuesta.status}).`);
    }

    const resultado = await respuesta.json();

    if (
        typeof resultado.public_url !== "string" ||
        !/^https?:\/\//i.test(resultado.public_url)
    ) {
        throw new Error("El servidor no devolviÃ³ una URL pÃºblica vÃ¡lida para la imagen.");
    }

    return {
        ...evento,
        payload_json: {
            ...payload,
            imagen: resultado.public_url
        }
    };
}


async function prepararImagenMenuSaliente(evento, url, secreto) {
    if (evento.entidad !== "menu" || evento.operacion === "DELETE") {
        return evento;
    }

    const payload = obtenerPayload(evento);
    const imagen = String(payload.imagen || "").trim();

    if (!imagen) return evento;

    // Las imÃ¡genes pÃºblicas ya estÃ¡n disponibles remotamente.
    if (/^https?:\/\//i.test(imagen)) {
        let urlImagen;

        try {
            urlImagen = new URL(imagen);
        } catch {
            throw new Error("La URL de imagen del menÃº no es vÃ¡lida.");
        }

        if (!["http:", "https:"].includes(urlImagen.protocol)) {
            throw new Error("El protocolo de la imagen del menÃº no es vÃ¡lido.");
        }

        return evento;
    }

    if (/^[a-z][a-z0-9+.-]*:/i.test(imagen) || imagen.startsWith("/")) {
        throw new Error("La imagen del menÃº tiene una ruta absoluta no permitida.");
    }

    const rutaNormalizada = imagen.replace(/\\/g, "/");
    const segmentos = rutaNormalizada.split("/");

    if (
        segmentos.length < 3 ||
        segmentos[0] !== "imagenes" ||
        segmentos[1] !== "menus" ||
        segmentos.some(segmento =>
            !segmento || segmento === "." || segmento === ".."
        )
    ) {
        throw new Error(
            `No se puede transferir automÃ¡ticamente esta ruta de imagen de menÃº: ${imagen}`
        );
    }

    const carpetaMenus = path.resolve(RAIZ_DATOS, "imagenes", "menus");
    const rutaAbsoluta = path.resolve(RAIZ_DATOS, ...segmentos);
    const relativa = path.relative(carpetaMenus, rutaAbsoluta);

    if (
        !relativa ||
        relativa === ".." ||
        relativa.startsWith(".." + path.sep) ||
        path.isAbsolute(relativa)
    ) {
        throw new Error("La ruta de imagen intenta salir de la carpeta de menÃºs.");
    }

    const carpetaReal = await fs.promises.realpath(carpetaMenus);
    const archivoReal = await fs.promises.realpath(rutaAbsoluta);
    const relativaReal = path.relative(carpetaReal, archivoReal);

    if (
        !relativaReal ||
        relativaReal === ".." ||
        relativaReal.startsWith(".." + path.sep) ||
        path.isAbsolute(relativaReal)
    ) {
        throw new Error("La imagen no pertenece fÃ­sicamente a la carpeta de menÃºs.");
    }

    if (
        !UUID_RE.test(String(evento.sync_id || "")) ||
        !Number.isSafeInteger(Number(evento.version_resultado)) ||
        Number(evento.version_resultado) < 1
    ) {
        throw new Error("La identidad o versiÃ³n del menÃº no es vÃ¡lida.");
    }

    const extension = path.posix.extname(rutaNormalizada).toLowerCase();
    const mimeType = MIME_IMAGENES[extension];

    if (!mimeType) {
        throw new Error(
            `Formato de imagen no admitido para sincronizaciÃ³n: ${extension || "(sin extensiÃ³n)"}`
        );
    }

    const informacion = await fs.promises.stat(archivoReal);

    if (!informacion.isFile()) {
        throw new Error("La ruta de imagen no corresponde a un archivo.");
    }

    const contenido = await fs.promises.readFile(archivoReal);
    const checksum = createHash("sha256").update(contenido).digest("hex");

    const storageKey =
        `multimedia/menus/${evento.sync_id}/v${evento.version_resultado}${extension}`;

    const formulario = new FormData();
    formulario.append("storage_key", storageKey);
    formulario.append("checksum_sha256", checksum);
    formulario.append("mime_type", mimeType);
    formulario.append(
        "file",
        new Blob([contenido], { type: mimeType }),
        path.posix.basename(rutaNormalizada)
    );

    const endpoint = url.replace(/\/exchange\/?$/i, "/media/upload");

    const respuesta = await fetch(endpoint, {
        method: "POST",
        headers: { authorization: `Bearer ${secreto}` },
        body: formulario,
        signal: typeof AbortSignal?.timeout === "function"
            ? AbortSignal.timeout(60000)
            : undefined
    });

    if (!respuesta.ok) {
        throw new Error(
            `No se pudo transferir la imagen del menÃº (HTTP ${respuesta.status}).`
        );
    }

    const resultado = await respuesta.json();

    if (
        resultado.storage_key !== storageKey ||
        resultado.checksum_sha256 !== checksum ||
        typeof resultado.public_url !== "string" ||
        !/^https?:\/\//i.test(resultado.public_url)
    ) {
        throw new Error(
            "La respuesta del servidor no confirma la identidad, integridad y URL de la imagen del menÃº."
        );
    }

    return {
        ...evento,
        payload_json: {
            ...payload,
            imagen: resultado.public_url
        }
    };
}


async function sincronizarUnaVez() {
    if (!esModoLocal) throw new Error("El cliente de sincronizaciÃ³n solo se ejecuta desde SQLite local.");
    if (await bootstrapPendiente()) {
        return { estado: "bootstrap_pendiente" };
    }
    const url = obtenerUrlIntercambio();
    const secreto = process.env.SYNC_SHARED_SECRET;
    if (!url || !secreto || secreto.length < 32) {
        return { estado: "sin_configurar" };
    }
    if (typeof fetch !== "function") throw new Error("Este entorno de Node.js no incluye fetch.");

    if (!await estaPreparado(Object.keys(ENTIDADES))) {
        return { estado: "esquema_pendiente" };
    }

    const deviceId = await obtenerIdDispositivo();
    const cursor = await leerCursor();
    const pendientes = await all(
        `SELECT evento_id, origen_device_id, entidad, operacion, sync_id,
                version_base, version_resultado, payload_json, creado
         FROM sync_eventos
         WHERE aplicado = 0 AND entidad IN (${Object.keys(ENTIDADES).map(() => "?").join(", ")})
         ORDER BY id_evento ASC LIMIT ${LIMITE_LOTE}`,
        Object.keys(ENTIDADES)
    );


    const eventosParaEnviar = [];
    const identidadesBloqueadas = new Set();

    for (const evento of pendientes) {
        const identidad = `${evento.entidad}:${evento.sync_id || evento.evento_id}`;

        // Si un evento anterior de la misma entidad y registro
        // no pudo prepararse, conservamos el orden y no enviamos
        // eventos posteriores de ese mismo registro.
        if (identidadesBloqueadas.has(identidad)) {
            continue;
        }

        try {
            let eventoPreparado = parsearPayload(evento);

            await subirMultimediaPendiente(
                eventoPreparado,
                url,
                secreto
            );

            await subirImagenConfiguracionPendiente(
                eventoPreparado,
                url,
                secreto
            );

            eventoPreparado = await prepararImagenFichaSaliente(
                eventoPreparado,
                url,
                secreto
            );

            eventoPreparado = await prepararImagenMenuSaliente(
                eventoPreparado,
                url,
                secreto
            );

            eventosParaEnviar.push(eventoPreparado);

        } catch (error) {
            identidadesBloqueadas.add(identidad);



            console.warn(
                `[SincronizaciÃ³n] Se conserva pendiente el evento ${evento.evento_id}: ${error.message}`
            );
        }
    }


    const respuesta = await fetch(url, {
        method: "POST",
        headers: {
            "content-type": "application/json",
            authorization: `Bearer ${secreto}`
        },
        body: JSON.stringify({
            device_id: deviceId,
            cursor,
            events: eventosParaEnviar
        }),
        signal: typeof AbortSignal?.timeout === "function" ? AbortSignal.timeout(20000) : undefined
    });
    if (!respuesta.ok) {
        const detalle = await respuesta.text();

        throw new Error(
            `El servidor de sincronizaciÃ³n respondiÃ³ HTTP ${respuesta.status}: ${detalle.slice(0, 500)}`
        );
    }
    const datos = await respuesta.json();
    if (!Array.isArray(datos.acknowledged) || !Array.isArray(datos.rejected) ||
        !Array.isArray(datos.events) ||
        !Number.isSafeInteger(Number(datos.next_cursor)) ||
        Number(datos.next_cursor) < cursor) {
        throw new Error("La respuesta del servidor de sincronizaciÃ³n estÃ¡ incompleta.");
    }

    const idsPendientes = new Set(eventosParaEnviar.map((evento) => evento.evento_id));
    const idsConfirmados = new Set(datos.acknowledged);

    if (
        datos.acknowledged.some((id) => typeof id !== "string" || !idsPendientes.has(id)) ||
        idsConfirmados.size !== datos.acknowledged.length
    ) {
        throw new Error("El servidor confirmÃ³ eventos que no corresponden al lote enviado.");
    }

    await persistirConflictosRemotos(datos.rejected || [], eventosParaEnviar);
    await guardarConfirmaciones(datos.acknowledged);
    const idsEnConflictoRemotos = datos.rejected
        .filter(item => item?.estado === "conflicto")
        .map(item => item.evento_id);

    await limpiarStagingConfirmado(
        eventosParaEnviar,
        datos.acknowledged,
        idsEnConflictoRemotos
    );
    const eventosEntrantes = [];
    const archivosNuevos = [];
    let resultadoEntrante;
    try {
        for (const evento of datos.events) {
            let eventoPreparado = await prepararMultimediaEntrante(
                evento,
                url,
                secreto,
                archivosNuevos
            );

            eventoPreparado = await prepararImagenConfiguracionEntrante(
                eventoPreparado,
                url,
                secreto,
                archivosNuevos
            );

            eventosEntrantes.push(eventoPreparado);
        }
        resultadoEntrante = await aplicarEventosEntrantes(eventosEntrantes, Number(datos.next_cursor));
    } catch (error) {
        await limpiarDescargasNoAplicadas(archivosNuevos, archivosNuevos.map((archivo) => archivo.evento_id));
        throw error;
    }
    const idsEnConflicto = resultadoEntrante.rechazados
        .filter((item) => item.estado === "conflicto")
        .map((item) => item.evento_id);
    await limpiarDescargasNoAplicadas(archivosNuevos, idsEnConflicto);
    const multimediaHuerfanaEliminada = await limpiarMultimediaHuerfana();

    // La visita pÃºblica se sirve desde memoria. Al recibir altas, ediciones o
    // borrados remotos se actualiza antes del siguiente pedido del visitante.
    if (eventosEntrantes.length) {
        await require("../cachePublica").actualizarCachePublica([
            "fichas", "menus", "etiquetas"
        ]);
    }

    return {
        estado: "sincronizado",
        enviados: datos.acknowledged.length,
        recibidos: datos.events.length,
        conflictos: (datos.rejected || []).filter((item) => item.estado === "conflicto").length,
        multimediaHuerfanaEliminada,
        cursor: Number(datos.next_cursor)
    };
}

function obtenerUrlListaUsuarios() {
    const url = obtenerUrlIntercambio();
    if (!url) return null;

    return url.replace(/\/exchange\/?$/i, "/users/list");
}

function obtenerUrlBajasUsuarios() {
    const url = obtenerUrlIntercambio();
    if (!url) return null;

    return url.replace(/\/exchange\/?$/i, "/users/deletions");
}

async function sincronizarBajasUsuariosRemotas() {
    if (!esModoLocal) {
        return { eliminados: 0 };
    }

    const url = obtenerUrlBajasUsuarios();
    const secreto = process.env.SYNC_SHARED_SECRET;

    if (!url || !secreto || secreto.length < 32) {
        return { eliminados: 0 };
    }

    const respuesta = await fetch(url, {
        method: "GET",
        headers: {
            Authorization: `Bearer ${secreto}`
        },
        signal: AbortSignal.timeout(15000)
    });

    if (!respuesta.ok) {
        throw new Error(
            `No se pudieron consultar las bajas remotas (HTTP ${respuesta.status}).`
        );
    }

    const resultado = await respuesta.json();

    if (
        !Array.isArray(resultado.bajas) ||
        resultado.bajas.some(uid =>
            typeof uid !== "string" || !UUID_RE.test(uid)
        )
    ) {
        throw new Error("La respuesta de bajas remotas no tiene un formato vÃ¡lido.");
    }

    let eliminados = 0;

    await db.withTransaction(async (consultar) => {
        for (const uid of new Set(resultado.bajas)) {
            const resultadoDelete = await consultar(
                `DELETE FROM usuario WHERE supabase_uid = ?`,
                [uid]
            );

            eliminados += Number(
                resultadoDelete.rowCount ?? resultadoDelete.changes ?? 0
            );
        }
    });

    return { eliminados };
}

async function sincronizarUsuariosRemotos() {
    if (!esModoLocal) {
        return { creados: 0, actualizados: 0, conflictos: 0 };
    }

    const url = obtenerUrlListaUsuarios();
    const secreto = process.env.SYNC_SHARED_SECRET;

    if (!url || !secreto || secreto.length < 32) {
        return { creados: 0, actualizados: 0, conflictos: 0 };
    }

    const respuesta = await fetch(url, {
        method: "GET",
        headers: {
            Authorization: `Bearer ${secreto}`
        },
        signal: AbortSignal.timeout(15000)
    });

    if (!respuesta.ok) {
        throw new Error(
            `No se pudieron consultar los usuarios remotos (HTTP ${respuesta.status}).`
        );
    }

    const resultado = await respuesta.json();

    if (!Array.isArray(resultado.usuarios)) {
        throw new Error("La respuesta de usuarios remotos no tiene un formato vÃ¡lido.");
    }

    let creados = 0;
    let actualizados = 0;
    let conflictos = 0;

    for (const remoto of resultado.usuarios) {
        try {
            const uid = String(remoto.supabase_uid || "").trim();
            const nombre = String(remoto.nombre || "").trim();
            const email = String(remoto.email || "").trim().toLowerCase();
            const rol = String(remoto.rol || "").trim();
            const activo = Number(remoto.activo) === 1 ? 1 : 0;

            if (
                !UUID_RE.test(uid) ||
                !nombre ||
                !email ||
                !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) ||
                !["admin", "editor", "consulta"].includes(rol)
            ) {
                console.warn("[sync usuarios] Perfil remoto invÃ¡lido; se omite.");
                conflictos++;
                continue;
            }

            const existente = await Usuario.obtenerPorSupabaseUID(uid);

            if (existente) {
                await Usuario.actualizarUsuario(
                    existente.id_usuario,
                    { nombre, email, rol, activo }
                );

                actualizados++;
                continue;
            }

            // No vincular automÃ¡ticamente cuentas por coincidencia de email.
            const usuarioPorEmail = await Usuario.obtenerPorEmail(email);

            if (usuarioPorEmail) {
                console.warn(
                    "[sync usuarios] Conflicto de email; no se vincula automÃ¡ticamente:",
                    email
                );
                conflictos++;
                continue;
            }

            // Se crea Ãºnicamente el perfil local.
            // Nunca se copia una contraseÃ±a ni un hash remoto.
            await Usuario.crearUsuario({
                supabase_uid: uid,
                nombre,
                email,
                rol,
                activo
            });

            creados++;

        } catch (error) {
            console.warn(
                "[sync usuarios] No se pudo sincronizar un perfil:",
                error.message
            );
            conflictos++;
        }
    }

    return { creados, actualizados, conflictos };
}

async function ejecutarCiclo() {
    if (
        enCurso ||
        !esModoLocal ||
        !obtenerUrlIntercambio() ||
        !process.env.SYNC_SHARED_SECRET
    ) return;

        enCurso = true;

        try {
            if (await bootstrapPendiente()) {
                const resultadoBootstrap = await completarBootstrapInicial();

                if (resultadoBootstrap.estado !== "completado") {
                    console.log(
                        "[bootstrap] Se pospone la sincronizaciÃ³n:",
                        resultadoBootstrap.estado
                    );
                    return;
                }

                await require("../cachePublica").actualizarCachePublica([
                    "fichas", "menus", "etiquetas"
                ]);

                console.log("[bootstrap] Contenido inicial importado:", resultadoBootstrap);
                return;
            }

            if (!await estaPreparado(Object.keys(ENTIDADES))) {
            console.warn("[sync] Esquema pendiente. Se pospone la sincronizaciÃ³n.");
            return;
        }
        let hayUsuariosPendientes = false;

        // 1. Primero se envÃ­an los cambios locales de usuarios.
        try {
            const usuarios = await procesarColaUsuarios();

            if (usuarios.procesados) {
                console.log(
                    "[sync] Operaciones de usuarios completadas:",
                    usuarios.procesados
                );
            }

            const pendientes = await all(
                "SELECT COUNT(*) AS cantidad FROM cola_sync_usuarios"
            );

            hayUsuariosPendientes =
                Number(pendientes[0]?.cantidad || 0) > 0;

        } catch (error) {
            hayUsuariosPendientes = true;

            console.warn(
                "[sync] No se pudo procesar la cola de usuarios:",
                error.message
            );
        }

        // 2. Se mantiene la sincronizaciÃ³n general de contenidos.
        const resultado = await sincronizarUnaVez();

        if (
            resultado.estado === "sincronizado" &&
            (resultado.enviados || resultado.recibidos || resultado.conflictos)
        ) {
            console.log("[sync] Intercambio completado:", resultado);
        }

        // 3. Solo se reciben perfiles remotos si no quedan cambios
        // locales pendientes de enviar.
        if (!hayUsuariosPendientes) {
            // Primero se aplican las bajas remotas para no recrear perfiles eliminados.
            const bajas = await sincronizarBajasUsuariosRemotas();

            if (bajas.eliminados) {
                console.log(
                    "[sync] Perfiles remotos eliminados localmente:",
                    bajas.eliminados
                );
            }

            // DespuÃ©s se reciben los perfiles remotos que siguen vigentes.
            const usuarios = await sincronizarUsuariosRemotos();

            if (
                usuarios.creados ||
                usuarios.actualizados ||
                usuarios.conflictos
            ) {
                console.log(
                    "[sync] Perfiles de usuarios sincronizados:",
                    usuarios
                );
            }
        } else {
            console.log(
                "[sync usuarios] Se omite la recepciÃ³n porque hay cambios locales pendientes."
            );
        }

    } catch (error) {
        console.warn(
            "[sync] Se reintentarÃ¡ cuando el servidor vuelva a estar disponible:",
            error.message
        );
    } finally {
        enCurso = false;
    }
}

function iniciarSincronizacionAutomatica(intervaloMs = 30000) {
    const secreto = process.env.SYNC_SHARED_SECRET;

    if (
        !esModoLocal ||
        temporizador ||
        !obtenerUrlIntercambio() ||
        typeof secreto !== "string" ||
        secreto.length < 32
    ) {
        return false;
    }

    ejecutarCiclo();
    temporizador = setInterval(ejecutarCiclo, intervaloMs);
    temporizador.unref?.();
    return true;
}

function ejecutar(sql, valores = []) {
    return new Promise((resolve, reject) => {
        db.run(sql, valores, function (error) {
            if (error) return reject(error);
            resolve({ changes: this.changes });
        });
    });
}

function obtenerUrlUsuarios(operacion) {
    const url = obtenerUrlIntercambio();
    if (!url) return null;

    const accion = operacion === "actualizar" ? "update" : "delete";
    return url.replace(/\/exchange\/?$/i, `/users/${accion}`);
}


function detenerSincronizacionAutomatica() {
    if (temporizador) clearInterval(temporizador);
    temporizador = null;
}

function obtenerUrlOperacionUsuario(operacion) {
    const url = obtenerUrlIntercambio();
    if (!url) return null;

    const endpoint = operacion === "actualizar" ? "update" : "delete";
    return url.replace(/\/exchange\/?$/i, `/users/${endpoint}`);
}

function ejecutarSQL(sql, valores = []) {
    return new Promise((resolve, reject) => {
        db.run(sql, valores, function (error) {
            if (error) return reject(error);
            resolve({ changes: this.changes });
        });
    });
}

async function procesarColaUsuarios() {
    const secreto = process.env.SYNC_SHARED_SECRET;
    if (!esModoLocal || !secreto) return { procesados: 0 };

    let procesados = 0;

    while (true) {
        const filas = await all(
            `SELECT id, operacion, supabase_uid, datos
             FROM cola_sync_usuarios
             ORDER BY id ASC
             LIMIT 1`
        );

        const pendiente = filas[0];
        if (!pendiente) break;

        try {
            const url = obtenerUrlOperacionUsuario(pendiente.operacion);
            if (!url) break;

            let datos = {};
            if (pendiente.operacion === "actualizar") {
                try {
                    datos = JSON.parse(pendiente.datos || "{}");
                } catch {
                    throw new Error("Los datos de actualizaciÃ³n en cola no son vÃ¡lidos.");
                }
            }

            const respuesta = await fetch(url, {
                method: "POST",
                headers: {
                    "Content-Type": "application/json",
                    "Authorization": `Bearer ${secreto}`
                },
                body: JSON.stringify({
                    supabase_uid: pendiente.supabase_uid,
                    ...datos
                }),
                signal: AbortSignal.timeout(15000)
            });

            if (!respuesta.ok) {
                throw new Error(`El servidor remoto respondiÃ³ HTTP ${respuesta.status}.`);
            }

            await ejecutarSQL(
                `DELETE FROM cola_sync_usuarios WHERE id = ?`,
                [pendiente.id]
            );
            procesados++;
        } catch (error) {
            await ejecutarSQL(
                `UPDATE cola_sync_usuarios
                 SET intentos = intentos + 1, ultimo_error = ?
                 WHERE id = ?`,
                [String(error.message || "Error de sincronizaciÃ³n").slice(0, 500), pendiente.id]
            );
            // Se conserva este elemento y los posteriores; se reintenta en el prÃ³ximo ciclo.
            break;
        }
    }

    return { procesados };
}


async function subirImagenConfiguracionPendiente(evento, url, secreto) {
    if (
        !["configuracion", "plantilla"].includes(evento.entidad) ||
        evento.operacion === "DELETE"
    ) return evento;

    const payload = obtenerPayload(evento);

    if (payload.storage_key === undefined) return evento;

    const manifiestoValido = String(payload.storage_key).startsWith("configuracion/") &&
        /^[a-f0-9]{64}$/i.test(String(payload.checksum_sha256 || ""));

    if (!manifiestoValido) {
        throw new Error("El manifiesto de imagen pendiente no es vÃ¡lido.");
    }

    if (
        evento.entidad === "configuracion" &&
        payload.clave !== "apariencia_explorador_personalizada"
    ) {
        throw new Error("El manifiesto de imagen de configuraciÃ³n pendiente no es vÃ¡lido.");
    }

    if (evento.entidad === "plantilla") {
        let plantilla;

        try {
            plantilla = JSON.parse(payload.plantilla_json);
        } catch {
            throw new Error("El JSON de la plantilla pendiente no es vÃ¡lido.");
        }

        if (
            !plantilla ||
            typeof plantilla !== "object" ||
            Array.isArray(plantilla) ||
            !plantilla.ventana ||
            typeof plantilla.ventana !== "object" ||
            Array.isArray(plantilla.ventana) ||
            typeof plantilla.ventana.fondoImagen !== "string" ||
            !plantilla.ventana.fondoImagen.replace(/\\/g, "/")
                .startsWith("imagenes/configuracion/")
        ){
            throw new Error("El fondo de la plantilla no coincide con su manifiesto.");
        }
    }

    const ruta = obtenerRutaStaging(evento);
    const contenido = await fs.promises.readFile(ruta);
    const checksum = createHash("sha256").update(contenido).digest("hex");

    if (checksum !== String(payload.checksum_sha256).toLowerCase()) {
        throw new Error("La imagen pendiente no coincide con su checksum.");
    }

    const mimeType = MIME_IMAGENES[path.extname(ruta).toLowerCase()];

    if (!mimeType || mimeType !== payload.mime_type) {
        throw new Error("El formato de la imagen pendiente no es vÃ¡lido.");
    }

    const formulario = new FormData();
    formulario.append("storage_key", payload.storage_key);
    formulario.append("checksum_sha256", payload.checksum_sha256);
    formulario.append("mime_type", mimeType);
    formulario.append(
        "file",
        new Blob([contenido], { type: mimeType }),
        path.basename(ruta)
    );

    const endpoint = url.replace(/\/exchange\/?$/i, "/media/upload");

    const respuesta = await fetch(endpoint, {
        method: "POST",
        headers: { authorization: `Bearer ${secreto}` },
        body: formulario,
        signal: typeof AbortSignal?.timeout === "function"
            ? AbortSignal.timeout(60000)
            : undefined
    });

    if (!respuesta.ok) {
        throw new Error(`No se pudo transferir la imagen pendiente (HTTP ${respuesta.status}).`);
    }

    return evento;
}



async function prepararImagenConfiguracionEntrante(
    evento,
    url,
    secreto,
    archivosNuevos = []
) {
    if (
        !["configuracion", "plantilla"].includes(evento.entidad) ||
        evento.operacion === "DELETE"
    ) return parsearPayload(evento);

    const payload = obtenerPayload(evento);

    if (payload.storage_key === undefined) {
        return parsearPayload(evento);
    }

    if (
        !String(payload.storage_key).startsWith("configuracion/") ||
        !/^[a-f0-9]{64}$/i.test(String(payload.checksum_sha256 || "")) ||
        !UUID_RE.test(String(evento.sync_id || "")) ||
        !Number.isSafeInteger(Number(evento.version_resultado)) ||
        Number(evento.version_resultado) < 1
    ) {
        throw new Error("El manifiesto de imagen recibido no es vÃ¡lido.");
    }

    if (
        evento.entidad === "configuracion" &&
        payload.clave !== "apariencia_explorador_personalizada"
    ) {
        throw new Error("El manifiesto de imagen de configuraciÃ³n recibida no es vÃ¡lido.");
    }

    const extension = path.extname(payload.storage_key).toLowerCase();
    const mimeType = MIME_IMAGENES[extension];

    if (
        ![".jpg", ".jpeg", ".png", ".webp", ".gif"].includes(extension) ||
        !mimeType ||
        mimeType !== payload.mime_type
    ) {
        throw new Error("El formato de la imagen recibida no estÃ¡ permitido.");
    }

    const endpoint = url.replace(/\/exchange\/?$/i, "/media/download") +
        "?key=" + encodeURIComponent(payload.storage_key);

    const respuesta = await fetch(endpoint, {
        headers: { authorization: `Bearer ${secreto}` },
        signal: typeof AbortSignal?.timeout === "function"
            ? AbortSignal.timeout(60000)
            : undefined
    });

    if (!respuesta.ok) {
        throw new Error(`No se pudo descargar la imagen (HTTP ${respuesta.status}).`);
    }

    const contenido = Buffer.from(await respuesta.arrayBuffer());
    const checksum = createHash("sha256").update(contenido).digest("hex");

    if (checksum !== String(payload.checksum_sha256).toLowerCase()) {
        throw new Error("El checksum de la imagen recibida no coincide.");
    }

    let objeto;
    let rutaImagen;

    try {
        if (evento.entidad === "configuracion") {
            objeto = JSON.parse(payload.valor);
            rutaImagen = objeto?.fondoImagen;
        } else {
            objeto = JSON.parse(payload.plantilla_json);
            rutaImagen = objeto?.ventana?.fondoImagen;
        }
    } catch {
        throw new Error("El JSON recibido no es vÃ¡lido.");
    }

    if (!objeto || typeof objeto !== "object" || Array.isArray(objeto)) {
        throw new Error("El contenido JSON recibido no tiene un formato vÃ¡lido.");
    }

    if (
        evento.entidad === "plantilla" &&
        (
            !objeto.ventana ||
            typeof objeto.ventana !== "object" ||
            Array.isArray(objeto.ventana)
        )
    ) {
        throw new Error("La plantilla recibida no contiene una ventana vÃ¡lida.");
    }

    const rutaNormalizada = typeof rutaImagen === "string"
        ? rutaImagen.replace(/\\/g, "/")
        : "";

    let rutaRemota = "";

    try {
        rutaRemota = new URL(rutaNormalizada).pathname.replace(/^\/+/, "");
    } catch {
        // La ruta puede no ser una URL absoluta.
    }

    const coincideRutaLocal = rutaNormalizada.startsWith(
        "imagenes/configuracion/"
    );

    const coincideRutaRemota = rutaRemota.endsWith(
        String(payload.storage_key)
    );

    if (!coincideRutaLocal && !coincideRutaRemota) {
        throw new Error(
            `La ruta de imagen no coincide. ` +
            `Entidad: ${evento.entidad}; ` +
            `sync_id: ${evento.sync_id}; ` +
            `ruta: ${rutaNormalizada}; ` +
            `storage_key: ${payload.storage_key}`
        );
    }

    const raizProyecto = RAIZ_DATOS;
    const carpeta = obtenerRutaImagenes("configuracion");

    await fs.promises.mkdir(carpeta, { recursive: true });

    const nombre = `${evento.sync_id}-v${evento.version_resultado}${extension}`;
    const destino = path.join(carpeta, nombre);
    const temporal = destino + ".sync-tmp";

    let existia = false;

    try {
        const contenidoExistente = await fs.promises.readFile(destino);
        const checksumExistente = createHash("sha256")
            .update(contenidoExistente)
            .digest("hex");

        if (checksumExistente !== checksum) {
            throw new Error(
                "Ya existe una imagen local con contenido diferente para este evento."
            );
        }

        existia = true;
    } catch (error) {
        if (error.code !== "ENOENT") throw error;
    }

    if (!existia) {
        let temporalCreado = false;

        try {
            await fs.promises.writeFile(temporal, contenido, { flag: "wx" });
            temporalCreado = true;

            await fs.promises.rename(temporal, destino);
            temporalCreado = false;

        } catch (error) {
            if (temporalCreado) {
                try {
                    await fs.promises.unlink(temporal);
                } catch (errorLimpieza) {
                    if (errorLimpieza.code !== "ENOENT") throw errorLimpieza;
                }
            }

            if (!["EEXIST", "EPERM"].includes(error.code)) throw error;

            let contenidoExistente;

            try {
                contenidoExistente = await fs.promises.readFile(destino);
            } catch (errorDestino) {
                if (errorDestino.code === "ENOENT") throw error;
                throw errorDestino;
            }

            const checksumExistente = createHash("sha256")
                .update(contenidoExistente)
                .digest("hex");

            if (checksumExistente !== checksum) {
                throw new Error(
                    "La imagen local existente no coincide con el evento recibido."
                );
            }

            existia = true;
        }
    }

    if (!existia) {
        archivosNuevos.push({
            evento_id: evento.evento_id,
            ruta: destino
        });
    }

    const rutaLocal = path.relative(raizProyecto, destino)
        .split(path.sep)
        .join("/");

    const objetoActualizado = evento.entidad === "configuracion"
        ? {
            ...objeto,
            fondoImagen: rutaLocal
        }
        : {
            ...objeto,
            ventana: {
                ...objeto.ventana,
                fondoImagen: rutaLocal
            }
        };

    return {
        ...evento,
        payload_json: evento.entidad === "configuracion"
            ? {
                ...payload,
                valor: JSON.stringify(objetoActualizado)
            }
            : {
                ...payload,
                plantilla_json: JSON.stringify(objetoActualizado)
            }
    };
}


module.exports = {
    sincronizarUnaVez,
    iniciarSincronizacionAutomatica,
    detenerSincronizacionAutomatica,
    procesarColaUsuarios,
    sincronizarUsuariosRemotos,
    sincronizarBajasUsuariosRemotas,
    completarBootstrapInicial,

    // Reutilizadas por la sincronizaciÃ³n inicial.
    prepararMultimediaEntrante,
    prepararImagenConfiguracionEntrante
};
