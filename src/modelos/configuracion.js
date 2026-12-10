
const db = require("../database");
const fs = require("node:fs");
const path = require("node:path");
const { randomUUID, createHash } = require("node:crypto");

const { registrarEvento } = require("../servicios/sincronizacion/outbox");
const { obtenerIdDispositivo } = require("../servicios/sincronizacion/dispositivo");

const CLAVES_SINCRONIZABLES = new Set([
    "apariencia_general_personalizada",
    "apariencia_explorador_personalizada",
    "textos_generales",
    "estilo_visitante"
]);

const {
    obtenerRutaImagenes,
    obtenerRutaArchivosPendientes
} = require("../config/rutasDatos");

const EXTENSIONES_IMAGEN = new Map([
    [".jpg", "image/jpeg"],
    [".jpeg", "image/jpeg"],
    [".png", "image/png"],
    [".webp", "image/webp"],
    [".gif", "image/gif"]
]);

function esSincronizable(clave) {
    return CLAVES_SINCRONIZABLES.has(clave);
}

async function prepararImagenConfiguracion(valor, syncId, version) {
    if (typeof valor !== "string" || valor.length === 0) {
        return null;
    }

    let apariencia;

    try {
        apariencia = JSON.parse(valor);
    } catch {
        return null;
    }

    const rutaImagen = apariencia?.fondoImagen;

    if (
        typeof rutaImagen !== "string" ||
        !/^imagenes\/configuracion\/[a-zA-Z0-9._-]+$/.test(
            rutaImagen.replace(/\\/g, "/")
        )
    ) {
        return null;
    }

    const rutaNormalizada = rutaImagen.replace(/\\/g, "/");
    const directorioImagenes = obtenerRutaImagenes("configuracion");

    const rutaOriginal = obtenerRutaImagenes(
        "configuracion",
        path.basename(rutaNormalizada)
    );

    const rutaReal = await fs.promises.realpath(rutaOriginal);
    const directorioReal = await fs.promises.realpath(directorioImagenes);

    if (
        rutaReal === directorioReal ||
        !rutaReal.startsWith(directorioReal + path.sep)
    ) {
        throw new Error("La ruta de la imagen de configuración no es válida.");
    }

    const extension = path.extname(rutaReal).toLowerCase();
    const mimeType = EXTENSIONES_IMAGEN.get(extension);

    if (!mimeType) {
        throw new Error("El formato de la imagen de configuración no es válido.");
    }

    const contenido = await fs.promises.readFile(rutaReal);

    const checksum = createHash("sha256")
        .update(contenido)
        .digest("hex");

    const directorioStaging = path.join(
        obtenerRutaArchivosPendientes(),
        syncId
    );

    await fs.promises.mkdir(directorioStaging, {
        recursive: true
    });

    const nombreStaging = `v${version}${extension}`;
    const rutaStaging = path.join(directorioStaging, nombreStaging);

    await fs.promises.writeFile(rutaStaging, contenido);

    return {
        storage_key: `configuracion/${syncId}/v${version}${extension}`,
        checksum_sha256: checksum,
        mime_type: mimeType
    };
}

const obtener = (clave) => new Promise((resolve, reject) => {

    const consulta = esSincronizable(clave)
        ? "SELECT valor FROM configuracion WHERE clave = ? AND sync_deleted_at IS NULL"
        : "SELECT valor FROM configuracion WHERE clave = ?";

    db.get(
        consulta,
        [clave],
        (error, fila) => {

            if (error) {
                reject(error);
                return;
            }

            resolve(fila?.valor ?? null);
        }
    );
});


