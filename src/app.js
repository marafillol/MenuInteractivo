require("dotenv").config();


// =======================================================
// IMPORTACIÓN DE LIBRERÍAS
// =======================================================



const express = require("express");
const cors = require("cors");
const path = require("path");
const fs = require("fs");
const db = require("./database");
const { esModoLocal, modoServidor } = require("./config/modoServidor");
const {
    obtenerRutaImagenes,
    obtenerRutaDatos
} = require("./config/rutasDatos");
const sincronizacionAdminRoutes = require("./rutas/admin/sincronizacion");
const app = express();

// =======================================================
// CONFIGURACIÓN GENERAL DEL SERVIDOR
// =======================================================

app.use(cors());

app.use(express.json({ limit: '2mb' }));


// =======================================================
// CONFIGURACIÓN DE CARPETAS
// =======================================================
const carpetaUploads = obtenerRutaDatos("public", "uploads");

if (!fs.existsSync(carpetaUploads)) {
    fs.mkdirSync(carpetaUploads, { recursive: true });
}

// Archivos públicos del login

app.use(
    express.static(
        path.join(__dirname,"frontend-admin"),
        {
            index:false
        }
    )
);

app.use("/imagenes", express.static(obtenerRutaImagenes()));
app.use("/imagenes", express.static(path.join(__dirname, "../imagenes")));
// Recursos incluidos con el proyecto para funcionar sin CDN.
app.use("/proveedores/lucide", express.static(path.join(__dirname, "../node_modules/lucide/dist/umd")));
app.use("/proveedores/cropperjs", express.static(path.join(__dirname, "../node_modules/cropperjs/dist")));
app.use("/api/admin/sincronizacion", sincronizacionAdminRoutes);
// RECURSOS PÚBLICOS
app.use(
    express.static(
        path.join(__dirname,"../public")
    )
);


// FRONTEND VISITANTE
app.use(
    "/visita",
    express.static(
        path.join(__dirname,"frontend-visita")
    )
);


// =======================================================
// PÁGINAS PRINCIPALES
// =======================================================

// Login administrador
app.get("/",(req,res)=>{

    res.sendFile(
        path.join(
            __dirname,
            "frontend-admin",
            "index.html"
        )
    );

});

// =======================================================
// PANEL ADMINISTRATIVO PROTEGIDO
// =======================================================

app.get("/panel.html",(req,res)=>{

    res.sendFile(
        path.join(
            __dirname,
            "frontend-admin",
            "panel.html"
        )
    );

});




// =======================================================
// IMPORTACIÓN DE RUTAS ADMIN
// =======================================================

const menuRuta =
require("./rutas/admin/menus");

const plantillaRuta =
require("./rutas/admin/plantillas");

const rutasFichas =
require("./rutas/admin/fichas");

const rutasMultimedia =
require("./rutas/admin/multimedia");

const etiquetasRouter =
require("./rutas/admin/etiquetas");

const fichaEtiquetaRutas =
require("./rutas/admin/fichaEtiquetaRutas");

const relacionFichaRutas =
require("./rutas/admin/relacionFichaRutas");

const dashboardRoutes =
require("./rutas/admin/dashboard");

const usuarioRoutes =
require("./rutas/admin/usuarios");

const configuracionRoutes =
require("./rutas/admin/configuracion");

const aparienciaExploradorRoutes =
require("./rutas/admin/aparienciaExplorador");

const buscarRoutes =
require("./rutas/admin/buscar");

// =======================================================
// IMPORTACIÓN DE RUTAS PÚBLICAS
// =======================================================

const menuPublicoRoutes =
require("./rutas/public/menus");

const fichaPublicaRoutes =
require("./rutas/public/fichas");

const configuracionPublicaRoutes =
require("./rutas/public/configuracion");

const etiquetasPublicasRoutes =
require("./rutas/public/etiquetas");



// Cuando las creemos:
/// const fichaPublicaRoutes = require("./rutas/public/fichas");

// =======================================================
// ENDPOINTS API ADMIN
// =======================================================


if (!esModoLocal) {
    app.use("/api/sync/v1", require("./rutas/sincronizacion"));
}

const authRoutes = require("./rutas/auth");

app.use("/api/auth", authRoutes);

app.use(
    "/api/dashboard",
    dashboardRoutes
);


app.use(
    "/api/menus",
    menuRuta
);

app.use(
    "/api/plantillas",
    plantillaRuta
);

app.use(
    "/api/etiquetas",
    etiquetasRouter
);

app.use(
    "/api/fichas",
    rutasFichas
);

app.use(
    "/api/multimedia",
    rutasMultimedia
);

app.use(
    "/api/buscar",
    buscarRoutes
);

app.use(
    "/api",
    fichaEtiquetaRutas
);

app.use(
    "/api/relacion-ficha",
    relacionFichaRutas
);

app.use(
    "/api/usuarios",
    usuarioRoutes
);

app.use(
    "/api/configuracion",
    configuracionRoutes
);

app.use(
    "/api/configuracion/apariencia-explorador",
    aparienciaExploradorRoutes
);

// =======================================================
// ENDPOINTS API PÚBLICOS
// =======================================================

app.use(
    "/api/public/menus",
    menuPublicoRoutes
);

app.use(
    "/api/public/fichas",
    fichaPublicaRoutes
);

app.use(
    "/api/public/configuracion",
    configuracionPublicaRoutes
);

app.use(
    "/api/public/etiquetas",
    etiquetasPublicasRoutes
);

