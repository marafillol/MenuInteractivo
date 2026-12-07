
const path = require("path");
const crypto = require("crypto");

const Configuracion = require("../modelos/configuracion");

const {
    subirArchivo,
    eliminarArchivo
} = require("../config/almacenamientoSupabase");

const CLAVE = "apariencia_explorador_personalizada";

const aparienciaPredeterminada = {

    colorPanel: "#041018",
    colorTexto: "#EEE9DC",
    colorAcento: "#DBB060",
    fondoImagen: null
};

const colorValido = (color) =>
    typeof color === "string" &&
    /^#[0-9a-fA-F]{6}$/.test(color);

const esImagenLocalConfiguracion = (ruta) => {
    if (typeof ruta !== "string") return false;

    const normalizada = ruta.replace(/\\/g, "/");

    return /^imagenes\/configuracion\/[a-zA-Z0-9._-]+$/.test(
        normalizada
    );
};

const obtenerApariencia = async () => {
    const guardada = await Configuracion.obtener(CLAVE);

    if (!guardada) {
        return {
            ...aparienciaPredeterminada,
            personalizada: false
        };
    }

    try {
        const recibida = JSON.parse(guardada);

        return {


            colorPanel: colorValido(recibida.colorPanel)
                ? recibida.colorPanel
                : aparienciaPredeterminada.colorPanel,

            colorTexto: colorValido(recibida.colorTexto)
                ? recibida.colorTexto
                : aparienciaPredeterminada.colorTexto,

            colorAcento: colorValido(recibida.colorAcento)
                ? recibida.colorAcento
                : aparienciaPredeterminada.colorAcento,

            fondoImagen:
                typeof recibida.fondoImagen === "string"
                    ? recibida.fondoImagen
                    : null,

            personalizada: true
        };
    } catch (error) {
        return {
            ...aparienciaPredeterminada,
            personalizada: false
        };
    }
};

const obtenerAparienciaExplorador = async (req, res) => {
    try {
        return res.json(await obtenerApariencia());
    } catch (error) {
        console.error(
            "Error al obtener la apariencia del explorador:",
            error.message
        );

        return res.status(500).json({
            error: "No se pudo obtener la apariencia del explorador."
        });
    }
};

const guardarAparienciaExplorador = async (req, res) => {
    try {
        const recibida = req.body || {};
        const actual = await obtenerApariencia();

        const apariencia = {


            colorPanel: colorValido(recibida.colorPanel)
                ? recibida.colorPanel
                : actual.colorPanel,

            colorTexto: colorValido(recibida.colorTexto)
                ? recibida.colorTexto
                : actual.colorTexto,

            colorAcento: colorValido(recibida.colorAcento)
                ? recibida.colorAcento
                : actual.colorAcento,

            fondoImagen: actual.fondoImagen
        };

        await Configuracion.guardar(
            CLAVE,
            JSON.stringify(apariencia)
        );

        return res.json({
            ...apariencia,
            personalizada: true
        });
    } catch (error) {
        console.error(
            "Error al guardar la apariencia del explorador:",
            error.message
        );

        return res.status(500).json({
            error: "No se pudo guardar la apariencia del explorador."
        });
    }
};

const subirFondoExplorador = async (req, res) => {
    let nuevaImagen = null;
    let configuracionGuardada = false;

    try {
        if (!req.file) {
            return res.status(400).json({
                error: "Seleccioná una imagen para el fondo."
            });
        }

        const actual = await obtenerApariencia();

        nuevaImagen = await subirArchivo(
            req.file,
            "configuracion"
        );

        if (!nuevaImagen) {
            throw new Error("No se pudo guardar la imagen.");
        }

        const apariencia = {

            colorPanel: actual.colorPanel,
            colorTexto: actual.colorTexto,
            colorAcento: actual.colorAcento,
            fondoImagen: nuevaImagen
        };

        await Configuracion.guardar(
            CLAVE,
            JSON.stringify(apariencia)
        );

        configuracionGuardada = true;

        if (
            actual.fondoImagen &&
            actual.fondoImagen !== nuevaImagen
        ) {
            try {
                await eliminarArchivo(actual.fondoImagen);
            } catch (errorEliminacion) {
                console.error(
                    "No se pudo eliminar el fondo anterior:",
                    errorEliminacion.message
                );
            }
        }

        return res.json({
            ...apariencia,
            personalizada: true
        });
    } catch (error) {
        console.error(
            "Error al subir el fondo del explorador:",
            error.message
        );

        if (nuevaImagen && !configuracionGuardada) {
            try {
                await eliminarArchivo(nuevaImagen);
            } catch (errorEliminacion) {
                console.error(
                    "No se pudo limpiar la nueva imagen:",
                    errorEliminacion.message
                );
            }
        } else if (!nuevaImagen && req.file && req.file.path) {
            const fs = require("fs");

            try {
                fs.unlinkSync(req.file.path);
            } catch (errorEliminacion) {
                // No se pudo limpiar el archivo local.
            }
        }

        return res.status(500).json({
            error: "No se pudo actualizar el fondo del explorador."
        });
    }
};

const restaurarAparienciaExplorador = async (req, res) => {
    try {
        const actual = await obtenerApariencia();

        await Configuracion.eliminar(CLAVE);

        if (actual.fondoImagen) {
            try {
                await eliminarArchivo(actual.fondoImagen);
            } catch (errorEliminacion) {
                console.error(
                    "No se pudo eliminar el fondo anterior:",
                    errorEliminacion.message
                );
            }
        }

        return res.json({
            ...aparienciaPredeterminada,
            personalizada: false
        });
    } catch (error) {
        console.error(
            "Error al restaurar la apariencia del explorador:",
            error.message
        );

        return res.status(500).json({
            error: "No se pudo restaurar la apariencia original."
        });
    }
};

module.exports = {
    obtenerAparienciaExplorador,
    guardarAparienciaExplorador,
    subirFondoExplorador,
    restaurarAparienciaExplorador
};
