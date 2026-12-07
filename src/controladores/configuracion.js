
const Configuracion = require("../modelos/configuracion");

// Configuración funcional del tótem.
// La apariencia visual de fichas y menús se define en las plantillas.
const configuracionVisitantePredeterminada = {
    orientacionTotem: "horizontal",
    tiempoInactividad: 0
};

const estiloAdminPredeterminado = {
    colorPrincipal: "#163A61",
    colorAcento: "#DBB060",
    colorFondo: "#F4EDDB",
    densidad: "normal"
};

const colorValido = (color) =>
    /^#[0-9a-fA-F]{6}$/.test(color || "");
// Apariencia original de las tarjetas del menú general.
// Estos valores son los predeterminados oficiales y no se guardan
// en la base de datos mientras no exista una personalización.
const aparienciaGeneralPredeterminada = {
    colorFondo: "#041018",
    colorBorde: "#C5A46D",
    colorTexto: "#EEE9DC",
    forma: "rectangular",
    columnas: 0
};

const formasGeneralesPermitidas = [
    "rectangular",
    "cuadrada",
    "redondeada"
];

const obtenerAparienciaGeneral = async () => {
    const personalizada = await Configuracion.obtener(
        "apariencia_general_personalizada"
    );

    if (!personalizada) {
        return {
            ...aparienciaGeneralPredeterminada,
            personalizada: false
        };
    }

    try {
        const recibida = JSON.parse(personalizada);

        return {
            colorFondo: colorValido(recibida.colorFondo)
                ? recibida.colorFondo
                : aparienciaGeneralPredeterminada.colorFondo,

            colorBorde: colorValido(recibida.colorBorde)
                ? recibida.colorBorde
                : aparienciaGeneralPredeterminada.colorBorde,

            colorTexto: colorValido(recibida.colorTexto)
                ? recibida.colorTexto
                : aparienciaGeneralPredeterminada.colorTexto,

            forma: formasGeneralesPermitidas.includes(recibida.forma)
                ? recibida.forma
                : aparienciaGeneralPredeterminada.forma,

            columnas: Number.isInteger(recibida.columnas) &&
                recibida.columnas >= 1 &&
                recibida.columnas <= 6
                ? recibida.columnas
                : aparienciaGeneralPredeterminada.columnas,

            personalizada: true
        };
    } catch (error) {
        return {
            ...aparienciaGeneralPredeterminada,
            personalizada: false
        };
    }
};

// =======================================================
// TEXTOS GENERALES DEL EXPLORADOR
// =======================================================

const textosGeneralesPredeterminados = {
    encabezadoSuperior: "ARCHIVO HISTÓRICO · 1982",
    tituloPrincipal: "MALVINAS ARGENTINAS",
    subtitulo: "VETERANOS · MEMORIA · HISTORIA · HOMENAJE",


    botonIndice: "ÍNDICE",
    tituloIndice: "Índice de veteranos",
    tituloEtiquetas: "ETIQUETAS",
    etiquetaIndice: "ARCHIVO",
    indiceVacio: "El índice de veteranos aparecerá aquí.",
    menusVacios: "No hay menús disponibles.",

    botonBuscar: "BUSCAR",
    tituloBuscador: "Buscar veterano",
    etiquetaBuscador: "CONSULTA DE ARCHIVO",
    placeholderBuscador: "Escriba el nombre del veterano...",

    identificadorFicha: "ARCHIVO",
    botonVerFicha: "VER FICHA",
    fichasVacias: "No se encontraron fichas.",

    tituloHistoria: "Historia completa",
    tituloMaterial: "Material fotográfico",
    tituloRelacionadas: "Fichas relacionadas",
    botonCerrarFicha: "Cerrar ficha",

    organismoHistoria: "Museo Malvinas · Archivo Historico",
    pieHistoria: "Archivo Historico Digital"
};

const obtenerTextosGenerales = async () => {
    const guardados = await Configuracion.obtener("textos_generales");

    if (!guardados) {
        return { ...textosGeneralesPredeterminados };
    }

    try {
        const recibidos = JSON.parse(guardados);

        return Object.fromEntries(
            Object.entries(textosGeneralesPredeterminados).map(
                ([clave, valor]) => [
                    clave,
                    typeof recibidos[clave] === "string"
                        ? recibidos[clave]
                        : valor
                ]
            )
        );
    } catch (error) {
        return { ...textosGeneralesPredeterminados };
    }
};