async function guardar(clave, valor) {

    if (!esSincronizable(clave)) {

        return new Promise((resolve, reject) => {

            db.run(
                `
                INSERT OR REPLACE INTO configuracion
                    (clave, valor, actualizado)
                VALUES (?, ?, CURRENT_TIMESTAMP)
                `,
                [clave, valor],
                (error) => {

                    if (error) {
                        console.error(
                            "Error al guardar configuración en base de datos:",
                            error
                        );
                        reject(error);
                        return;
                    }

                    resolve();
                }
            );
        });
    }

    if (typeof valor !== "string" || valor.length === 0) {
        throw new Error("El valor de configuración no es válido.");
    }

    const dispositivoId = await obtenerIdDispositivo();

    return db.withTransaction(async (consultar) => {

        const resultado = await consultar(
            `
            SELECT
                clave,
                valor,
                sync_id,
                sync_version,
                sync_deleted_at
            FROM configuracion
            WHERE clave = ?
            `,
            [clave]
        );

        const actual = resultado.rows[0] || null;

        let syncId;
        let versionBase;
        let operacion;

        if (actual) {

            if (!actual.sync_id) {
                throw new Error(
                    `La configuración ${clave} todavía no tiene identidad de sincronización.`
                );
            }

            syncId = actual.sync_id;
            versionBase = Number(actual.sync_version || 1);
            operacion = "UPDATE";

        } else {

            syncId = randomUUID();
            versionBase = 0;
            operacion = "INSERT";
        }

        const versionNueva = versionBase + 1;

        // La imagen se copia antes de modificar la configuración.
        // Así el archivo queda disponible aunque el controlador
        // elimine posteriormente la imagen anterior.
        const manifiesto = clave === "apariencia_explorador_personalizada"
            ? await prepararImagenConfiguracion(valor, syncId, versionNueva)
            : null;

        if (actual) {

            await consultar(
                `
                UPDATE configuracion
                SET valor = ?,
                    actualizado = CURRENT_TIMESTAMP,
                    sync_version = ?,
                    sync_deleted_at = NULL
                WHERE clave = ?
                  AND sync_id = ?
                `,
                [
                    valor,
                    versionNueva,
                    clave,
                    syncId
                ]
            );

        } else {

            await consultar(
                `
                INSERT INTO configuracion (
                    clave,
                    valor,
                    actualizado,
                    sync_id,
                    sync_version,
                    sync_deleted_at
                )
                VALUES (?, ?, CURRENT_TIMESTAMP, ?, ?, NULL)
                `,
                [
                    clave,
                    valor,
                    syncId,
                    versionNueva
                ]
            );
        }

        await registrarEvento(consultar, {
            dispositivoId,
            entidad: "configuracion",
            operacion,
            syncId,
            versionBase,
            versionResultado: versionNueva,
            payload: {
                clave,
                valor,
                ...(manifiesto || {})
            }
        });
    });
}


async function eliminar(clave) {

    if (!esSincronizable(clave)) {

        return new Promise((resolve, reject) => {

            db.run(
                "DELETE FROM configuracion WHERE clave = ?",
                [clave],
                (error) => {

                    if (error) {
                        reject(error);
                        return;
                    }

                    resolve();
                }
            );
        });
    }

    const dispositivoId = await obtenerIdDispositivo();

    return db.withTransaction(async (consultar) => {

        const resultado = await consultar(
            `
            SELECT
                clave,
                sync_id,
                sync_version,
                sync_deleted_at
            FROM configuracion
            WHERE clave = ?
            `,
            [clave]
        );

        const actual = resultado.rows[0];

        if (!actual || actual.sync_deleted_at) {
            return;
        }

        if (!actual.sync_id) {
            throw new Error(
                `La configuración ${clave} todavía no tiene identidad de sincronización.`
            );
        }

        const versionBase = Number(actual.sync_version || 1);
        const versionNueva = versionBase + 1;

        await consultar(
            `
            UPDATE configuracion
            SET sync_deleted_at = CURRENT_TIMESTAMP,
                sync_version = ?,
                actualizado = CURRENT_TIMESTAMP
            WHERE clave = ?
              AND sync_id = ?
            `,
            [
                versionNueva,
                clave,
                actual.sync_id
            ]
        );

        await registrarEvento(consultar, {
            dispositivoId,
            entidad: "configuracion",
            operacion: "DELETE",
            syncId: actual.sync_id,
            versionBase,
            versionResultado: versionNueva,
            payload: {
                clave,
                deleted_at: new Date().toISOString()
            }
        });
    });
}


module.exports = {
    obtener,
    guardar,
    eliminar
};
