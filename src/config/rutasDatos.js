const path = require("node:path");

// =======================================================
// RAÍZ CENTRAL DE DATOS
// =======================================================

// En desarrollo, por defecto, los datos permanecen dentro
// de la carpeta actual del proyecto.
//
// En una instalación, SYNC_DATA_ROOT permite ubicarlos
// fuera de la carpeta de la aplicación.

const RAIZ_PROYECTO = path.resolve(__dirname, "../..");

const RAIZ_DATOS = process.env.SYNC_DATA_ROOT
    ? path.resolve(process.env.SYNC_DATA_ROOT)
    : RAIZ_PROYECTO;

// =======================================================
// DIRECTORIOS
// =======================================================

const obtenerRutaDatos = (...segmentos) =>
    path.join(RAIZ_DATOS, ...segmentos);

const obtenerRutaBaseDatos = () =>
    process.env.DATABASE_SQLITE_PATH
        ? path.resolve(process.env.DATABASE_SQLITE_PATH)
        : obtenerRutaDatos("database", "museo.db");

const obtenerRutaImagenes = (...segmentos) =>
    obtenerRutaDatos("imagenes", ...segmentos);

const obtenerRutaArchivosPendientes = () =>
    obtenerRutaDatos("database", ".sync-pending");

module.exports = {
    RAIZ_PROYECTO,
    RAIZ_DATOS,
    obtenerRutaDatos,
    obtenerRutaBaseDatos,
    obtenerRutaImagenes,
    obtenerRutaArchivosPendientes
};
