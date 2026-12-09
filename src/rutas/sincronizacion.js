const express = require("express");
const multer = require("multer");
const { createHash } = require("node:crypto");
const { esModoSupabase } = require("../config/modoServidor");
const cachePublica = require("../servicios/cachePublica");
const db = require("../database");
const { secretoValido, ENTIDADES, procesarLote } = require("../servicios/sincronizacion/protocolo");
const { estaPreparado } = require("../servicios/sincronizacion/esquema");
const {
    prepararEventoImagenPlantilla
} = require("../servicios/sincronizacion/imagenPlantilla");
const Usuario = require("../modelos/usuario");
const {
    estaSupabaseAuthConfigurado,
    obtenerClienteSupabaseAdmin
} = require("../config/supabaseAuth");

const router = express.Router();
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const MAX_EVENTOS = 100;
const upload = multer({
    storage: multer.memoryStorage(),
    limits: { fileSize: 50 * 1024 * 1024 }
});

function credencialValida(req) {
    const secreto = process.env.SYNC_SHARED_SECRET;
    const authorization = req.headers.authorization || "";
    const token = authorization.match(/^Bearer\s+(.+)$/i)?.[1];
    return Boolean(secreto && secreto.length >= 32 && secretoValido(token, secreto));
}

function storageKeyValida(storageKey) {
    if (
        typeof storageKey !== "string" ||
        !(
            storageKey.startsWith("multimedia/") ||
            storageKey.startsWith("fichas/") ||
            storageKey.startsWith("configuracion/")
        )
    ) return false;

    const segmentos = storageKey.split("/");

    return segmentos.length >= 3 && segmentos.every((segmento) =>
        /^[a-zA-Z0-9._-]+$/.test(segmento) &&
        segmento !== "." &&
        segmento !== ".."
    );
}

router.post("/media/upload", upload.single("file"), async (req, res) => {
    if (!esModoSupabase) return res.status(404).json({ error: "El almacenamiento remoto no está activo." });
    if (!credencialValida(req)) return res.status(401).json({ error: "Credencial de sincronización inválida." });

    const { storage_key, checksum_sha256, mime_type } = req.body || {};
    if (!req.file || !storageKeyValida(storage_key) ||
        !/^[a-f0-9]{64}$/i.test(String(checksum_sha256 || ""))) {
        return res.status(400).json({ error: "Archivo o manifiesto multimedia inválido." });
    }

    try {
        const almacenamiento = require("../config/almacenamientoSupabase");
        const publicUrl = await almacenamiento.subirArchivoSincronizado(
            storage_key, req.file.buffer, mime_type || req.file.mimetype, checksum_sha256
        );
        return res.json({ storage_key, public_url: publicUrl, checksum_sha256 });
    } catch (error) {
        return res.status(422).json({ error: error.message });
    }
});

router.get("/media/download", async (req, res) => {
    if (!esModoSupabase) return res.status(404).json({ error: "El almacenamiento remoto no está activo." });
    if (!credencialValida(req)) return res.status(401).json({ error: "Credencial de sincronización inválida." });
    const storageKey = String(req.query?.key || "");
    if (!storageKeyValida(storageKey)) {
        return res.status(400).json({ error: "La clave multimedia no es válida." });
    }
    try {
        const almacenamiento = require("../config/almacenamientoSupabase");
        const archivo = await almacenamiento.descargarArchivoSincronizado(storageKey);
        res.set("content-type", "application/octet-stream");
        return res.send(archivo);
    } catch {
        return res.status(404).json({ error: "No se encontró el archivo multimedia remoto." });
    }
});



router.post("/users/update", async (req, res) => {
    if (!esModoSupabase) {
        return res.status(404).json({ error: "El servicio remoto no está activo." });
    }

    if (!credencialValida(req)) {
        return res.status(401).json({ error: "Credencial de sincronización inválida." });
    }

    const { supabase_uid, nombre, email, rol, activo } = req.body || {};
    const nombreNormalizado = String(nombre || "").trim();
    const emailNormalizado = String(email || "").trim().toLowerCase();

    if (
        typeof supabase_uid !== "string" ||
        !UUID_RE.test(supabase_uid) ||
        !nombreNormalizado ||
        !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(emailNormalizado) ||
        !["admin", "editor", "consulta"].includes(rol) ||
        ![0, 1, true, false].includes(activo)
    ) {
        return res.status(400).json({ error: "Los datos del usuario no son válidos." });
    }

    if (!estaSupabaseAuthConfigurado) {
        return res.status(503).json({ error: "La autenticación remota no está configurada." });
    }

    try {
        const usuario = await Usuario.obtenerPorSupabaseUID(supabase_uid);

        if (!usuario) {
            return res.status(404).json({ error: "No existe el perfil remoto vinculado." });
        }

        const cliente = obtenerClienteSupabaseAdmin();

        if (emailNormalizado !== String(usuario.email || "").toLowerCase()) {
            const { error } = await cliente.auth.admin.updateUserById(supabase_uid, {
                email: emailNormalizado
            });

            if (error) {
                console.error("[usuarios] Error actualizando email remoto; código=", error.code || "sin_codigo");
                return res.status(502).json({ error: "No se pudo actualizar el correo de autenticación." });
            }
        }

        await Usuario.actualizarUsuario(usuario.id_usuario, {
            nombre: nombreNormalizado,
            email: emailNormalizado,
            rol,
            activo: Number(activo) === 1 || activo === true ? 1 : 0
        });

        return res.json({ actualizado: true });
    } catch (error) {
        console.error("[usuarios] Falló actualización remota; código=", error.code || "sin_codigo");
        return res.status(503).json({ error: "No se pudo actualizar el usuario remoto." });
    }
});


