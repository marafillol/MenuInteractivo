
const multer = require("multer");
const fs = require("fs");
const path = require("path");
const { estaConfigurado } = require("./almacenamientoSupabase");
const { obtenerRutaImagenes } = require("./rutasDatos");

const obtenerDirectorioDestino = (req) => {
    if (req.baseUrl.includes("menus")) {
        return obtenerRutaImagenes("menus");
    }

    if (req.baseUrl.includes("fichas")) {
        return obtenerRutaImagenes("fichas");
    }

    if (req.baseUrl.includes("multimedia")) {
        switch (req.body.tipo_multi) {
            case "imagen":
                return obtenerRutaImagenes("multimedia", "imagen");
            case "video":
                return obtenerRutaImagenes("multimedia", "videos");
            case "audio":
                return obtenerRutaImagenes("multimedia", "audios");
            default:
                return obtenerRutaImagenes("multimedia", "documentos");
        }
    }

    return null;
};

const storage = estaConfigurado
    ? multer.memoryStorage()
    : multer.diskStorage({
        destination: (req, file, cb) => {
            const destino = obtenerDirectorioDestino(req);

            if (!destino) {
                cb(new Error("No se pudo determinar la carpeta de destino del archivo."));
                return;
            }

            fs.mkdir(destino, { recursive: true }, (error) => {
                cb(error, destino);
            });
        },

        filename: (req, file, cb) => {
            const nombreOriginal = path.basename(
                String(file.originalname || "archivo").replace(/\\/g, "/")
            );

            const nombreSeguro = nombreOriginal
                .normalize("NFD")
                .replace(/[\u0300-\u036f]/g, "")
                .replace(/[^a-zA-Z0-9._-]/g, "_")
                .replace(/^\.+/, "");

            cb(null, Date.now() + "-" + (nombreSeguro || "archivo"));
        }
    });

module.exports = multer({ storage });
