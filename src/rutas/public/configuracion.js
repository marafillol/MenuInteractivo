const express = require("express");
const router = express.Router();
const controlador = require("../../controladores/configuracion");

router.get("/estilo-visitante", controlador.obtenerEstiloVisitante);

router.get(
    "/apariencia-general",
    controlador.obtenerAparienciaGeneralPublica
);

router.get(
    "/apariencia-explorador",
    require("../../controladores/aparienciaExplorador")
        .obtenerAparienciaExplorador
);

router.get(
    "/textos-generales",
    controlador.obtenerTextosGeneralesPublicos
);

module.exports = router;