// Configuración pública mínima para inicializar Supabase Auth en el navegador.
// La clave de servicio nunca se envía al cliente.
app.get("/api/public/auth-config", (req, res) => {
    if (esModoLocal) return res.json({ modo: "local" });
    const { obtenerConfiguracionPublica } = require("./config/supabaseAuth");
    const configuracion = obtenerConfiguracionPublica();
    if (!configuracion) {
        return res.status(503).json({
            error: "Falta configurar la URL o la clave pública de Supabase."
        });
    }
    return res.json(configuracion);
});

app.get("/health", (req, res) => {
    db.get("SELECT 1 AS disponible", [], (error) => {
        if (error) return res.status(503).json({ servidor: false, baseDeDatos: false, modo: modoServidor });
        return res.json({ servidor: true, baseDeDatos: true, modo: modoServidor });
    });
});

// =======================================================
// ESTADO DEL SERVIDOR
// =======================================================

app.get("/api/estado-admin",(req,res)=>{

    res.json({

        servidor:true,

        mensaje:
        "Panel administrativo funcionando"

    });

});


// =======================================================
// CICLO DE VIDA DEL SERVIDOR
// =======================================================

async function iniciarServidor({
    puerto = process.env.PORT || 3000,
    host = "0.0.0.0"
} = {}) {
    let servidor = null;
    let cierrePendiente = null;

    const cachePublica = require("./servicios/cachePublica");
    let clienteSync = null;

    try {
        // Preparar la base de datos antes de aceptar peticiones.
        if (typeof db.preparar === "function") {
            await db.preparar();
            console.log("Conexión inicial con la base de datos preparada");
        }

        // Inicializar esquema únicamente en instalaciones SQLite nuevas.
        if (esModoLocal) {
            const { inicializarEsquemaNuevo } = require(
                "./servicios/sincronizacion/inicializarEsquemaNuevo"
            );

            await inicializarEsquemaNuevo();
        }

        if (esModoLocal) {
            clienteSync = require("./servicios/sincronizacion/cliente");

            const resultadoBootstrap = await clienteSync.completarBootstrapInicial();

            if (resultadoBootstrap.estado === "completado") {
                console.log("[bootstrap] Instalación inicial completada:", resultadoBootstrap);
            } else if (resultadoBootstrap.estado !== "no_necesario") {
                console.log("[bootstrap] Instalación pendiente:", resultadoBootstrap.estado);
            }
        }

        // Preparar los datos públicos.
        await cachePublica.actualizarCachePublica();

        // Iniciar sincronización automática en modo local.
        if (esModoLocal) {
            clienteSync = require("./servicios/sincronizacion/cliente");

            const sincronizacionIniciada =
                clienteSync.iniciarSincronizacionAutomatica();

            if (sincronizacionIniciada) {
                console.log("Sincronización automática iniciada.");
            } else {
                console.log(
                    "Sincronización automática no iniciada: falta configurar SYNC_REMOTE_URL o SYNC_SHARED_SECRET."
                );
            }
        }

        // Actualización periódica de la caché.
        cachePublica.iniciarActualizacionPeriodica();

        // Iniciar Express y esperar a que esté escuchando.
        servidor = await new Promise((resolve, reject) => {
            const instancia = app.listen(puerto, host);

            instancia.once("error", reject);
            instancia.once("listening", () => resolve(instancia));
        });

        const direccion = servidor.address();
        const puertoReal = typeof direccion === "object"
            ? direccion.port
            : puerto;

        console.log(`Servidor iniciado en http://${host}:${puertoReal}`);

        return {
            app,
            servidor,
            puerto: puertoReal,
            url: `http://127.0.0.1:${puertoReal}`,

            cerrar: () => {
                if (cierrePendiente) return cierrePendiente;

                cierrePendiente = (async () => {
                    // Detener tareas periódicas.
                    if (clienteSync) {
                        clienteSync.detenerSincronizacionAutomatica();
                    }

                    cachePublica.detenerActualizacionPeriodica();

                    // Dejar de aceptar conexiones y esperar las activas.
                    if (servidor.listening) {
                        await new Promise((resolve, reject) => {
                            servidor.close(error => {
                                if (error) return reject(error);
                                resolve();
                            });
                        });
                    }

                    // Cerrar la conexión de base de datos cuando corresponda.
                    if (typeof db.cerrar === "function") {
                        await db.cerrar();
                    }

                    console.log("Servidor cerrado correctamente.");
                })();

                return cierrePendiente;
            }
        };

    } catch (error) {
        if (clienteSync) {
            clienteSync.detenerSincronizacionAutomatica();
        }

        cachePublica.detenerActualizacionPeriodica();

        if (servidor?.listening) {
            await new Promise(resolve => servidor.close(() => resolve()));
        }

        if (typeof db.cerrar === "function") {
            await db.cerrar().catch(() => {});
        }

        throw error;
    }
}

// =======================================================
// INICIO TRADICIONAL: npm start
// =======================================================

if (require.main === module) {
    let instanciaServidor = null;

    const cerrarServidor = async () => {
        if (!instanciaServidor) return;

        try {
            await instanciaServidor.cerrar();
            instanciaServidor = null;
        } catch (error) {
            console.error("Error al cerrar el servidor:", error.message);
            process.exitCode = 1;
        }
    };

    process.once("SIGINT", async () => {
        await cerrarServidor();
        process.exit();
    });

    process.once("SIGTERM", async () => {
        await cerrarServidor();
        process.exit();
    });

    iniciarServidor()
        .then(instancia => {
            instanciaServidor = instancia;
        })
        .catch(error => {
            console.error(
                "No se pudo iniciar el servidor:",
                error.code || error.message
            );

            process.exitCode = 1;
        });
}

module.exports = {
    app,
    iniciarServidor
};