router.post("/users/delete", async (req, res) => {
    if (!esModoSupabase) {
        return res.status(404).json({ error: "El servicio remoto no está activo." });
    }

    if (!credencialValida(req)) {
        return res.status(401).json({ error: "Credencial de sincronización inválida." });
    }

    const { supabase_uid } = req.body || {};

    if (typeof supabase_uid !== "string" || !UUID_RE.test(supabase_uid)) {
        return res.status(400).json({ error: "El identificador remoto no es válido." });
    }

    if (!estaSupabaseAuthConfigurado) {
        return res.status(503).json({ error: "La autenticación remota no está configurada." });
    }

    try {
        const cliente = obtenerClienteSupabaseAdmin();
        const { error } = await cliente.auth.admin.deleteUser(supabase_uid);

        const identidadYaNoExiste = error &&
            (error.code === "user_not_found" || Number(error.status) === 404);

        if (error && !identidadYaNoExiste) {
            console.error("[usuarios] Error eliminando Auth remoto; código=", error.code || "sin_codigo");
            return res.status(502).json({ error: "No se pudo eliminar la cuenta de autenticación." });
        }

        // Registra la baja y elimina el perfil en una misma transacción.
        // También funciona si el perfil ya no existe, porque conserva el tombstone.
        await Usuario.registrarBajaRemota(supabase_uid);

        return res.json({ eliminado: true });
    } catch (error) {
        console.error("[usuarios] Falló eliminación remota; código=", error.code || "sin_codigo");
        return res.status(503).json({ error: "No se pudo completar la eliminación remota." });
    }
});

router.get("/users/list", async (req, res) => {
    if (!esModoSupabase) {
        return res.status(404).json({
            error: "El servicio remoto no está activo."
        });
    }

    if (!credencialValida(req)) {
        return res.status(401).json({
            error: "Credencial de sincronización inválida."
        });
    }

    try {
        // Devolver exclusivamente datos del perfil.
        // Nunca incluir contraseñas ni hashes.
        const usuarios = await new Promise((resolve, reject) => {
            db.all(`
                SELECT
                    supabase_uid,
                    nombre,
                    email,
                    rol,
                    activo
                FROM usuario
                WHERE supabase_uid IS NOT NULL
                ORDER BY id_usuario ASC
            `, [], (error, filas) => {
                if (error) return reject(error);
                resolve(filas || []);
            });
        });

        return res.json({ usuarios });

    } catch (error) {
        console.error(
            "[usuarios] Error consultando perfiles remotos; código=",
            error.code || "sin_codigo"
        );

        return res.status(503).json({
            error: "No se pudieron consultar los usuarios remotos."
        });
    }
});

router.get("/users/deletions", async (req, res) => {
    if (!esModoSupabase) {
        return res.status(404).json({
            error: "El servicio remoto no está activo."
        });
    }

    if (!credencialValida(req)) {
        return res.status(401).json({
            error: "Credencial de sincronización inválida."
        });
    }

    try {
        const bajas = await new Promise((resolve, reject) => {
            db.all(`
                SELECT supabase_uid
                FROM sync_usuarios_bajas
                ORDER BY eliminado ASC
            `, [], (error, filas) => {
                if (error) return reject(error);
                resolve(filas || []);
            });
        });

        return res.json({
            bajas: bajas.map(fila => fila.supabase_uid)
        });

    } catch (error) {
        console.error(
            "[usuarios] Error consultando bajas remotas; código=",
            error.code || "sin_codigo"
        );

        return res.status(503).json({
            error: "No se pudieron consultar las bajas remotas."
        });
    }
});

