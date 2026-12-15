
const { app, BrowserWindow, dialog } = require("electron");
const path = require("node:path");
const fs = require("node:fs");
const crypto = require("node:crypto");

// =======================================================
// CONFIGURACIÓN
// =======================================================

app.setName("MenuInteractivo");

const PUERTO_LOCAL = 3210;

let servidorAplicacion = null;
let ventanaPrincipal = null;
let cierreCompleto = false;
let cierreEnCurso = false;

// Evita abrir dos instancias simultáneas.
const bloqueoInstancia = app.requestSingleInstanceLock();

if (!bloqueoInstancia) {
    app.quit();
} else {

    app.on("second-instance", () => {
        if (ventanaPrincipal) {
            if (ventanaPrincipal.isMinimized()) {
                ventanaPrincipal.restore();
            }

            ventanaPrincipal.focus();
        }
    });

    // ===================================================
    // PREPARACIÓN DE DATOS LOCALES
    // ===================================================

    function prepararEntornoLocal() {
        const raizDatos = app.getPath("userData");

        // Cargar únicamente la configuración de sincronización externa.
        // El archivo queda fuera de la carpeta de instalación.
        const rutaConfiguracion = path.join(raizDatos, ".env");

        if (fs.existsSync(rutaConfiguracion)) {
            const configuracion = require("dotenv").parse(
                fs.readFileSync(rutaConfiguracion, "utf8")
            );

            if (configuracion.SYNC_REMOTE_URL) {
                process.env.SYNC_REMOTE_URL = configuracion.SYNC_REMOTE_URL.trim();
            }

            if (configuracion.SYNC_SHARED_SECRET) {
                process.env.SYNC_SHARED_SECRET = configuracion.SYNC_SHARED_SECRET.trim();
            }

            if (configuracion.SUPABASE_URL) {
                process.env.SUPABASE_URL = configuracion.SUPABASE_URL.trim();
            }

            if (configuracion.SUPABASE_PUBLISHABLE_KEY) {
                process.env.SUPABASE_PUBLISHABLE_KEY = configuracion.SUPABASE_PUBLISHABLE_KEY.trim();
            }
        }


        const directorios = [
            path.join(raizDatos, "database"),
            path.join(raizDatos, "database", ".sync-pending"),
            path.join(raizDatos, "imagenes"),
            path.join(raizDatos, "public", "uploads")
        ];

        for (const directorio of directorios) {
            fs.mkdirSync(directorio, { recursive: true });
        }

        const rutaSecreto = path.join(
            raizDatos,
            "local-auth-secret"
        );

        let secreto;

        if (fs.existsSync(rutaSecreto)) {
            secreto = fs.readFileSync(rutaSecreto, "utf8").trim();

            if (secreto.length < 32) {
                throw new Error(
                    "El secreto de autenticación local existente no es válido."
                );
            }
        } else {
            secreto = crypto.randomBytes(48).toString("hex");

            fs.writeFileSync(
                rutaSecreto,
                secreto,
                { encoding: "utf8", flag: "wx" }
            );
        }

        // Estas variables se establecen ANTES de importar
        // el servidor y su configuración.

        process.env.MODO_SERVIDOR = "local";
        process.env.LOCAL_AUTH_SECRET = secreto;
        process.env.SYNC_DATA_ROOT = raizDatos;
    }

    // ===================================================
    // VENTANA PRINCIPAL
    // ===================================================

    async function crearVentana() {
        ventanaPrincipal = new BrowserWindow({
            width: 1440,
            height: 900,
            minWidth: 1000,
            minHeight: 650,
            show: false,
            autoHideMenuBar: true,
            backgroundColor: "#041018",

            webPreferences: {
                nodeIntegration: false,
                contextIsolation: true,
                sandbox: true
            }
        });

        ventanaPrincipal.once("ready-to-show", () => {
            ventanaPrincipal.show();
        });

        ventanaPrincipal.on("closed", () => {
            ventanaPrincipal = null;
        });

        await ventanaPrincipal.loadFile(
            path.join(__dirname, "index.html"),
            {
                query: {
                    admin: servidorAplicacion.url,
                    visita: `${servidorAplicacion.url}/visita/?totem=1`
                }
            }
        );
    }

    // ===================================================
    // INICIO DE LA APLICACIÓN
    // ===================================================

    async function iniciarAplicacion() {
        prepararEntornoLocal();

        // Se importa después de configurar el entorno.
        const { iniciarServidor } = require("../src/app");

        servidorAplicacion = await iniciarServidor({
            puerto: PUERTO_LOCAL,
            host: "127.0.0.1"
        });

        console.log("Servidor local preparado.");
        console.log("URL:", servidorAplicacion.url);

        await crearVentana();
    }

    // ===================================================
    // CIERRE ORDENADO
    // ===================================================

    app.on("before-quit", (evento) => {
        if (cierreCompleto) return;

        evento.preventDefault();

        if (cierreEnCurso) return;

        cierreEnCurso = true;

        (async () => {
            try {
                if (servidorAplicacion) {
                    await servidorAplicacion.cerrar();
                    servidorAplicacion = null;
                }
            } catch (error) {
                dialog.showErrorBox(
                    "Error al cerrar MenuInteractivo",
                    error.message
                );
            } finally {
                cierreCompleto = true;
                app.quit();
            }
        })();
    });

    app.on("window-all-closed", () => {
        app.quit();
    });

    app.whenReady()
        .then(iniciarAplicacion)
        .catch((error) => {
            console.error(
                "No se pudo iniciar MenuInteractivo:",
                error
            );

            dialog.showErrorBox(
                "No se pudo iniciar MenuInteractivo",
                error.message || "Ocurrió un error inesperado."
            );

            app.quit();
        });
}
