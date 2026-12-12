const { randomUUID, timingSafeEqual } = require("node:crypto");
const { esModoSupabase } = require("../../config/modoServidor");
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

const CLAVES_CONFIGURACION_SINCRONIZABLES = new Set([
    "apariencia_general_personalizada",
    "apariencia_explorador_personalizada",
    "textos_generales",
    "estilo_visitante"
]);

const ENTIDADES = {

    plantilla: {
        tabla: "plantilla",
        campos: ["nombre", "descripcion", "plantilla_json", "activo"],
        requeridos: ["nombre", "plantilla_json"]
    },
    menu: {
        tabla: "menu",
        campos: [
            "nombre",
            "descripcion",
            "imagen",
            "visible",
            "creado",
            "actualizado"
        ],
        padre: { campo: "plantilla_sync_id", tabla: "plantilla", id: "id_plantilla", destino: "id_plantilla" },
        requeridos: ["nombre"]
    },
    ficha: {
        tabla: "ficha",
        campos: ["titulo", "resumen", "texto", "imagen", "datos_json", "visible", "creado", "actualizado"],
        padre: { campo: "menu_sync_id", tabla: "menu", id: "id_menu", destino: "id_menu" },
        requeridos: ["titulo"]
    },
    etiqueta: {
        tabla: "etiqueta",
        campos: ["nombre", "descripcion", "activo"],
        requeridos: ["nombre"]
    },
    multimedia: {
        tabla: "multimedia",
        campos: [
            "descripcion", "ruta_archivo", "tipo_multi", "miniatura", "activo",
            "checksum_sha256", "mime_type", "tamano_bytes", "storage_key", "creado", "actualizado"
        ],
        padre: { campo: "ficha_sync_id", tabla: "ficha", id: "id_ficha", destino: "id_ficha" },
        requeridos: ["ruta_archivo", "tipo_multi", "storage_key", "checksum_sha256"]
    },
    relacion_ficha: {
        tabla: "relacion_ficha",
        campos: ["tipo_relacion"],
        padres: [
            { campo: "ficha_origen_sync_id", tabla: "ficha", id: "id_ficha", destino: "id_ficha_origen" },
            { campo: "ficha_destino_sync_id", tabla: "ficha", id: "id_ficha", destino: "id_ficha_destino" }
        ],
        requeridos: ["tipo_relacion"]
    },
    ficha_etiqueta: {
        tabla: "ficha_etiqueta",
        campos: ["creado"],
        padres: [
            { campo: "ficha_sync_id", tabla: "ficha", id: "id_ficha", destino: "id_ficha" },
            { campo: "etiqueta_sync_id", tabla: "etiqueta", id: "id_etiqueta", destino: "id_etiqueta" }
        ]
    },

    configuracion: {
        tabla: "configuracion",
        campos: ["clave", "valor"],
        requeridos: ["clave", "valor"]
    }
};

function secretoValido(recibido, esperado) {
    if (typeof recibido !== "string" || typeof esperado !== "string") return false;
    const a = Buffer.from(recibido);
    const b = Buffer.from(esperado);
    return a.length === b.length && timingSafeEqual(a, b);
}

function normalizarPayload(valor) {
    if (valor && typeof valor === "object") return valor;
    if (typeof valor === "string") {
        try { return JSON.parse(valor); } catch { return {}; }
    }
    return {};
}

function parsearPayloadEstricto(valor) {
    let payload = valor;

    if (typeof payload === "string") {
        try {
            payload = JSON.parse(payload);
        } catch {
            throw new Error("El payload del evento no contiene JSON válido.");
        }
    }

    if (
        !payload ||
        typeof payload !== "object" ||
        Array.isArray(payload)
    ) {
        throw new Error("El payload del evento debe ser un objeto JSON.");
    }

    return payload;
}

function ordenarObjeto(valor) {
    if (Array.isArray(valor)) {
        return valor.map(ordenarObjeto);
    }

    if (valor && typeof valor === "object") {
        return Object.fromEntries(
            Object.keys(valor)
                .sort()
                .map(clave => [clave, ordenarObjeto(valor[clave])])
        );
    }

    return valor;
}