router.post("/exchange", async (req, res) => {
    if (!esModoSupabase) {
        return res.status(404).json({ error: "El receptor de sincronización no está activo en este nodo." });
    }

    if (!credencialValida(req)) {
        return res.status(401).json({ error: "Credencial de sincronización inválida." });
    }

    if (!await estaPreparado(Object.keys(ENTIDADES))) {
        return res.status(503).json({ error: "El esquema de sincronización todavía no está preparado en el servidor." });
    }

    const deviceId = req.body?.device_id;
    const cursor = Number(req.body?.cursor ?? 0);
    const eventos = req.body?.events;
    if (!UUID_RE.test(String(deviceId || "")) ||
        !Number.isSafeInteger(cursor) || cursor < 0 ||
        !Array.isArray(eventos) || eventos.length > MAX_EVENTOS) {
        return res.status(400).json({ error: "Solicitud de sincronización inválida." });
    }
    if (eventos.some((evento) =>
        evento?.origen_device_id !== deviceId ||
        !ENTIDADES[evento?.entidad] ||
        !UUID_RE.test(String(evento?.evento_id || "")) ||
        !UUID_RE.test(String(evento?.sync_id || "")) ||
        !Number.isSafeInteger(Number(evento.version_resultado)) ||
        Number(evento.version_resultado) < 1 ||
        !Number.isSafeInteger(Number(evento.version_base ?? 0)) ||
        Number(evento.version_base ?? 0) < 0 ||
        Number(evento.version_resultado) !== Number(evento.version_base ?? 0) + 1
    )) {
        return res.status(400).json({ error: "El lote contiene eventos no válidos o de otro dispositivo." });
    }

    try {

        const almacenamiento = require("../config/almacenamientoSupabase");
        const eventosPreparados = await Promise.all(eventos.map(async (evento) => {
            if (evento.operacion === "DELETE") return evento;

            const payload = evento.payload_json && typeof evento.payload_json === "object"
                ? evento.payload_json
                : JSON.parse(evento.payload_json || "{}");

            // Los archivos multimedia solo se transfieren si cambió su contenido.

            if (evento.entidad === "multimedia") {
                // Consultar el registro multimedia que ya existe en Render.
                const registros = await new Promise((resolve, reject) => {
                    db.all(
                        `SELECT ruta_archivo, storage_key, checksum_sha256
                         FROM multimedia
                         WHERE sync_id = ?
                         LIMIT 1`,
                        [evento.sync_id],
                        (error, filas) => {
                            if (error) return reject(error);
                            resolve(filas || []);
                        }
                    );
                });

                const actual = registros[0] || null;

                // Un evento de metadatos nunca debe provocar una descarga.
                // Se conserva la referencia al archivo que ya existe en Render.
                if (payload.archivo_cambiado === false) {
                    if (
                        !actual ||
                        !actual.ruta_archivo ||
                        !actual.storage_key ||
                        !actual.checksum_sha256
                    ) {
                        throw new Error(
                            "No se puede actualizar el multimedia: faltan los metadatos del archivo existente en Render."
                        );
                    }

                    return {
                        ...evento,
                        payload_json: {
                            ...payload,
                            ruta_archivo: actual.ruta_archivo,
                            storage_key: actual.storage_key,
                            checksum_sha256: actual.checksum_sha256
                        }
                    };
                }

                // Si el archivo no cambió, conservar la URL pública existente.
                // No se vuelve a descargar ni transferir el contenido.
                if (
                    actual &&
                    actual.ruta_archivo &&
                    actual.storage_key &&
                    actual.checksum_sha256 &&
                    actual.storage_key === payload.storage_key &&
                    String(actual.checksum_sha256).toLowerCase() ===
                        String(payload.checksum_sha256 || "").toLowerCase()
                ) {
                    return {
                        ...evento,
                        payload_json: {
                            ...payload,
                            ruta_archivo: actual.ruta_archivo
                        }
                    };
                }

                // Si es un archivo nuevo o cambió su identidad, descargarlo
                // y verificar su integridad como hasta ahora.
                const archivo = await almacenamiento.descargarArchivoSincronizado(
                    payload.storage_key
                );

                const checksum = createHash("sha256")
                    .update(archivo)
                    .digest("hex");

                if (
                    checksum !==
                    String(payload.checksum_sha256 || "").toLowerCase()
                ) {
                    throw new Error("El checksum multimedia remoto no coincide.");
                }

                return {
                    ...evento,
                    payload_json: {
                        ...payload,
                        ruta_archivo: almacenamiento.obtenerUrlPublica(
                            payload.storage_key
                        )
                    }
                };
            }

            // Las imágenes de apariencia del explorador se transfieren
            // mediante un manifiesto independiente del valor de configuración.
            if (
                evento.entidad === "configuracion" &&
                payload.storage_key !== undefined
            ) {
                if (
                    payload.clave !== "apariencia_explorador_personalizada" ||
                    !String(payload.storage_key).startsWith("configuracion/") ||
                    !/^[a-f0-9]{64}$/i.test(String(payload.checksum_sha256 || ""))
                ) {
                    throw new Error("El manifiesto de imagen de configuración no es válido.");
                }

                const extension = require("node:path").extname(payload.storage_key).toLowerCase();

                if (![".jpg", ".jpeg", ".png", ".webp", ".gif"].includes(extension)) {
                    throw new Error("El formato de imagen de configuración no está permitido.");
                }

                const archivo = await almacenamiento.descargarArchivoSincronizado(payload.storage_key);
                const checksum = createHash("sha256").update(archivo).digest("hex");

                if (checksum !== String(payload.checksum_sha256).toLowerCase()) {
                    throw new Error("El checksum de la imagen de configuración no coincide.");
                }

                let valor;

                try {
                    valor = JSON.parse(payload.valor);
                } catch {
                    throw new Error("La apariencia del explorador recibida no contiene un JSON válido.");
                }

                if (
                    !valor ||
                    typeof valor !== "object" ||
                    typeof valor.fondoImagen !== "string" ||
                    !valor.fondoImagen
                ) {
                    throw new Error("La apariencia recibida no contiene una imagen de fondo válida.");
                }

                return {
                    ...evento,
                    payload_json: {
                        ...payload,
                        valor: JSON.stringify({
                            ...valor,
                            fondoImagen: almacenamiento.obtenerUrlPublica(payload.storage_key)
                        })
                    }
                };
            }

            // Las imágenes de fondo de las ventanas de plantillas
            // se transfieren mediante el manifiesto independiente.
            if (
                evento.entidad === "plantilla" &&
                payload.storage_key !== undefined
            ) {
                return prepararEventoImagenPlantilla(evento, almacenamiento);
            }

            return evento;
        }));
        const resultado = await db.withTransaction(async (consultar) => {
            await consultar(`
                INSERT INTO sync_dispositivos (device_id, nombre, cursor_ultimo, activo, ultimo_contacto)
                VALUES (?, ?, ?, TRUE, CURRENT_TIMESTAMP)
                ON CONFLICT (device_id) DO UPDATE SET
                    activo = TRUE, ultimo_contacto = CURRENT_TIMESTAMP
            `, [deviceId, `Nodo ${deviceId.slice(0, 8)}`, cursor]);
            const lote = await procesarLote(consultar, eventosPreparados, { registrarRecepcion: true });
            const entidades = Object.keys(ENTIDADES);
            const placeholders = entidades.map((_, indice) => `$${indice + 2}`).join(", ");
            const pagina = await consultar(
                `SELECT id_evento, evento_id, origen_device_id, entidad, operacion,
                        sync_id, version_base, version_resultado, payload_json, creado
                 FROM sync_eventos
                 WHERE id_evento > $1
                   AND entidad IN (${placeholders})
                 ORDER BY id_evento ASC
                 LIMIT 200`,
                [cursor, ...entidades]
            );

            const nextCursor = pagina.rows.length
                ? Number(pagina.rows[pagina.rows.length - 1].id_evento)
                : cursor;

            const eventosSalientes = pagina.rows.filter(
                evento => evento.origen_device_id !== deviceId
            );
            await consultar(
                "UPDATE sync_dispositivos SET cursor_ultimo = GREATEST(cursor_ultimo, ?), ultimo_contacto = CURRENT_TIMESTAMP WHERE device_id = ?",
                [nextCursor, deviceId]
            );
            return {
                device_id: deviceId,
                acknowledged: lote.confirmados,
                rejected: lote.rechazados,
                events: eventosSalientes,
                next_cursor: nextCursor,
                aplicados: lote.aplicados
            };
        });

        if (resultado.aplicados.length > 0) {
            try {
                await cachePublica.actualizarCachePublica([
                    "fichas",
                    "menus",
                    "etiquetas"
                ]);
            } catch (error) {
                console.error(
                    "[sync] Los eventos se guardaron, pero falló la actualización de la caché pública:",
                    error?.message || error
                );

                if (error?.stack) {
                    console.error(error.stack);
                }
            }
        }

        delete resultado.aplicados;

        return res.json(resultado);
    } catch (error) {
        console.error(
            "[sync] Falló el intercambio:",
            error?.message || error
        );

        if (error?.stack) {
            console.error(error.stack);
        }

        return res.status(503).json({
            error: "No se pudo completar el intercambio de sincronización."
        });
    }
});

module.exports = router;
