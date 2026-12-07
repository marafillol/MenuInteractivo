
const { createHash } = require("node:crypto");
const path = require("node:path");

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

const MIME_POR_EXTENSION = {
    ".jpg": "image/jpeg",
    ".jpeg": "image/jpeg",
    ".png": "image/png",
    ".webp": "image/webp",
    ".gif": "image/gif"
};

async function prepararEventoImagenPlantilla(evento, almacenamiento) {
    if (
        evento?.entidad !== "plantilla" ||
        evento?.operacion === "DELETE"
    ) {
        return evento;
    }

    const payload = evento.payload_json && typeof evento.payload_json === "object"
        ? evento.payload_json
        : JSON.parse(evento.payload_json || "{}");

    if (payload.storage_key === undefined) {
        return evento;
    }

    const storageKey = String(payload.storage_key || "");
    const checksumEsperado = String(payload.checksum_sha256 || "").toLowerCase();
    const mimeEsperado = String(payload.mime_type || "");

    const segmentos = storageKey.split("/");
    const extension = path.extname(storageKey).toLowerCase();

    if (
        !/^configuracion\/[^/]+\/v[1-9]\d*\.(jpg|jpeg|png|webp|gif)$/i.test(storageKey) ||
        segmentos.length !== 3 ||
        !UUID_RE.test(segmentos[1]) ||
        !/^[a-f0-9]{64}$/.test(checksumEsperado) ||
        MIME_POR_EXTENSION[extension] !== mimeEsperado
    ) {
        throw new Error("El manifiesto de imagen de plantilla no es válido.");
    }

    const archivo = await almacenamiento.descargarArchivoSincronizado(storageKey);

    const checksum = createHash("sha256")
        .update(archivo)
        .digest("hex");

    if (checksum !== checksumEsperado) {
        throw new Error("El checksum de la imagen de plantilla no coincide.");
    }

    let plantilla;

    try {
        plantilla = JSON.parse(payload.plantilla_json);
    } catch {
        throw new Error("La plantilla recibida no contiene un JSON válido.");
    }

    if (
        !plantilla ||
        typeof plantilla !== "object" ||
        Array.isArray(plantilla) ||
        !plantilla.ventana ||
        typeof plantilla.ventana !== "object" ||
        Array.isArray(plantilla.ventana) ||
        typeof plantilla.ventana.fondoImagen !== "string" ||
        !plantilla.ventana.fondoImagen
    ) {
        throw new Error("La plantilla no contiene una imagen de fondo válida.");
    }

    const fondoImagen = plantilla.ventana.fondoImagen.replace(/\\/g, "/");

    const esRutaLocal = /^imagenes\/configuracion\/[a-zA-Z0-9._-]+$/.test(
        fondoImagen
    );

    let coincideUrlPublica = false;

    try {
        const urlFondo = new URL(plantilla.ventana.fondoImagen);
        coincideUrlPublica = urlFondo.pathname.endsWith(`/${storageKey}`);
    } catch {
        // También puede recibirse una ruta local desde otro dispositivo.
    }

    if (!esRutaLocal && !coincideUrlPublica) {
        throw new Error("La ruta de imagen de plantilla no coincide con el manifiesto.");
    }

    return {
        ...evento,
        payload_json: {
            ...payload,
            plantilla_json: JSON.stringify({
                ...plantilla,
                ventana: {
                    ...plantilla.ventana,
                    fondoImagen: almacenamiento.obtenerUrlPublica(storageKey)
                }
            })
        }
    };
}

module.exports = {
    prepararEventoImagenPlantilla
};
