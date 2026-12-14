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


// Reparacion controlada de las tres imagenes historicas faltantes.
// No registra dispositivos ni modifica cursores de sincronizacion.
router.post("/media/repair", async (req, res) => {
    if (!esModoSupabase) {
        return res.status(404).json({ error: "El servicio remoto no esta activo." });
    }

    if (!credencialValida(req)) {
        return res.status(401).json({ error: "Credencial de sincronizacion invalida." });
    }

    if (!await estaPreparado(["multimedia", "sync_eventos", "sync_conflictos"])) {
        return res.status(503).json({ error: "El esquema no esta preparado." });
    }

    const dispositivoAutorizado = "c3ea4ff7-24e1-4be1-bc70-e01b0ca6d667";

    const permitidos = {
        "7cec529a-4488-590b-9803-26ad4ccecadd": {
            checksum: "e549d8dba165a3257a617fdb389e62522cc12c208c3ea2556ee7e20679b60f1d",
            bytes: 875311
        },
        "bc1d5ac9-0b88-559a-ace1-7fba823419ed": {
            checksum: "14db5629e17ee610e2c45c3539bb825b0761a5121637c2f6c4a59de405d90d7a",
            bytes: 873716
        },
        "19437b25-11b1-5cc6-b7ce-f677420900af": {
            checksum: "8be185f7f5eb2ae7aacf5bf095bccff39052137bdbad2691695e91236d8b0d92",
            bytes: 704636
        }
    };

    const eventos = req.body?.events;

    if (!Array.isArray(eventos) || eventos.length !== 3) {
        return res.status(400).json({ error: "Se requieren exactamente tres eventos." });
    }

    const ids = eventos.map(evento => String(evento?.sync_id || ""));
    if (
        new Set(ids).size !== 3 ||
        !Object.keys(permitidos).every(id => ids.includes(id))
    ) {
        return res.status(400).json({ error: "Los registros no coinciden con la lista autorizada." });
    }

    try {
        const almacenamiento = require("../config/almacenamientoSupabase");

        const preparados = await Promise.all(eventos.map(async evento => {
            if (
                evento.entidad !== "multimedia" ||
                evento.operacion !== "UPDATE" ||
                evento.origen_device_id !== dispositivoAutorizado ||
                !UUID_RE.test(String(evento.evento_id || "")) ||
                Number(evento.version_base) !== 1 ||
                Number(evento.version_resultado) !== 2
            ) {
                throw new Error("Sobre de reparacion no autorizado.");
            }

            const esperado = permitidos[evento.sync_id];
            const payload = typeof evento.payload_json === "string"
                ? JSON.parse(evento.payload_json)
                : evento.payload_json;

            const fallas = [];

            if (!payload) fallas.push("payload");
            if (payload?.archivo_cambiado !== true) fallas.push("archivo_cambiado");
            if (payload?.tipo_multi !== "imagen") fallas.push("tipo_multi");
            if (payload?.storage_key !== `multimedia/imagen/${evento.sync_id}/v2.png`) {
                fallas.push("storage_key");
            }
            if (String(payload?.checksum_sha256 || "").toLowerCase() !== esperado.checksum) {
                fallas.push("checksum_sha256");
            }
            if (Number(payload?.tamano_bytes) !== esperado.bytes) {
                fallas.push("tamano_bytes");
            }
            if (payload?.mime_type !== "image/png") fallas.push("mime_type");
            if (payload?.ficha_sync_id !== "d5ea190e-29cf-550e-8a85-9725a3d8291e") {
                fallas.push("ficha_sync_id");
            }

            if (fallas.length) {
                const tipos = payload && typeof payload === "object"
                    ? Object.fromEntries([
                        "archivo_cambiado",
                        "tipo_multi",
                        "storage_key",
                        "checksum_sha256",
                        "tamano_bytes",
                        "mime_type",
                        "ficha_sync_id"
                    ].map(campo => [campo, typeof payload[campo]]))
                    : { payload: typeof payload };

                throw new Error(
                    `Manifiesto invalido para ${evento.sync_id}. Campos: ${fallas.join(", ")}. Tipos: ${JSON.stringify(tipos)}`
                );
            }
            const archivo = await almacenamiento.descargarArchivoSincronizado(
                payload.storage_key
            );

            const checksum = createHash("sha256").update(archivo).digest("hex");

            if (
                checksum !== esperado.checksum ||
                archivo.length !== esperado.bytes
            ) {
                throw new Error(`El archivo remoto no supera la verificacion: ${evento.sync_id}.`);
            }

            return {
                ...evento,
                payload_json: {
                    ...payload,
                    ruta_archivo: almacenamiento.obtenerUrlPublica(payload.storage_key)
                }
            };
        }));

        const resultado = await db.withTransaction(async consultar => {
            // Bloqueamos y comprobamos las tres filas antes de aplicar cualquier evento.
            for (const evento of preparados) {
                const actual = await consultar(
                    `SELECT m.sync_id, m.sync_version, m.sync_deleted_at,
                            m.activo, m.tipo_multi, f.sync_id AS ficha_sync_id
                     FROM multimedia m
                     JOIN ficha f ON f.id_ficha = m.id_ficha
                     WHERE m.sync_id = ?
                     FOR UPDATE OF m`,
                    [evento.sync_id]
                );

                const fila = actual.rows[0];

                console.warn(
                    "[MEDIA-REPAIR][DIAGNOSTICO]",
                    JSON.stringify({
                        sync_id: evento.sync_id,
                        fila_encontrada: Boolean(fila),
                        campos: Object.fromEntries([
                            "sync_version",
                            "sync_deleted_at",
                            "activo",
                            "tipo_multi",
                            "ficha_sync_id"
                        ].map(campo => [
                            campo,
                            {
                                valor: fila?.[campo] ?? null,
                                tipo: typeof fila?.[campo],
                                esNull: fila?.[campo] === null
                            }
                        ]))
                    })
                );

                if (
                    !fila ||
                    Number(fila.sync_version) !== 1 ||
                    fila.sync_deleted_at !== null ||
                    ![true, 1, "1"].includes(fila.activo) ||
                    fila.tipo_multi !== "imagen" || fila.ficha_sync_id !== "d5ea190e-29cf-550e-8a85-9725a3d8291e"
                ) {
                    throw new Error(`El registro remoto cambio o no esta activo: ${evento.sync_id}.`);
                }
            }


            const lote = await procesarLote(
                consultar,
                preparados,
                { registrarRecepcion: true }
            );

            if (
                lote.aplicados.length !== 3 ||
                lote.rechazados.length !== 0
            ) {
                throw new Error(
                    `Reparacion incompleta. Aplicados: ${lote.aplicados.length}; rechazados: ${lote.rechazados.length}.`
                );
            }

            return {
                aplicados: lote.aplicados,
                cantidad: lote.aplicados.length
            };
        });

        return res.json({
            success: true,
            ...resultado
        });

    } catch (error) {
        console.error("[sync][media-repair]", error.message);

        return res.status(422).json({
            error: "La reparacion fue rechazada o revertida.",
            detalle: error.message
        });
    }
});