function payloadsIguales(a, b) {
    return JSON.stringify(ordenarObjeto(parsearPayloadEstricto(a))) ===
        JSON.stringify(ordenarObjeto(parsearPayloadEstricto(b)));
}

async function buscarIdPadre(consultar, padre, syncId) {
    if (typeof syncId !== "string" || !syncId) {
        throw new Error("El evento no contiene la identidad compartida de una referencia.");
    }
    const resultado = await consultar(
        `SELECT ${padre.id} FROM ${padre.tabla} WHERE sync_id = ? AND sync_deleted_at IS NULL`,
        [syncId]
    );
    const id = resultado.rows[0]?.[padre.id];
    if (id === undefined || id === null) {
        throw new Error(`Falta reconciliar la entidad padre ${padre.tabla}.`);
    }
    return id;
}
function obtenerIdConflicto(eventoId) {
    const hash = require("node:crypto")
        .createHash("sha256")
        .update(String(eventoId))
        .digest("hex");

    // Identificador determinístico con formato UUID.
    return `${hash.slice(0, 8)}-${hash.slice(8, 12)}-5${hash.slice(13, 16)}-${((parseInt(hash[16], 16) & 3) | 8).toString(16)}${hash.slice(17, 20)}-${hash.slice(20, 32)}`;
}

async function registrarConflicto(consultar, evento, actual, payload) {
    const conflictoId = obtenerIdConflicto(evento.evento_id);
    await consultar(`
        INSERT INTO sync_conflictos (
            conflicto_id, entidad, sync_id, version_local_json,
            version_remota_json, detectado, resuelto
        ) VALUES (?, ?, ?, ?, ?, CURRENT_TIMESTAMP, ?)
        ON CONFLICT (conflicto_id) DO NOTHING
    `, [
        conflictoId, evento.entidad, evento.sync_id,
        JSON.stringify(actual || null), JSON.stringify({
            evento_id: evento.evento_id,
            version_base: evento.version_base,
            version_resultado: evento.version_resultado,
            payload
        }), false
    ]);
    return { estado: "conflicto", conflicto_id: conflictoId };
}


