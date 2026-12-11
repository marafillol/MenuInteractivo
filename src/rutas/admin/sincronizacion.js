const express = require("express");
const db = require("../../database");
const autenticarSupabase = require("../../middleware/autenticarSupabase");
const verificarRol = require("../../middleware/verificarRol");

const router = express.Router();

router.use(autenticarSupabase, verificarRol("admin"));

function interpretarJson(valor) {
    if (typeof valor !== "string") return valor;

    try {
        return JSON.parse(valor);
    } catch {
        return valor;
    }
}

// GET /api/admin/sincronizacion/conflictos
router.get("/conflictos", async (req, res) => {
    try {
        const resultado = await db.withTransaction(async (consultar) => {
            return consultar(`
                SELECT
                    conflicto_id,
                    entidad,
                    sync_id,
                    version_local_json,
                    version_remota_json,
                    detectado,
                    resuelto,
                    resolucion
                FROM sync_conflictos
                WHERE resuelto = FALSE
                ORDER BY detectado ASC
                LIMIT 200
            `);
        });

        const conflictos = resultado.rows.map((fila) => ({
            ...fila,
            version_local: interpretarJson(fila.version_local_json),
            version_remota: interpretarJson(fila.version_remota_json)
        }));

        res.json({
            total: conflictos.length,
            conflictos
        });
    } catch (error) {
        console.error("[SINCRONIZACION ADMIN] Error al listar conflictos:", error.message);
        res.status(500).json({
            error: "No se pudieron obtener los conflictos."
        });
    }
});

// PATCH /api/admin/sincronizacion/conflictos/:conflictoId/resolver
router.patch("/conflictos/:conflictoId/resolver", async (req, res) => {
    const conflictoId = String(req.params.conflictoId || "").trim();
    const motivo = typeof req.body?.motivo === "string"
        ? req.body.motivo.trim()
        : "";

    if (!conflictoId || conflictoId.length > 128) {
        return res.status(400).json({
            error: "Identificador de conflicto inválido."
        });
    }

    if (motivo.length < 5 || motivo.length > 500) {
        return res.status(400).json({
            error: "El motivo debe tener entre 5 y 500 caracteres."
        });
    }

    const usuario = req.usuario || {};

    const resolucion = JSON.stringify({
        motivo,
        fecha_resolucion: new Date().toISOString(),
        administrador: {
            id: usuario.id_usuario || null,
            email: usuario.email || null
        }
    });

    try {
        const resultado = await db.withTransaction(async (consultar) => {
            const existente = await consultar(`
                SELECT conflicto_id, resuelto
                FROM sync_conflictos
                WHERE conflicto_id = ?
            `, [conflictoId]);

            if (existente.rows.length === 0) {
                return { estado: "no_encontrado" };
            }

            if (Number(existente.rows[0].resuelto) === 1) {
                return { estado: "ya_resuelto" };
            }

            const actualizacion = await consultar(`
                UPDATE sync_conflictos
                SET resuelto = TRUE, resolucion = ?
                WHERE conflicto_id = ? AND resuelto = FALSE
            `, [resolucion, conflictoId]);

            if (actualizacion.rowCount !== 1) {
                return { estado: "ya_resuelto" };
            }

            return { estado: "resuelto" };
        });

        if (resultado.estado === "no_encontrado") {
            return res.status(404).json({
                error: "No existe ese conflicto."
            });
        }

        if (resultado.estado === "ya_resuelto") {
            return res.status(409).json({
                error: "El conflicto ya fue resuelto."
            });
        }

        return res.json({
            mensaje: "Conflicto marcado como resuelto.",
            conflicto_id: conflictoId
        });
    } catch (error) {
        console.error("[SINCRONIZACION ADMIN] Error al resolver conflicto:", error.message);
        return res.status(500).json({
            error: "No se pudo resolver el conflicto."
        });
    }
});

module.exports = router;
