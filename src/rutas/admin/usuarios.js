const express = require("express");

const router = express.Router();


const usuarioControlador =
require("../../controladores/usuarios");


// =======================================
// AUTENTICACIÓN SUPABASE
// =======================================

const autenticarUsuario =
require("../../middleware/autenticarUsuario");


const verificarRol =
require("../../middleware/verificarRol");



router.get(
    "/me",
    autenticarUsuario,
    usuarioControlador.obtenerMiUsuario
);


router.get(
    "/",
    autenticarUsuario,
    verificarRol("admin"),
    usuarioControlador.obtenerUsuarios
);


router.post(
    "/",
    autenticarUsuario,
    verificarRol("admin"),
    usuarioControlador.crearUsuario
);

router.put(
    "/:id/password",
    autenticarUsuario,
    verificarRol("admin"),
    usuarioControlador.cambiarPassword
);


router.put(
    "/:id",
    autenticarUsuario,
    verificarRol("admin"),
    usuarioControlador.actualizarUsuario
);


router.delete(
    "/:id",
    autenticarUsuario,
    verificarRol("admin"),
    usuarioControlador.eliminarUsuario
);

router.post(
    "/importar-supabase",
    autenticarUsuario,
    verificarRol("admin"),
    usuarioControlador.importarPerfilesSupabase
);



module.exports = router;
