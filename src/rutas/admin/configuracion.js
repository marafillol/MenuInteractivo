const express = require("express");
const router = express.Router();

const autenticarSupabase = require("../../middleware/autenticarSupabase");
const verificarRol = require("../../middleware/verificarRol");
const controlador = require("../../controladores/configuracion");
const respaldo = require("../../controladores/respaldo");

router.get(
    "/estilo-visitante",
    autenticarSupabase,
    verificarRol("admin"),
    controlador.obtenerEstiloVisitante
);

router.put(
    "/estilo-visitante",
    autenticarSupabase,
    verificarRol("admin"),
    controlador.guardarEstiloVisitante
);

router.get(
    "/estilo-admin",
    autenticarSupabase,
    verificarRol("admin"),
    controlador.obtenerEstiloAdmin
);

router.put(
    "/estilo-admin",
    autenticarSupabase,
    verificarRol("admin"),
    controlador.guardarEstiloAdmin
);

// Apariencia de las tarjetas del menú general.
router.get(
    "/apariencia-general",
    autenticarSupabase,
    verificarRol("admin"),
    controlador.obtenerAparienciaGeneralPublica
);

router.put(
    "/apariencia-general",
    autenticarSupabase,
    verificarRol("admin"),
    controlador.guardarAparienciaGeneral
);

router.delete(
    "/apariencia-general",
    autenticarSupabase,
    verificarRol("admin"),
    controlador.restaurarAparienciaGeneral
);

// Textos generales del explorador.
router.get(
    "/textos-generales",
    autenticarSupabase,
    verificarRol("admin"),
    controlador.obtenerTextosGeneralesPublicos
);

router.put(
    "/textos-generales",
    autenticarSupabase,
    verificarRol("admin"),
    controlador.guardarTextosGenerales
);

router.delete(
    "/textos-generales",
    autenticarSupabase,
    verificarRol("admin"),
    controlador.restaurarTextosGenerales
);

router.get(
    "/copia-seguridad",
    autenticarSupabase,
    verificarRol("admin"),
    respaldo.descargarCopiaSeguridad
);

module.exports = router;