const obtenerTextosGeneralesPublicos = async (req, res) => {
    try {
        return res.json(await obtenerTextosGenerales());
    } catch (error) {
        console.error("Error al obtener los textos generales:", error.message);

        return res.status(500).json({
            error: "No se pudieron obtener los textos generales."
        });
    }
};


const guardarTextosGenerales = async (req, res) => {
    try {
        const recibidos = req.body || {};

        // Recuperar los textos actuales para conservar
        // todas las propiedades que no se estén modificando.
        const actuales = await obtenerTextosGenerales();

        const textos = Object.fromEntries(
            Object.entries(textosGeneralesPredeterminados).map(
                ([clave, valor]) => [
                    clave,
                    typeof recibidos[clave] === "string"
                        ? recibidos[clave].trim()
                        : actuales[clave] ?? valor
                ]
            )
        );

        await Configuracion.guardar(
            "textos_generales",
            JSON.stringify(textos)
        );

        return res.json(textos);
    } catch (error) {
        console.error("Error al guardar los textos generales:", error.message);

        return res.status(500).json({
            error: "No se pudieron guardar los textos generales."
        });
    }
};

const restaurarTextosGenerales = async (req, res) => {
    try {
        await Configuracion.eliminar("textos_generales");

        return res.json({
            ...textosGeneralesPredeterminados
        });
    } catch (error) {
        console.error(
            "Error al restaurar los textos generales:",
            error.message
        );

        return res.status(500).json({
            error: "No se pudieron restaurar los textos originales."
        });
    }
};

const obtenerAparienciaGeneralPublica = async (req, res) => {
    try {
        return res.json(await obtenerAparienciaGeneral());
    } catch (error) {
        console.error("Error al obtener la apariencia general:", error.message);
        return res.status(500).json({
            error: "No se pudo obtener la apariencia general."
        });
    }
};

const guardarAparienciaGeneral = async (req, res) => {
    try {
        const recibida = req.body || {};

        const apariencia = {
            colorFondo: colorValido(recibida.colorFondo)
                ? recibida.colorFondo
                : aparienciaGeneralPredeterminada.colorFondo,

            colorBorde: colorValido(recibida.colorBorde)
                ? recibida.colorBorde
                : aparienciaGeneralPredeterminada.colorBorde,

            colorTexto: colorValido(recibida.colorTexto)
                ? recibida.colorTexto
                : aparienciaGeneralPredeterminada.colorTexto,

            forma: formasGeneralesPermitidas.includes(recibida.forma)
                ? recibida.forma
                : aparienciaGeneralPredeterminada.forma,

            columnas: Number.isInteger(recibida.columnas) &&
                recibida.columnas >= 1 &&
                recibida.columnas <= 6
                ? recibida.columnas
                : aparienciaGeneralPredeterminada.columnas
        };

        await Configuracion.guardar(
            "apariencia_general_personalizada",
            JSON.stringify(apariencia)
        );

        return res.json({
            ...apariencia,
            personalizada: true
        });
    } catch (error) {
        console.error("Error al guardar la apariencia general:", error.message);
        return res.status(500).json({
            error: "No se pudo guardar la apariencia general."
        });
    }
};

const restaurarAparienciaGeneral = async (req, res) => {
    try {
        await Configuracion.eliminar("apariencia_general_personalizada");

        return res.json({
            ...aparienciaGeneralPredeterminada,
            personalizada: false
        });
    } catch (error) {
        console.error("Error al restaurar la apariencia general:", error.message);
        return res.status(500).json({
            error: "No se pudo restaurar la apariencia original."
        });
    }
};


const obtenerConfiguracion = async (clave, valoresPredeterminados) => {
    const valor = await Configuracion.obtener(clave);

    if (!valor) {
        return valoresPredeterminados;
    }

    try {
        return {
            ...valoresPredeterminados,
            ...JSON.parse(valor)
        };
    } catch (error) {
        return valoresPredeterminados;
    }
};