async function aplicarEvento(consultar, evento, { registrarRecepcion = true } = {}) {
    const definicion = ENTIDADES[evento.entidad];

    if (!definicion) {
        return {
            estado: "no_soportado",
            motivo: "Entidad todavía no habilitada para el protocolo."
        };
    }

    if (
        !["INSERT", "UPDATE", "DELETE"].includes(evento.operacion) ||
        !UUID_RE.test(String(evento.evento_id || "")) ||
        !UUID_RE.test(String(evento.origen_device_id || "")) ||
        !UUID_RE.test(String(evento.sync_id || "")) ||
        !Number.isSafeInteger(Number(evento.version_resultado)) ||
        Number(evento.version_resultado) < 1 ||
        !Number.isSafeInteger(Number(evento.version_base ?? 0)) ||
        Number(evento.version_base ?? 0) < 0 ||
        Number(evento.version_resultado) !== Number(evento.version_base ?? 0) + 1
    ) {
        throw new Error("Sobre de sincronización inválido.");
    }

    // Primero reclamamos el evento.
    // La restricción UNIQUE(evento_id) impide procesarlo dos veces.
    // Esta inserción está dentro del SAVEPOINT y de la transacción.
    if (registrarRecepcion) {
        const reclamado = await guardarEventoRecibido(consultar, evento);

        if (!reclamado) {
            return { estado: "duplicado" };
        }
    }

    const payload = normalizarPayload(
        evento.payload_json ?? evento.payload
    );

    if (evento.entidad === "configuracion") {

        const clave = payload.clave;

        if (
            typeof clave !== "string" ||
            !CLAVES_CONFIGURACION_SINCRONIZABLES.has(clave)
        ) {
            throw new Error(
                "La clave de configuración no está habilitada para sincronización."
            );
        }

        if (
            evento.operacion !== "DELETE" &&
            (
                typeof payload.valor !== "string" ||
                payload.valor.length === 0
            )
        ) {
            throw new Error(
                "El valor de configuración recibido no es válido."
            );
        }

    }

    const tabla = definicion.tabla;
    const versionBase = Number(evento.version_base ?? 0);
    const versionNueva = Number(evento.version_resultado);

    const existenteResultado = await consultar(
        `SELECT * FROM ${tabla} WHERE sync_id = ?`,
        [evento.sync_id]
    );

    const actual = existenteResultado.rows[0] || null;
    const versionActual = actual
        ? Number(actual.sync_version || 1)
        : 0;

    if (
        evento.entidad === "configuracion" &&
        actual &&
        actual.clave !== payload.clave
    ) {
        throw new Error(
            "La clave de una configuración existente no puede modificarse."
        );
    }

    if (versionActual !== versionBase) {
        return registrarConflicto(consultar, evento, actual, payload);
    }

    if (evento.operacion === "DELETE") {
        if (!actual) {
            return registrarConflicto(consultar, evento, null, payload);
        }

        const eliminadoEn = payload.deleted_at || new Date().toISOString();

        const resultado = await consultar(
            `UPDATE ${tabla}
             SET sync_deleted_at = ?,
                 sync_version = ?
                 ${["plantilla", "etiqueta", "multimedia"].includes(tabla) ? ", activo = 0" : ""}
             WHERE sync_id = ?
               AND sync_version = ?`,
            [
                eliminadoEn,
                versionNueva,
                evento.sync_id,
                versionBase
            ]
        );

        if (resultado.rowCount === 0) {
            const actualizado = await consultar(
                `SELECT * FROM ${tabla} WHERE sync_id = ?`,
                [evento.sync_id]
            );

            return registrarConflicto(
                consultar,
                evento,
                actualizado.rows[0] || null,
                payload
            );
        }
    } else {
        const valores = {};

        for (const campo of definicion.campos) {
            if (Object.prototype.hasOwnProperty.call(payload, campo)) {
                valores[campo] = payload[campo];
            }
        }

        const padres = definicion.padres ||
            (definicion.padre ? [definicion.padre] : []);

        for (const padre of padres) {
            const id = await buscarIdPadre(
                consultar,
                padre,
                payload[padre.campo]
            );

            valores[padre.destino] = id;
        }

        for (const requerido of definicion.requeridos || []) {
            if (valores[requerido] === undefined) {
                throw new Error(
                    `Falta el campo obligatorio ${requerido}.`
                );
            }
        }


        const columnas = Object.keys(valores);

        if (actual) {

            // CONFIGURACION: la clave es inmutable.
            // Solo se actualiza el valor y los metadatos de sincronización.
            if (evento.entidad === "configuracion") {

                const resultado = await consultar(
                    `
                    UPDATE configuracion
                    SET valor = ?,
                        sync_version = ?,
                        sync_deleted_at = NULL
                    WHERE sync_id = ?
                      AND sync_version = ?
                    `,
                    [
                        valores.valor,
                        versionNueva,
                        evento.sync_id,
                        versionBase
                    ]
                );

                if (resultado.rowCount === 0) {
                    const actualizado = await consultar(
                        "SELECT * FROM configuracion WHERE sync_id = ?",
                        [evento.sync_id]
                    );

                    return registrarConflicto(
                        consultar,
                        evento,
                        actualizado.rows[0] || null,
                        payload
                    );
                }

            } else {

                // Las demás entidades mantienen su comportamiento actual.
                const asignaciones = [
                    ...columnas.map((campo) => `${campo} = ?`),
                    "sync_version = ?",
                    "sync_deleted_at = NULL"
                ].join(", ");

                const parametros = [
                    ...columnas.map((campo) => valores[campo]),
                    versionNueva,
                    evento.sync_id,
                    versionBase
                ];

                const resultado = await consultar(
                    `UPDATE ${tabla}
                     SET ${asignaciones}
                     WHERE sync_id = ?
                       AND sync_version = ?`,
                    parametros
                );

                if (resultado.rowCount === 0) {
                    const actualizado = await consultar(
                        `SELECT * FROM ${tabla} WHERE sync_id = ?`,
                        [evento.sync_id]
                    );

                    return registrarConflicto(
                        consultar,
                        evento,
                        actualizado.rows[0] || null,
                        payload
                    );
                }
            }

        } else {

            // Antes de insertar una configuración, verificamos
            // que su clave no exista con otra identidad.
            if (evento.entidad === "configuracion") {

                const existentePorClave = await consultar(
                    `
                    SELECT *
                    FROM configuracion
                    WHERE clave = ?
                    `,
                    [valores.clave]
                );

                if (existentePorClave.rows.length > 0) {
                    return registrarConflicto(
                        consultar,
                        evento,
                        existentePorClave.rows[0],
                        payload
                    );
                }
            }

            const columnasInsert = [
                ...columnas,
                "sync_id",
                "sync_version",
                "sync_deleted_at"
            ];

            const valoresInsert = [
                ...columnas.map((campo) => valores[campo]),
                evento.sync_id,
                versionNueva,
                null
            ];

            const marcadores = columnasInsert.map(() => "?").join(", ");

            const estrategiaConflicto = evento.entidad === "configuracion"
                ? "ON CONFLICT DO NOTHING"
                : "ON CONFLICT (sync_id) DO NOTHING";

            const resultado = await consultar(
                `INSERT INTO ${tabla} (${columnasInsert.join(", ")})
                 VALUES (${marcadores})
                 ${estrategiaConflicto}`,
                valoresInsert
            );

            if (resultado.rowCount === 0) {

                let actualizado = await consultar(
                    `SELECT * FROM ${tabla} WHERE sync_id = ?`,
                    [evento.sync_id]
                );

                // Si el conflicto fue por la clave primaria de configuración,
                // recuperamos también la fila que ocupa esa clave.
                if (
                    !actualizado.rows[0] &&
                    evento.entidad === "configuracion"
                ) {
                    actualizado = await consultar(
                        `
                        SELECT *
                        FROM configuracion
                        WHERE clave = ?
                        `,
                        [valores.clave]
                    );
                }

                return registrarConflicto(
                    consultar,
                    evento,
                    actualizado.rows[0] || null,
                    payload
                );
            }
        }

    }


    return { estado: "aplicado" };
}



