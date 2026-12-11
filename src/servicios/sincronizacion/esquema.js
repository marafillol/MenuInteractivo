
const db = require("../../database");
const { esModoLocal } = require("../../config/modoServidor");

function all(sql, valores = []) {
    return new Promise((resolve, reject) => db.all(sql, valores, (error, filas) =>
        error ? reject(error) : resolve(filas || [])
    ));
}

const ENTIDADES = [
    "plantilla",
    "menu",
    "ficha",
    "etiqueta",
    "ficha_etiqueta",
    "relacion_ficha",
    "multimedia",
    "configuracion"
];

const COLUMNAS_SINCRONIZACION = [
    "sync_id",
    "sync_version",
    "sync_deleted_at"
];

const COLUMNAS_MULTIMEDIA = [
    "checksum_sha256",
    "mime_type",
    "tamano_bytes",
    "storage_key",
    "sync_previous_path"
];

const COLUMNAS_COLA_USUARIOS = [
    "id",
    "operacion",
    "supabase_uid",
    "datos",
    "creado",
    "intentos",
    "ultimo_error"
];

const COLUMNAS_AUXILIARES = {
    sync_eventos: [
        "id_evento",
        "evento_id",
        "origen_device_id",
        "entidad",
        "operacion",
        "sync_id",
        "version_base",
        "version_resultado",
        "payload_json",
        "creado",
        "aplicado"
    ],
    sync_dispositivos: [
        "device_id",
        "nombre",
        "cursor_ultimo",
        "activo",
        "creado",
        "ultimo_contacto"
    ],
    sync_conflictos: [
        "conflicto_id",
        "entidad",
        "sync_id",
        "version_local_json",
        "version_remota_json",
        "detectado",
        "resuelto",
        "resolucion"
    ]
};

async function columnasDe(tabla) {
    if (!/^[a-z_][a-z0-9_]*$/i.test(tabla)) {
        throw new Error("Nombre de tabla no válido.");
    }

    if (esModoLocal) {
        return all(`PRAGMA table_info("${tabla}")`);
    }

    return all(
        `SELECT column_name AS name
         FROM information_schema.columns
         WHERE table_schema = 'public'
         AND table_name = ?`,
        [tabla]
    );
}

async function tieneIndiceUnicoSyncId(tabla) {
    const nombreIndice = `ux_${tabla}_sync_id`;

    if (esModoLocal) {
        const indices = await all(`PRAGMA index_list("${tabla}")`);

        return indices.some((indice) =>
            indice.name === nombreIndice && Number(indice.unique) === 1
        );
    }

    const indices = await all(
        `SELECT ci.relname AS name
         FROM pg_class ct
         JOIN pg_namespace ns ON ns.oid = ct.relnamespace
         JOIN pg_index ix ON ix.indrelid = ct.oid
         JOIN pg_class ci ON ci.oid = ix.indexrelid
         WHERE ns.nspname = 'public'
         AND ct.relname = ?
         AND ci.relname = ?
         AND ix.indisunique = TRUE`,
        [tabla, nombreIndice]
    );

    return indices.length > 0;
}

async function tieneColumnas(tabla, columnasRequeridas) {
    const columnas = await columnasDe(tabla);
    const nombres = new Set(columnas.map((columna) => columna.name));
    const faltantes = columnasRequeridas.filter((nombre) => !nombres.has(nombre));

    if (faltantes.length > 0) {
        console.error(
            `[SYNC][ESQUEMA] Tabla ${tabla}: faltan columnas: ${faltantes.join(", ")}`
        );
        return false;
    }

    return true;
}

async function verificarIndice(tabla) {
    const existe = await tieneIndiceUnicoSyncId(tabla);

    if (!existe) {
        console.error(
            `[SYNC][ESQUEMA] Tabla ${tabla}: falta el índice único ux_${tabla}_sync_id`
        );
    }

    return existe;
}

async function estaPreparado(tablas) {
    if (typeof db.withTransaction !== "function") {
        console.error("[SYNC][ESQUEMA] db.withTransaction no está disponible.");
        return false;
    }

    if (!Array.isArray(tablas)) {
        console.error("[SYNC][ESQUEMA] El argumento tablas no es un array.");
        return false;
    }

    try {
        const entidadesSolicitadas = new Set(tablas);

        for (const tabla of entidadesSolicitadas) {
            if (ENTIDADES.includes(tabla)) {
                if (!await tieneColumnas(tabla, COLUMNAS_SINCRONIZACION)) {
                    return false;
                }

                if (!await verificarIndice(tabla)) {
                    return false;
                }

                continue;
            }

            const columnasAuxiliares = COLUMNAS_AUXILIARES[tabla];

            if (!columnasAuxiliares) {
                console.error(
                    `[SYNC][ESQUEMA] Tabla no reconocida: ${tabla}`
                );
                return false;
            }

            if (!await tieneColumnas(tabla, columnasAuxiliares)) {
                return false;
            }
        }

        if (!await tieneColumnas("sync_eventos", COLUMNAS_AUXILIARES.sync_eventos)) {
            return false;
        }

        if (
            entidadesSolicitadas.has("multimedia") &&
            !await tieneColumnas("multimedia", COLUMNAS_MULTIMEDIA)
        ) {
            return false;
        }

        const preparacionCompleta = ENTIDADES.every(
            (entidad) => entidadesSolicitadas.has(entidad)
        );

        if (preparacionCompleta) {
            for (const [tabla, columnas] of Object.entries(COLUMNAS_AUXILIARES)) {
                if (tabla === "sync_eventos") continue;

                if (!await tieneColumnas(tabla, columnas)) {
                    return false;
                }
            }

            if (
                esModoLocal &&
                !await tieneColumnas("cola_sync_usuarios", COLUMNAS_COLA_USUARIOS)
            ) {
                return false;
            }
        }

        return true;
    } catch (error) {
        console.error(
            "[SYNC][ESQUEMA] Error al verificar preparación:",
            error.code || "sin_codigo",
            error.message
        );
        return false;
    }
}

module.exports = {
    estaPreparado,
    columnasDe
};