// Lee solamente las dos propiedades funcionales del tótem.
// Ignora las propiedades visuales que pudieran quedar guardadas
// en la base de datos de versiones anteriores.
const obtenerConfiguracionVisitante = async () => {
    const configuracion = await obtenerConfiguracion(
        "estilo_visitante",
        configuracionVisitantePredeterminada
    );

    const orientacionTotem = [
        "horizontal",
        "right",
        "left"
    ].includes(configuracion.orientacionTotem)
        ? configuracion.orientacionTotem
        : "horizontal";

    const tiempoRecibido = Number(configuracion.tiempoInactividad);

    const tiempoInactividad = Number.isFinite(tiempoRecibido)
        ? tiempoRecibido <= 0
            ? 0
            : Math.min(
                Math.max(Math.floor(tiempoRecibido), 10),
                86400
            )
        : 0;

    return {
        orientacionTotem,
        tiempoInactividad
    };
};

const obtenerEstiloVisitante = async (req, res) => {
    try {
        const configuracion = await obtenerConfiguracionVisitante();

        return res.json(configuracion);
    } catch (error) {
        console.error(
            "Error al obtener la configuración del tótem:",
            error.message
        );

        return res.status(500).json({
            error: "No se pudo obtener la configuración."
        });
    }
};

const guardarEstiloVisitante = async (req, res) => {
    try {
        const actual = await obtenerConfiguracionVisitante();

        const rawOrientacion =
            typeof req.body.orientacionTotem === "string"
                ? req.body.orientacionTotem.toLowerCase().trim()
                : "";

        let orientacionTotem = actual.orientacionTotem;

        if (
            rawOrientacion.includes("left") ||
            rawOrientacion.includes("izquierda") ||
            rawOrientacion === "-90"
        ) {
            orientacionTotem = "left";
        } else if (
            rawOrientacion.includes("right") ||
            rawOrientacion.includes("derecha") ||
            rawOrientacion === "90"
        ) {
            orientacionTotem = "right";
        } else if (
            rawOrientacion === "" ||
            rawOrientacion.includes("horizontal") ||
            rawOrientacion.includes("normal")
        ) {
            orientacionTotem = "horizontal";
        }

        let tiempoInactividad = actual.tiempoInactividad;

        if (req.body.tiempoInactividad !== undefined) {
            const recibido = Math.floor(
                Number(req.body.tiempoInactividad)
            );

            if (Number.isFinite(recibido)) {
                tiempoInactividad =
                    recibido <= 0
                        ? 0
                        : Math.min(
                            Math.max(recibido, 10),
                            86400
                        );
            }
        }

        const configuracion = {
            orientacionTotem,
            tiempoInactividad
        };

        await Configuracion.guardar(
            "estilo_visitante",
            JSON.stringify(configuracion)
        );



        return res.json(configuracion);
    } catch (error) {
        console.error(
            "Error al guardar la configuración del tótem:",
            error.message
        );

        return res.status(500).json({
            error: "No se pudo guardar la configuración."
        });
    }
};

// La configuración del administrador se conserva sin cambios.
const obtenerEstiloAdmin = async (req, res) => {
    try {
        res.json(
            await obtenerConfiguracion(
                "estilo_admin",
                estiloAdminPredeterminado
            )
        );
    } catch (error) {
        res.status(500).json({
            error: "No se pudo obtener la configuración."
        });
    }
};

const guardarEstiloAdmin = async (req, res) => {
    const estilo = {
        colorPrincipal: colorValido(req.body.colorPrincipal)
            ? req.body.colorPrincipal
            : estiloAdminPredeterminado.colorPrincipal,

        colorAcento: colorValido(req.body.colorAcento)
            ? req.body.colorAcento
            : estiloAdminPredeterminado.colorAcento,

        colorFondo: colorValido(req.body.colorFondo)
            ? req.body.colorFondo
            : estiloAdminPredeterminado.colorFondo,

        densidad: ["normal", "compacta"].includes(req.body.densidad)
            ? req.body.densidad
            : estiloAdminPredeterminado.densidad
    };

    try {
        await Configuracion.guardar(
            "estilo_admin",
            JSON.stringify(estilo)
        );

        res.json(estilo);
    } catch (error) {
        res.status(500).json({
            error: "No se pudo guardar la configuración."
        });
    }
};

module.exports = {
    obtenerEstiloVisitante,
    guardarEstiloVisitante,
    obtenerEstiloAdmin,
    guardarEstiloAdmin,

    obtenerAparienciaGeneralPublica,
    guardarAparienciaGeneral,
    restaurarAparienciaGeneral,

    obtenerTextosGeneralesPublicos,
    guardarTextosGenerales,
    restaurarTextosGenerales
};