router.post("/bootstrap", async (req, res) => {
    if (!esModoSupabase) {
        return res.status(404).json({ error: "El servicio remoto no está activo." });
    }

    if (!credencialValida(req)) {
        return res.status(401).json({ error: "Credencial de sincronización inválida." });
    }

    const entidades = Object.keys(ENTIDADES);

    if (!await estaPreparado([...entidades, "sync_eventos"])) {
        return res.status(503).json({ error: "El esquema de sincronización no está preparado." });
    }

    const clavesConfiguracion = [
        "apariencia_general_personalizada",
        "apariencia_explorador_personalizada",
        "textos_generales",
        "estilo_visitante"
    ];

    try {
        const snapshot = await db.withTransaction(async consultar => {
            // Barrera compartida con los escritores de sync_eventos.
            // Garantiza que el snapshot y su cursor representen el mismo corte.
            await consultar(
                "SELECT pg_advisory_xact_lock(741852, 963)"
            );

            const plantilla = await consultar(`
                SELECT sync_id, sync_version, sync_deleted_at,
                       nombre, descripcion, plantilla_json, activo,
                       creado, actualizado
                FROM plantilla
                ORDER BY sync_id
            `);

            const menu = await consultar(`
                SELECT m.sync_id, m.sync_version, m.sync_deleted_at,
                       p.sync_id AS plantilla_sync_id,
                       m.nombre, m.descripcion, m.imagen, m.visible,
                       m.creado, m.actualizado, m.apariencia_explorador_json
                FROM menu m
                LEFT JOIN plantilla p ON p.id_plantilla = m.id_plantilla
                ORDER BY m.sync_id
            `);

            const etiqueta = await consultar(`
                SELECT sync_id, sync_version, sync_deleted_at,
                       nombre, descripcion, activo
                FROM etiqueta
                ORDER BY sync_id
            `);

            const ficha = await consultar(`
                SELECT f.sync_id, f.sync_version, f.sync_deleted_at,
                       m.sync_id AS menu_sync_id,
                       f.titulo, f.resumen, f.texto, f.imagen,
                       f.datos_json, f.visible, f.creado, f.actualizado
                FROM ficha f
                LEFT JOIN menu m ON m.id_menu = f.id_menu
                ORDER BY f.sync_id
            `);

            const fichaEtiqueta = await consultar(`
                SELECT fe.sync_id, fe.sync_version, fe.sync_deleted_at,
                       f.sync_id AS ficha_sync_id,
                       e.sync_id AS etiqueta_sync_id,
                       fe.creado
                FROM ficha_etiqueta fe
                LEFT JOIN ficha f ON f.id_ficha = fe.id_ficha
                LEFT JOIN etiqueta e ON e.id_etiqueta = fe.id_etiqueta
                ORDER BY fe.sync_id
            `);

            const relacionFicha = await consultar(`
                SELECT r.sync_id, r.sync_version, r.sync_deleted_at,
                       fo.sync_id AS ficha_origen_sync_id,
                       fd.sync_id AS ficha_destino_sync_id,
                       r.tipo_relacion
                FROM relacion_ficha r
                LEFT JOIN ficha fo ON fo.id_ficha = r.id_ficha_origen
                LEFT JOIN ficha fd ON fd.id_ficha = r.id_ficha_destino
                ORDER BY r.sync_id
            `);

            const multimedia = await consultar(`
                SELECT mm.sync_id, mm.sync_version, mm.sync_deleted_at,
                       f.sync_id AS ficha_sync_id,
                       mm.descripcion, mm.ruta_archivo, mm.tipo_multi,
                       mm.miniatura, mm.activo, mm.creado, mm.actualizado,
                       mm.checksum_sha256, mm.mime_type, mm.tamano_bytes,
                       mm.storage_key, mm.sync_previous_path
                FROM multimedia mm
                LEFT JOIN ficha f ON f.id_ficha = mm.id_ficha
                ORDER BY mm.sync_id
            `);

            const configuracion = await consultar(`
                SELECT clave, valor, actualizado,
                       sync_id, sync_version, sync_deleted_at
                FROM configuracion
                WHERE clave IN (?, ?, ?, ?)
                ORDER BY clave
            `, clavesConfiguracion);

            const colecciones = {
                plantilla: plantilla.rows,
                menu: menu.rows,
                etiqueta: etiqueta.rows,
                ficha: ficha.rows,
                ficha_etiqueta: fichaEtiqueta.rows,
                relacion_ficha: relacionFicha.rows,
                multimedia: multimedia.rows,
                configuracion: configuracion.rows
            };

            // Todas las filas deben tener identidad sincronizable.
            for (const [entidad, filas] of Object.entries(colecciones)) {
                if (filas.some(fila => !fila.sync_id)) {
                    throw new Error(`Hay registros sin sync_id en ${entidad}.`);
                }
            }

            // Los manifiestos de imágenes de plantilla y configuración
            // solo existen en el payload de los eventos que cambiaron la imagen.
            // Recuperamos el evento más reciente que contenga un manifiesto.
            const resultadoManifiestos = await consultar(`

                SELECT DISTINCT ON (e.entidad, e.sync_id)
                    e.entidad,
                    e.sync_id,
                    e.version_resultado,
                    e.payload_json
                FROM sync_eventos e
                WHERE e.entidad IN ('plantilla', 'configuracion')
                  AND e.payload_json::jsonb ? 'storage_key'
                  AND e.payload_json::jsonb ? 'checksum_sha256'
                  AND e.payload_json::jsonb ? 'mime_type'
                ORDER BY e.entidad, e.sync_id, e.id_evento DESC

            `);

            const manifiestos = resultadoManifiestos.rows.map(fila => ({
                entidad: fila.entidad,
                sync_id: fila.sync_id,
                version_resultado: fila.version_resultado,
                payload_json: fila.payload_json
            }));

            // El cursor se captura bajo la misma barrera transaccional.
            const resultadoCursor = await consultar(`
                SELECT COALESCE(MAX(id_evento), 0)::text AS cursor
                FROM sync_eventos
            `);

            const cursor = Number(resultadoCursor.rows[0]?.cursor ?? 0);

            if (!Number.isSafeInteger(cursor) || cursor < 0) {
                throw new Error("El cursor remoto no es válido.");
            }

            return {
                version: 1,
                cursor,
                entidades: colecciones,
                manifiestos
            };
        });

        return res.json(snapshot);

    } catch (error) {
        console.error(
            "[sync][bootstrap] Falló la captura del snapshot:",
            error?.message || error
        );

        return res.status(503).json({
            error: "No se pudo generar el snapshot inicial."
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
                    if (!actual || !actual.ruta_archivo) {
                        throw new Error(
                            "No se puede actualizar el multimedia: no existe una ruta de archivo previa en Render."
                        );
                    }

                    return {
                        ...evento,
                        payload_json: {
                            ...payload,
                            ruta_archivo: actual.ruta_archivo,
                            storage_key: actual.storage_key || null,
                            checksum_sha256: actual.checksum_sha256 || null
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
