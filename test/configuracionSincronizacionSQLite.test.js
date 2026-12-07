
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { randomUUID, createHash } = require("node:crypto");

const dbPath = require.resolve("../src/database");
const dispositivoPath = require.resolve("../src/servicios/sincronizacion/dispositivo");
const configuracionPath = require.resolve("../src/modelos/configuracion");

const rutas = [dbPath, dispositivoPath, configuracionPath];
const cacheAnterior = new Map(
    rutas.map((ruta) => [ruta, require.cache[ruta]])
);

const configuraciones = new Map();
const eventos = [];
const dispositivoId = "11111111-1111-4111-8111-111111111111";

const dbFalso = {
    async withTransaction(trabajo) {
        return trabajo(async (sql, parametros = []) => {
            const consulta = String(sql);

            if (/SELECT[\s\S]+FROM configuracion/i.test(consulta)) {
                const actual = configuraciones.get(parametros[0]);
                return {
                    rows: actual ? [{ ...actual }] : [],
                    rowCount: actual ? 1 : 0
                };
            }

            if (/INSERT INTO configuracion/i.test(consulta)) {
                const [clave, valor, syncId, version] = parametros;
                configuraciones.set(clave, {
                    clave,
                    valor,
                    sync_id: syncId,
                    sync_version: version,
                    sync_deleted_at: null
                });
                return { rows: [], rowCount: 1 };
            }

            if (/UPDATE configuracion/i.test(consulta)) {
                const [valor, version, clave, syncId] = parametros;
                const actual = configuraciones.get(clave);

                assert.ok(actual, `No existe la configuración ${clave}`);
                assert.equal(actual.sync_id, syncId);

                configuraciones.set(clave, {
                    ...actual,
                    valor,
                    sync_version: version,
                    sync_deleted_at: null
                });

                return { rows: [], rowCount: 1 };
            }

            if (/INSERT INTO sync_eventos/i.test(consulta)) {
                eventos.push({
                    evento_id: parametros[0],
                    dispositivo_id: parametros[1],
                    entidad: parametros[2],
                    operacion: parametros[3],
                    sync_id: parametros[4],
                    version_base: parametros[5],
                    version_resultado: parametros[6],
                    payload: JSON.parse(parametros[7])
                });

                return { rows: [], rowCount: 1 };
            }

            throw new Error(`Consulta no contemplada en el test:\n${consulta}`);
        });
    }
};

require.cache[dbPath] = {
    id: dbPath,
    filename: dbPath,
    loaded: true,
    exports: dbFalso
};

require.cache[dispositivoPath] = {
    id: dispositivoPath,
    filename: dispositivoPath,
    loaded: true,
    exports: {
        obtenerIdDispositivo: async () => dispositivoId
    }
};

delete require.cache[configuracionPath];

const Configuracion = require("../src/modelos/configuracion");

test.after(() => {
    for (const [ruta, modulo] of cacheAnterior) {
        if (modulo) require.cache[ruta] = modulo;
        else delete require.cache[ruta];
    }
});

test("las cuatro claves sincronizables generan eventos INSERT", async () => {
    const casos = [
        [
            "apariencia_general_personalizada",
            { colorFondo: "#123456", colorTexto: "#ffffff" }
        ],
        [
            "apariencia_explorador_personalizada",
            { colorPanel: "#041018", colorAcento: "#DBB060" }
        ],
        [
            "textos_generales",
            { titulo: "Museo", subtitulo: "Archivo histórico" }
        ],
        [
            "estilo_visitante",
            { orientacionTotem: "horizontal", tiempoInactividad: 1500 }
        ]
    ];

    for (const [clave, objeto] of casos) {
        const valor = JSON.stringify(objeto);
        await Configuracion.guardar(clave, valor);

        const evento = eventos.at(-1);

        assert.equal(evento.entidad, "configuracion");
        assert.equal(evento.operacion, "INSERT");
        assert.equal(evento.dispositivo_id, dispositivoId);
        assert.equal(evento.version_base, 0);
        assert.equal(evento.version_resultado, 1);
        assert.equal(evento.payload.clave, clave);
        assert.equal(evento.payload.valor, valor);
    }

    assert.equal(eventos.length, 4);
});

test("actualizar una clave conserva su identidad e incrementa la versión", async () => {
    const clave = "textos_generales";
    const anterior = configuraciones.get(clave);

    const valor = JSON.stringify({
        titulo: "Nuevo título"
    });

    await Configuracion.guardar(clave, valor);

    const evento = eventos.at(-1);
    const actualizado = configuraciones.get(clave);

    assert.equal(evento.operacion, "UPDATE");
    assert.equal(evento.sync_id, anterior.sync_id);
    assert.equal(evento.version_base, 1);
    assert.equal(evento.version_resultado, 2);
    assert.equal(actualizado.sync_version, 2);
    assert.equal(evento.payload.valor, valor);
});

test("el fondo del explorador genera manifiesto y staging verificables", async () => {
    const idTemporal = randomUUID();
    const directorioImagenes = path.resolve(
        __dirname,
        "../imagenes/configuracion"
    );
    const archivoOrigen = path.join(
        directorioImagenes,
        `test-${idTemporal}.webp`
    );

    const contenido = Buffer.from(
        "imagen temporal de prueba de sincronizacion"
    );

    let directorioStaging = null;

    try {
        await fs.promises.mkdir(directorioImagenes, {
            recursive: true
        });

        await fs.promises.writeFile(archivoOrigen, contenido);

        const valor = JSON.stringify({
            colorPanel: "#041018",
            fondoImagen: `imagenes/configuracion/${path.basename(archivoOrigen)}`
        });

        await Configuracion.guardar(
            "apariencia_explorador_personalizada",
            valor
        );

        const evento = eventos.at(-1);
        const manifiesto = evento.payload;

        assert.equal(
            manifiesto.checksum_sha256,
            createHash("sha256").update(contenido).digest("hex")
        );
        assert.equal(manifiesto.mime_type, "image/webp");
        assert.match(
            manifiesto.storage_key,
            /^configuracion\/[0-9a-f-]+\/v\d+\.webp$/i
        );

        const partes = manifiesto.storage_key.split("/");
        const syncId = partes[1];
        const nombreArchivo = partes[2];

        directorioStaging = path.resolve(
            __dirname,
            "../database/.sync-pending",
            syncId
        );

        const archivoStaging = path.join(
            directorioStaging,
            nombreArchivo
        );

        const copia = await fs.promises.readFile(archivoStaging);

        assert.deepEqual(copia, contenido);
        assert.equal(
            createHash("sha256").update(copia).digest("hex"),
            manifiesto.checksum_sha256
        );
        assert.equal(manifiesto.valor, valor);
        assert.equal(
            evento.payload.clave,
            "apariencia_explorador_personalizada"
        );
    } finally {
        await fs.promises.unlink(archivoOrigen).catch((error) => {
            if (error.code !== "ENOENT") throw error;
        });

        if (directorioStaging) {
            await fs.promises.rm(directorioStaging, {
                recursive: true,
                force: true
            });
        }
    }
});