async function guardarEventoRecibido(consultar, evento) {
    const payload = parsearPayloadEstricto(
        evento.payload_json ?? evento.payload
    );

    if (esModoSupabase) {
        await consultar(
            "SELECT pg_advisory_xact_lock(741852, 963)"
        );
    }

    const resultado = await consultar(`
        INSERT INTO sync_eventos (
            evento_id,
            origen_device_id,
            entidad,
            operacion,
            sync_id,
            version_base,
            version_resultado,
            payload_json,
            creado,
            aplicado
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, CURRENT_TIMESTAMP, ?)
        ON CONFLICT (evento_id) DO NOTHING
    `, [
        evento.evento_id,
        evento.origen_device_id,
        evento.entidad,
        evento.operacion,
        evento.sync_id,
        evento.version_base ?? 0,
        evento.version_resultado,
        JSON.stringify(payload),
        true
    ]);

    // Evento nuevo: queda registrado dentro de la transacción.
    if (resultado.rowCount > 0) {
        return true;
    }

    // El evento ya existe: verificamos que sea exactamente el mismo.
    const existenteResultado = await consultar(`
        SELECT
            origen_device_id,
            entidad,
            operacion,
            sync_id,
            version_base,
            version_resultado,
            payload_json,
            aplicado
        FROM sync_eventos
        WHERE evento_id = ?
    `, [evento.evento_id]);

    const existente = existenteResultado.rows[0];

    if (!existente) {
        throw new Error(
            "No se pudo verificar el evento duplicado."
        );
    }

    const mismoContenido =
        String(existente.origen_device_id).toLowerCase() ===
            String(evento.origen_device_id).toLowerCase() &&
        existente.entidad === evento.entidad &&
        existente.operacion === evento.operacion &&
        String(existente.sync_id).toLowerCase() ===
            String(evento.sync_id).toLowerCase() &&
        Number(existente.version_base ?? 0) ===
            Number(evento.version_base ?? 0) &&
        Number(existente.version_resultado) ===
            Number(evento.version_resultado) &&
        payloadsIguales(
            existente.payload_json,
            payload
        );

    if (!mismoContenido) {
        throw new Error(
            "El evento_id ya existe con contenido diferente. Se rechazó por seguridad."
        );
    }

    // Ya estaba confirmado anteriormente.
    if (existente.aplicado === true || Number(existente.aplicado) === 1) {
        return false;
    }

    // No alcanza con que el evento exista: comprobamos que su resultado
    // esté reflejado en la entidad antes de marcarlo como aplicado.
    const definicion = ENTIDADES[evento.entidad];

    if (!definicion) {
        throw new Error("Entidad no habilitada para verificar el duplicado.");
    }

    const estadoResultado = await consultar(
        `SELECT sync_version, sync_deleted_at
         FROM ${definicion.tabla}
         WHERE sync_id = ?`,
        [evento.sync_id]
    );

    const actual = estadoResultado.rows[0];

    if (!actual) {
        throw new Error(
            "El evento duplicado existe, pero la entidad todavía no está registrada."
        );
    }

    const versionActual = Number(actual.sync_version ?? 1);
    const versionEvento = Number(evento.version_resultado);
    const eliminado = actual.sync_deleted_at !== null &&
        actual.sync_deleted_at !== undefined;

    const resultadoReflejado =
        versionActual === versionEvento &&
        (
            evento.operacion === "DELETE"
                ? eliminado
                : !eliminado
        );

    if (!resultadoReflejado) {
        throw new Error(
            "El evento duplicado todavía no está reflejado en la versión actual de la entidad."
        );
    }

    // Solo confirmamos el duplicado cuando la versión exacta del evento
    // y su estado de eliminación coinciden con la entidad actual.
    await consultar(`
        UPDATE sync_eventos
        SET aplicado = TRUE
        WHERE evento_id = ?
          AND aplicado = FALSE
    `, [evento.evento_id]);

    return false;
}



