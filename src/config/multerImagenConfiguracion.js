
const multer = require("multer");
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
const { estaConfigurado } = require("./almacenamientoSupabase");
const { obtenerRutaImagenes } = require("./rutasDatos");

const extensionesPermitidas = [
    ".jpg",
    ".jpeg",
    ".png",
    ".webp",
    ".gif"
];

const tiposPermitidos = [
    "image/jpeg",
    "image/png",
    "image/webp",
    "image/gif"
];

const storage = estaConfigurado
    ? multer.memoryStorage()
    : multer.diskStorage({
        destination: (req, file, cb) => {
            const destino = obtenerRutaImagenes("configuracion");

            fs.mkdir(
                destino,
                { recursive: true },
                (error) => cb(error, destino)
            );
        },

        filename: (req, file, cb) => {
            const extension = path.extname(
                path.basename(
                    String(file.originalname || "")
                        .replace(/\\/g, "/")
                )
            ).toLowerCase();

            cb(
                null,
                `${Date.now()}-${crypto.randomBytes(6).toString("hex")}${extension}`
            );
        }
    });

const upload = multer({
    storage,

    limits: {
        fileSize: 10 * 1024 * 1024,
        files: 1
    },

    fileFilter: (req, file, cb) => {
        const extension = path.extname(file.originalname || "")
            .toLowerCase();

        if (
            !tiposPermitidos.includes(file.mimetype) ||
            !extensionesPermitidas.includes(extension)
        ) {
            return cb(
                new Error(
                    "El fondo debe ser una imagen JPG, PNG, WEBP o GIF."
                )
            );
        }

        cb(null, true);
    }
});

module.exports = upload;
