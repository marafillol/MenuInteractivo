
const test = require("node:test");
const assert = require("node:assert/strict");
const { createHash } = require("node:crypto");

const {
    prepararEventoImagenPlantilla
} = require("../src/servicios/sincronizacion/imagenPlantilla");

const bytesImagen = Buffer.from("imagen-de-prueba");

const checksum = createHash("sha256")
    .update(bytesImagen)
    .digest("hex");

const storageKey = "configuracion/123e4567-e89b-42d3-a456-426614174000/v1.png";

function crearEvento(opciones = {}) {
    return {
        entidad: "plantilla",
        operacion: "UPDATE",
        payload_json: {
            storage_key: storageKey,
            checksum_sha256: checksum,
            mime_type: "image/png",
            plantilla_json: JSON.stringify({
                ventana: {
                    fondoImagen: "imagenes/configuracion/fondo.png"
                }
            }),
            ...opciones
        }
    };
}

function crearAlmacenamiento(opciones = {}) {
    return {
        descargarArchivoSincronizado: async () =>
            opciones.archivo ?? bytesImagen,

        obtenerUrlPublica: (key) =>
            `https://storage.example/${key}`
    };
}

test("prepara correctamente la imagen de fondo de una plantilla", async () => {
    const evento = crearEvento();

    const resultado = await prepararEventoImagenPlantilla(
        evento,
        crearAlmacenamiento()
    );

    const plantilla = JSON.parse(
        resultado.payload_json.plantilla_json
    );

    assert.equal(
        plantilla.ventana.fondoImagen,
        `https://storage.example/${storageKey}`
    );

    assert.equal(
        resultado.payload_json.storage_key,
        storageKey
    );
});

test("rechaza un checksum incorrecto", async () => {
    const evento = crearEvento({
        checksum_sha256: "a".repeat(64)
    });

    await assert.rejects(
        prepararEventoImagenPlantilla(
            evento,
            crearAlmacenamiento()
        ),
        /checksum/
    );
});

test("rechaza un MIME que no coincide con la extensión", async () => {
    const evento = crearEvento({
        mime_type: "image/jpeg"
    });

    await assert.rejects(
        prepararEventoImagenPlantilla(
            evento,
            crearAlmacenamiento()
        ),
        /manifiesto/
    );
});

test("rechaza una clave de almacenamiento inválida", async () => {
    const evento = crearEvento({
        storage_key: "multimedia/imagen.png"
    });

    await assert.rejects(
        prepararEventoImagenPlantilla(
            evento,
            crearAlmacenamiento()
        ),
        /manifiesto/
    );
});

test("rechaza una ruta de imagen que no coincide con el manifiesto", async () => {
    const evento = crearEvento({
        plantilla_json: JSON.stringify({
            ventana: {
                fondoImagen: "https://storage.example/configuracion/otro-id/v1.png"
            }
        })
    });

    await assert.rejects(
        prepararEventoImagenPlantilla(
            evento,
            crearAlmacenamiento()
        ),
        /no coincide/
    );
});

test("rechaza un JSON de plantilla inválido", async () => {
    const evento = crearEvento({
        plantilla_json: "{json incorrecto"
    });

    await assert.rejects(
        prepararEventoImagenPlantilla(
            evento,
            crearAlmacenamiento()
        ),
        /JSON válido/
    );
});

test("no modifica eventos DELETE", async () => {
    const evento = {
        entidad: "plantilla",
        operacion: "DELETE",
        payload_json: {}
    };

    const resultado = await prepararEventoImagenPlantilla(
        evento,
        crearAlmacenamiento()
    );

    assert.equal(resultado, evento);
});

test("no modifica eventos de plantilla sin manifiesto de imagen", async () => {
    const evento = {
        entidad: "plantilla",
        operacion: "UPDATE",
        payload_json: {
            plantilla_json: JSON.stringify({
                ventana: {}
            })
        }
    };

    const resultado = await prepararEventoImagenPlantilla(
        evento,
        crearAlmacenamiento()
    );

    assert.equal(resultado, evento);
});