async function procesarLote(consultar, eventos, opciones) {
    const confirmados = [];
    const rechazados = [];
    const aplicados = [];

    for (let i = 0; i < eventos.length; i++) {
        const evento = eventos[i];
        const savepoint = `sync_evento_${i}`;

        // Si no se puede crear el savepoint, debe fallar la transacción completa.
        await consultar(`SAVEPOINT ${savepoint}`);

        try {
            const resultado = await aplicarEvento(consultar, evento, opciones);

            // Solo se conserva el evento si todas sus operaciones terminaron bien.
            await consultar(`RELEASE SAVEPOINT ${savepoint}`);

            if (
                resultado.estado === "aplicado" ||
                resultado.estado === "duplicado" ||
                resultado.estado === "conflicto"
            ) {
                confirmados.push(evento.evento_id);
            }
            if (resultado.estado === "aplicado") {
                aplicados.push(evento.evento_id);
            }

            if (
                resultado.estado !== "aplicado" &&
                resultado.estado !== "duplicado"
            ) {
                rechazados.push({
                    evento_id: evento.evento_id,
                    ...resultado
                });
            }
        } catch (error) {
            try {
                await consultar(`ROLLBACK TO SAVEPOINT ${savepoint}`);
                await consultar(`RELEASE SAVEPOINT ${savepoint}`);
            } catch (errorRollback) {
                // Si no podemos recuperar la transacción, abortamos el lote completo.
                throw new Error(
                    `No se pudo revertir el evento ${evento.evento_id}: ${errorRollback.message}`,
                    { cause: error }
                );
            }

            rechazados.push({
                evento_id: evento.evento_id,
                estado: "error",
                motivo: error.message
            });
        }
    }

    return { confirmados, rechazados, aplicados };
}


module.exports = {
    ENTIDADES,
    secretoValido,
    normalizarPayload,
    aplicarEvento,
    procesarLote
};
