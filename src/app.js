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
const { obtenerRutaImagenes } = require("./config/rutasDatos");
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

const carpetaUploads = path.join(__dirname,"../public/uploads");

if(!fs.existsSync(carpetaUploads)){

    fs.mkdirSync(
        carpetaUploads,
        {recursive:true}
    );

}


// =======================================================
// ARCHIVOS ESTÁTICOS
// =======================================================

// =======================================================
// FRONTEND ADMINISTRATIVO
// =======================================================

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
// INICIO DEL SERVIDOR
// =======================================================


const PORT = process.env.PORT || 3000;


async function iniciarServidor() {
    const db = require("./database");

    try {
        if (typeof db.preparar === "function") {
            await db.preparar();

            console.log(
                "Conexión inicial con la base de datos preparada"
            );
        }
        // Preparar el esquema de sincronización únicamente
        // cuando se trate de una instalación SQLite nueva.
        if (esModoLocal) {
            const { inicializarEsquemaNuevo } = require(
                "./servicios/sincronizacion/inicializarEsquemaNuevo"
            );

            await inicializarEsquemaNuevo();
        }

        // La caché pública se utiliza en ambos modos.
        // Preparar los datos antes de aceptar peticiones.
        const cachePublica = require("./servicios/cachePublica");

        await cachePublica.actualizarCachePublica();

        // Iniciar la sincronización automática únicamente en modo local.
        if (esModoLocal) {
            const clienteSync = require("./servicios/sincronizacion/cliente");
            const sincronizacionIniciada = clienteSync.iniciarSincronizacionAutomatica();

            if (sincronizacionIniciada) {
                console.log("Sincronización automática iniciada.");
            } else {
                console.log(
                    "Sincronización automática no iniciada: falta configurar SYNC_REMOTE_URL o SYNC_SHARED_SECRET."
                );
            }
        }

        // Renovar los datos en segundo plano.
        cachePublica.iniciarActualizacionPeriodica();

    } catch (error) {
        console.error(
            "No se pudo preparar la caché pública:",
            error.code || error.message
        );

        // No iniciar con la caché vacía: evita respuestas públicas incompletas.
        process.exitCode = 1;
        return;
    }

    app.listen(PORT, "0.0.0.0", () => {
        console.log(`Servidor iniciado en puerto ${PORT}`);
    });
}

iniciarServidor();
