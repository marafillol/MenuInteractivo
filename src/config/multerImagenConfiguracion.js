
const multer = require("multer");
const fs = require("fs");
const path = require("path");
const { estaConfigurado } = require("./almacenamientoSupabase");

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
            const destino = path.join(
                "imagenes",
                "configuracion"
            );

            fs.mkdir(
                path.resolve(process.cwd(), destino),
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
                `${Date.now()}-${require("crypto").randomBytes(6).toString("hex")}${extension}`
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
