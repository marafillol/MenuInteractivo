
const db = require("../../database");
const fs = require("fs");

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

const COLUMNAS_SYNC = [
    ["sync_id", "TEXT"],
    ["sync_version", "INTEGER NOT NULL DEFAULT 1"],
    ["sync_deleted_at", "TEXT"]
];

const COLUMNAS_MULTIMEDIA = [
    ["checksum_sha256", "TEXT"],
    ["mime_type", "TEXT"],
    ["tamano_bytes", "BIGINT"],
    ["storage_key", "TEXT"],
    ["sync_previous_path", "TEXT"]
];

async function inicializarEsquemaNuevo() {
    const rutaMarca = db.rutaMarcaInstalacion;

    // Solo se permite inicializar si la base fue creada por esta instalación.
    if (!rutaMarca || !fs.existsSync(rutaMarca)) {
        return false;
    }

    const resultado = await db.withTransaction(async (consultar) => {
        const marcaExiste = await consultar(`
            SELECT name
            FROM sqlite_master
            WHERE type = 'table'
            AND name = 'sync_instalacion_estado'
        `);

        if (!marcaExiste.rows.length) {
            return {
                inicializado: false,
                completado: false
            };
        }

        // El contenido remoto todavía debe descargarse e importarse.
        await consultar(`
            INSERT OR IGNORE INTO sync_instalacion_estado (clave, valor)
            VALUES ('bootstrap_contenido', 'pendiente')
        `);

        const marca = await consultar(`
            SELECT valor
            FROM sync_instalacion_estado
            WHERE clave = 'esquema_contenido'
        `);

        const estado = marca.rows[0]?.valor;

        // Permite recuperar una interrupción posterior al commit.
        if (estado === "completado") {
            return {
                inicializado: false,
                completado: true
            };
        }

        if (estado !== "pendiente") {
            return {
                inicializado: false,
                completado: false
            };
        }

        // Comprobar que las tablas principales ya fueron creadas.
        for (const tabla of ENTIDADES) {
            const existente = await consultar(`
                SELECT name
                FROM sqlite_master
                WHERE type = 'table'
                AND name = ?
            `, [tabla]);

            if (!existente.rows.length) {
                throw new Error(`Falta la tabla principal ${tabla}.`);
            }
        }

        // Agregar metadatos de sincronización.
        for (const tabla of ENTIDADES) {
            const resultado = await consultar(
                `PRAGMA table_info("${tabla}")`
            );

            const existentes = new Set(
                resultado.rows.map((columna) => columna.name)
            );

            for (const [columna, tipo] of COLUMNAS_SYNC) {
                if (!existentes.has(columna)) {
                    await consultar(
                        `ALTER TABLE "${tabla}" ADD COLUMN "${columna}" ${tipo}`
                    );
                }
            }

            await consultar(`
                CREATE UNIQUE INDEX IF NOT EXISTS
                "ux_${tabla}_sync_id"
                ON "${tabla}" (sync_id)
            `);
        }

        // Metadatos adicionales para archivos multimedia.
        const columnasMultimedia = await consultar(
            'PRAGMA table_info("multimedia")'
        );

        const existentesMultimedia = new Set(
            columnasMultimedia.rows.map((columna) => columna.name)
        );

        for (const [columna, tipo] of COLUMNAS_MULTIMEDIA) {
            if (!existentesMultimedia.has(columna)) {
                await consultar(
                    `ALTER TABLE multimedia ADD COLUMN "${columna}" ${tipo}`
                );
            }
        }

        // Tablas auxiliares de sincronización.
        await consultar(`
            CREATE TABLE IF NOT EXISTS sync_dispositivos (
                device_id TEXT PRIMARY KEY,
                nombre TEXT NOT NULL,
                cursor_ultimo INTEGER NOT NULL DEFAULT 0,
                activo INTEGER NOT NULL DEFAULT 1,
                creado TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
                ultimo_contacto TEXT
            )
        `);

        await consultar(`
            CREATE TABLE IF NOT EXISTS sync_eventos (
                id_evento INTEGER PRIMARY KEY AUTOINCREMENT,
                evento_id TEXT NOT NULL UNIQUE,
                origen_device_id TEXT NOT NULL,
                entidad TEXT NOT NULL,
                operacion TEXT NOT NULL,
                sync_id TEXT NOT NULL,
                version_base INTEGER,
                version_resultado INTEGER NOT NULL,
                payload_json TEXT,
                creado TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
                aplicado INTEGER NOT NULL DEFAULT 0
            )
        `);

        await consultar(`
            CREATE TABLE IF NOT EXISTS sync_conflictos (
                conflicto_id TEXT PRIMARY KEY,
                entidad TEXT NOT NULL,
                sync_id TEXT NOT NULL,
                version_local_json TEXT NOT NULL,
                version_remota_json TEXT NOT NULL,
                detectado TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
                resuelto INTEGER NOT NULL DEFAULT 0,
                resolucion TEXT
            )
        `);

        await consultar(`
            CREATE INDEX IF NOT EXISTS ix_sync_eventos_pendientes
            ON sync_eventos (aplicado, id_evento)
        `);

        await consultar(`
            CREATE INDEX IF NOT EXISTS ix_sync_conflictos_pendientes
            ON sync_conflictos (resuelto, detectado)
        `);


        // Verificar todas las columnas antes de completar la preparación.
        for (const tabla of ENTIDADES) {
            const resultado = await consultar(
                `PRAGMA table_info("${tabla}")`
            );

            const nombres = new Set(
                resultado.rows.map((columna) => columna.name)
            );

            const requeridas = [
                ...COLUMNAS_SYNC,
                ...(tabla === "multimedia" ? COLUMNAS_MULTIMEDIA : [])
            ];

            for (const [columna] of requeridas) {
                if (!nombres.has(columna)) {
                    throw new Error(
                        `No se pudo preparar ${tabla}.${columna}.`
                    );
                }
            }

            const indices = await consultar(
                `PRAGMA index_list("${tabla}")`
            );

            const indiceUnico = indices.rows.some((indice) =>
                indice.name === `ux_${tabla}_sync_id` &&
                Number(indice.unique) === 1
            );

            if (!indiceUnico) {
                throw new Error(
                    `No se pudo verificar el índice único de ${tabla}.`
                );
            }
        }

        // Verificar las columnas de las tablas auxiliares.
        const columnasAuxiliares = {
            sync_eventos: [
                "id_evento", "evento_id", "origen_device_id",
                "entidad", "operacion", "sync_id", "version_base",
                "version_resultado", "payload_json", "creado", "aplicado"
            ],
            sync_dispositivos: [
                "device_id", "nombre", "cursor_ultimo",
                "activo", "creado", "ultimo_contacto"
            ],
            sync_conflictos: [
                "conflicto_id", "entidad", "sync_id",
                "version_local_json", "version_remota_json",
                "detectado", "resuelto", "resolucion"
            ]
        };

        for (const [tabla, requeridas] of Object.entries(columnasAuxiliares)) {
            const resultado = await consultar(
                `PRAGMA table_info("${tabla}")`
            );

            const nombres = new Set(
                resultado.rows.map((columna) => columna.name)
            );

            for (const columna of requeridas) {
                if (!nombres.has(columna)) {
                    throw new Error(
                        `No se pudo preparar ${tabla}.${columna}.`
                    );
                }
            }
        }


        await consultar(`
            UPDATE sync_instalacion_estado
            SET valor = 'completado'
            WHERE clave = 'esquema_contenido'
        `);

        return {
            inicializado: true,
            completado: true
        };
    });

    // Eliminar la marca auxiliar únicamente después del commit.
    if (resultado.completado && fs.existsSync(rutaMarca)) {
        fs.unlinkSync(rutaMarca);
    }

    if (resultado.inicializado) {
        console.log("[sync] Esquema de instalación nueva preparado.");
    }

    return resultado.inicializado;
}

module.exports = { inicializarEsquemaNuevo };
