
const express = require("express");
const Usuario = require("../modelos/usuario");
const { esModoLocal, modoServidor } = require("../config/modoServidor");
const {
    verificarPassword,
    crearToken
} = require("../servicios/autenticacionLocal");
const {
    autenticarCredencialesSupabase,
    obtenerConfiguracionPublica
} = require("../config/supabaseAuth");

const router = express.Router();



router.get("/config", (req, res) => {
    if (esModoLocal) {
        return res.json({ modo: "local" });
    }

    const configuracion = obtenerConfiguracionPublica();

    if (!configuracion) {
        return res.status(503).json({
            error: "Falta configurar la autenticación de Supabase."
        });
    }

    return res.json({ modo: "supabase", ...configuracion });
});


router.post("/login", async (req, res) => {
    if (!esModoLocal) {
        return res.status(404).json({
            error: "El inicio de sesión local no está activo."
        });
    }

    try {
        const email = String(req.body?.email || "").trim().toLowerCase();
        const password = req.body?.password;

        if (!email || typeof password !== "string" || !password) {
            return res.status(400).json({
                error: "Ingresá correo y contraseña."
            });
        }

        // 1. Buscar primero el perfil en SQLite.
        const usuarioLocal = await Usuario.obtenerPorEmail(email);

        // 2. Si tiene hash local, debe autenticarse exclusivamente
        //    mediante SQLite, sin consultar Supabase.
        if (usuarioLocal?.password_hash) {

            // Una cuenta no debe tener simultáneamente
            // credenciales locales y una identidad remota.
            if (usuarioLocal.supabase_uid) {
                console.error(
                    "Perfil con autenticación local y remota simultánea."
                );

                return res.status(500).json({
                    error: "El perfil tiene una configuración de autenticación inconsistente."
                });
            }

            const passwordValida = await verificarPassword(
                password,
                usuarioLocal.password_hash
            );

            if (!passwordValida) {
                return res.status(401).json({
                    error: "El correo o la contraseña son incorrectos."
                });
            }

            if (Number(usuarioLocal.activo) !== 1) {
                return res.status(403).json({
                    error: "Usuario desactivado. Contactá al administrador del sistema."
                });
            }

            const { password_hash, supabase_uid, ...perfil } = usuarioLocal;

            return res.json({
                token: crearToken(usuarioLocal),
                usuario: perfil
            });
        }

        // 3. Si el perfil encontrado tiene UID remoto, o no existe
        //    en SQLite, validar las credenciales con Supabase Auth.
        if (usuarioLocal && !usuarioLocal.supabase_uid) {
            return res.status(403).json({
                error: "El usuario no tiene una configuración de autenticación válida."
            });
        }

        const identidad = await autenticarCredencialesSupabase(
            email,
            password
        );

        // 4. Recuperar el perfil y los permisos exclusivamente
        //    desde SQLite utilizando el UID verificado por Supabase.
        const usuario = await Usuario.obtenerPorSupabaseUID(identidad.id);

        if (!usuario) {
            return res.status(403).json({
                error: "La cuenta todavía no está vinculada a un usuario habilitado del sistema."
            });
        }

        // Comprobar que el perfil remoto no tenga credenciales locales.
        if (usuario.password_hash) {
            console.error(
                "Perfil remoto con hash de contraseña local."
            );

            return res.status(500).json({
                error: "El perfil tiene una configuración de autenticación inconsistente."
            });
        }

        if (Number(usuario.activo) !== 1) {
            return res.status(403).json({
                error: "Usuario desactivado. Contactá al administrador del sistema."
            });
        }

        // 5. A partir de acá, el token se verifica localmente.
        //    No se necesita Internet para continuar la sesión.
        const { password_hash, supabase_uid, ...perfil } = usuario;

        return res.json({
            token: crearToken(usuario),
            usuario: perfil
        });

    } catch (error) {
        if (error.status === 401) {
            return res.status(401).json({
                error: "El correo o la contraseña son incorrectos."
            });
        }

        if (error.status === 503) {
            return res.status(503).json({
                error: "No se pudo conectar con la autenticación remota. Verificá tu conexión a Internet."
            });
        }

        console.error(
            "No se pudo iniciar sesión; código=",
            error.code || "sin_codigo"
        );

        return res.status(500).json({
            error: "No se pudo iniciar sesión."
        });
    }
});


router.post("/logout", (req, res) => res.status(204).end());

router.get("/modo", (req, res) => res.json({ modo: modoServidor }));

module.exports = router;
