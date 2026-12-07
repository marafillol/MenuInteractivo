
const express = require("express");
const router = express.Router();

const autenticarSupabase = require("../../middleware/autenticarSupabase");
const verificarRol = require("../../middleware/verificarRol");
const upload = require("../../config/multerImagenConfiguracion");
const controlador = require("../../controladores/aparienciaExplorador");

router.use(
    autenticarSupabase,
    verificarRol("admin")
);

router.get(
    "/",
    controlador.obtenerAparienciaExplorador
);

router.put(
    "/",
    controlador.guardarAparienciaExplorador
);

router.post(
    "/fondo",
    upload.single("imagen"),
    controlador.subirFondoExplorador
);

router.delete(
    "/",
    controlador.restaurarAparienciaExplorador
);

module.exports = router;
