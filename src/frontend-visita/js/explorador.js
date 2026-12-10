// =======================================================
// EXPLORADOR
// Museo Malvinas
// Veteranos de Malvinas
//
// Carga las fichas desde la API pública, las muestra,
// permite buscar/filtrar y abre historiaCompleta.js.
// =======================================================

// =======================================================
// ESTADO
// =======================================================

let fichasExplorador = [];
let menusExplorador = [];
let etiquetasExplorador = [];
let menuActivoExplorador = null;
let solicitudIndice = 0;

// =======================================================
// ADAPTACIÓN RESPONSIVE DE COLUMNAS
// =======================================================

let observadorColumnasFichas = null;
let contenedorObservadoColumnasFichas = null;

// =======================================================
// TEXTOS DEL EXPLORADOR
// =======================================================

let textosGeneralesExplorador = {};

async function cargarTextosGeneralesExplorador() {
    try {
        const respuesta = await fetch(
            "/api/public/configuracion/textos-generales",
            { cache: "no-store" }
        );

        if (!respuesta.ok) {
            throw new Error(`HTTP ${respuesta.status}`);
        }

        const textos = await respuesta.json();

        if (
            !textos ||
            typeof textos !== "object" ||
            Array.isArray(textos)
        ) {
            throw new Error("La API devolvió textos inválidos.");
        }

        textosGeneralesExplorador = textos;

    } catch (error) {
        console.error(
            "[explorador] No se pudieron cargar los textos generales:",
            error
        );
    }
}

// =======================================================
// APARIENCIA DE LA VENTANA DEL EXPLORADOR
// =======================================================

let aparienciaVentanaGeneral = null;
let solicitudAparienciaVentana = 0;

const obtenerAparienciaVentanaGeneral = async () => {
    if (aparienciaVentanaGeneral) {
        return aparienciaVentanaGeneral;
    }

    const respuesta = await fetch(
        "/api/public/configuracion/apariencia-explorador"
    );

    const resultado = await respuesta.json();

    if (!respuesta.ok) {
        throw new Error(
            resultado.error || "No se pudo obtener la apariencia general."
        );
    }

    aparienciaVentanaGeneral = resultado;

    return resultado;
};

function aplicarEstilosVentanaExplorador(apariencia, personalizada) {
    const pantalla = document.querySelector(".pantalla-veteranos");

    if (!pantalla) return;

    const propiedades = [
        "--ventana-color-panel",
        "--ventana-color-texto",
        "--ventana-color-acento",
        "--ventana-fondo-imagen"
    ];

    propiedades.forEach(propiedad => {
        pantalla.style.removeProperty(propiedad);
    });

    pantalla.classList.remove("apariencia-ventana-personalizada");

    if (!personalizada || !apariencia) {
        return;
    }

    const colorValido = color =>
        typeof color === "string" &&
        /^#[0-9a-fA-F]{6}$/.test(color);


    if (colorValido(apariencia.colorPanel)) {
        pantalla.style.setProperty(
            "--ventana-color-panel",
            apariencia.colorPanel
        );
    }

    if (colorValido(apariencia.colorTexto)) {
        pantalla.style.setProperty(
            "--ventana-color-texto",
            apariencia.colorTexto
        );
    }

    if (colorValido(apariencia.colorAcento)) {
        pantalla.style.setProperty(
            "--ventana-color-acento",
            apariencia.colorAcento
        );
    }

    if (
        typeof apariencia.fondoImagen === "string" &&
        apariencia.fondoImagen.trim() !== ""
    ) {
        const fondo = apariencia.fondoImagen.trim();

        const urlValida =
            /^https?:\/\/[^\s"'<>]+$/i.test(fondo) ||
            /^\/?imagenes\/configuracion\/[a-zA-Z0-9._-]+$/.test(fondo);

        if (urlValida) {
            const rutaFondo = /^https?:\/\//i.test(fondo)
                ? fondo
                : `/${fondo.replace(/^\/+/, "")}`;

            pantalla.style.setProperty(
                "--ventana-fondo-imagen",
                `url(${JSON.stringify(rutaFondo)})`
            );
        }
    }

    pantalla.classList.add("apariencia-ventana-personalizada");
}

async function aplicarAparienciaVentanaMenu(menu = null) {
    const solicitudActual = ++solicitudAparienciaVentana;

    try {
        let apariencia;
        let personalizada = false;

        const heredaVentanaExplorador =
            menu?.plantilla?.usarAparienciaGeneralExplorador ??
            menu?.plantilla?.usarAparienciaGeneral ??
            true;

        if (menu && !heredaVentanaExplorador) {
            const propiaPlantilla = menu.plantilla?.ventana;

            if (propiaPlantilla) {
                apariencia = propiaPlantilla;
                personalizada = true;
            } else {
                apariencia = await obtenerAparienciaVentanaGeneral();
                personalizada = apariencia.personalizada === true;
            }
        } else {
            apariencia = await obtenerAparienciaVentanaGeneral();
            personalizada = apariencia.personalizada === true;
        }

        if (solicitudActual !== solicitudAparienciaVentana) {
            return;
        }

        aplicarEstilosVentanaExplorador(
            apariencia,
            personalizada
        );
    } catch (error) {
        console.error(
            "No se pudo aplicar la apariencia de la ventana:",
            error
        );
    }
}

// =======================================================
// ACTUALIZACIÓN AUTOMÁTICA DE FICHAS
// =======================================================

const INTERVALO_ACTUALIZACION_FICHAS = 15000;

let temporizadorActualizacionFichas = null;
let actualizacionFichasEnCurso = false;
let etiquetaActivaExplorador = null;

// Cuántas tarjetas entran en la primera pantalla. Sus fotos se cargan
// al instante (eager) y la vista espera a que estén listas; el resto
// queda en "lazy" para no bajar cientos de imágenes de golpe.
const FICHAS_PRIMERA_PANTALLA = 12;

// =======================================================
// APARIENCIA DEL MENÚ GENERAL
// =======================================================

const APARIENCIA_GENERAL_PREDETERMINADA = {
    colorFondo: "#041018",
    colorBorde: "#C5A46D",
    colorTexto: "#EEE9DC",
    forma: "rectangular",
    columnas: 0
};

let aparienciaGeneralExplorador = {
    ...APARIENCIA_GENERAL_PREDETERMINADA
};

let aparienciaGeneralPersonalizada = false;



// =======================================================
// PRECARGA DE EXPEDIENTES COMPLETOS
// =======================================================

const PRIMERAS_FICHAS_A_PRECARGAR = 2;
const MAX_PRECARGAS_SIMULTANEAS = 2;

let observadorPrecargaFichas = null;

const fichasEnColaPrecarga = [];
const fichasSolicitadasPrecarga = new Set();

let precargasActivas = 0;

function solicitarPrecargaFicha(idFicha) {
    if (
        idFicha === undefined ||
        idFicha === null ||
        idFicha === ""
    ) {
        return;
    }

    const id = String(idFicha);

    if (
        fichasSolicitadasPrecarga.has(id) ||
        typeof window.historiaCompleta?.precargar !== "function"
    ) {
        return;
    }

    fichasSolicitadasPrecarga.add(id);
    fichasEnColaPrecarga.push(id);

    procesarColaPrecargaFichas();
}

function procesarColaPrecargaFichas() {
    while (
        precargasActivas < MAX_PRECARGAS_SIMULTANEAS &&
        fichasEnColaPrecarga.length > 0
    ) {
        const id = fichasEnColaPrecarga.shift();

        precargasActivas++;

        console.log(
            "[PRECARGA] Preparando expediente:",
            id
        );

        Promise.resolve()
            .then(() => window.historiaCompleta.precargar(id))
            .catch(error => {
                console.warn(
                    "[PRECARGA] Error preparando expediente:",
                    id,
                    error
                );

                fichasSolicitadasPrecarga.delete(id);
            })
            .finally(() => {
                precargasActivas--;
                fichasSolicitadasPrecarga.delete(id);
                procesarColaPrecargaFichas();
            });
    }
}

function prepararPrecargaDeTarjetas(contenedor) {
    if (observadorPrecargaFichas) {
        observadorPrecargaFichas.disconnect();
        observadorPrecargaFichas = null;
    }

    const tarjetas = [
        ...contenedor.querySelectorAll(".tarjetaFicha")
    ];

    if (!tarjetas.length) {
        return;
    }

    // Preparar primero las cuatro primeras fichas.
    tarjetas
        .slice(0, PRIMERAS_FICHAS_A_PRECARGAR)
        .forEach(tarjeta => {
            solicitarPrecargaFicha(tarjeta.dataset.id);
        });

    // Preparar las siguientes cuando se acerquen a la pantalla.
    if (!("IntersectionObserver" in window)) {
        return;
    }

    observadorPrecargaFichas = new IntersectionObserver(
        entradas => {
            entradas.forEach(entrada => {
                if (!entrada.isIntersecting) {
                    return;
                }

                const tarjeta = entrada.target;

                observadorPrecargaFichas.unobserve(tarjeta);

                solicitarPrecargaFicha(tarjeta.dataset.id);
            });
        },
        {
            rootMargin: "300px 0px",
            threshold: 0
        }
    );

    tarjetas
        .slice(PRIMERAS_FICHAS_A_PRECARGAR)
        .forEach(tarjeta => {
            observadorPrecargaFichas.observe(tarjeta);
        });
}
// =======================================================
// MOSTRAR EXPLORADOR
// =======================================================

async function mostrarExplorador() {

    const app = document.getElementById("app");

    if (!app) {
        console.error("[explorador] No existe #app");
        return;
    }

    try {

        const respuesta =
            await fetch("html/explorador.html");

        if (!respuesta.ok) {
            throw new Error(
                `No se pudo cargar explorador.html (${respuesta.status})`
            );
        }

        const html =
            await respuesta.text();

        // Cargar directamente la vista
        app.innerHTML = html;

        // Inicializar
        await inicializarExplorador();

    }
    catch (error) {

        console.error(
            "[explorador] Error cargando la vista:",
            error
        );

        app.innerHTML = `
            <section class="error-vista">
                <h2>No se pudo cargar el explorador</h2>
                <p>Intente nuevamente.</p>
            </section>
        `;
    }
}

window.mostrarExplorador = mostrarExplorador;

// =======================================================
// INICIALIZAR EXPLORADOR
// =======================================================

async function inicializarExplorador() {



    await cargarFichasExplorador();

    const btnIndice =
        document.getElementById("btnIndice");

    const btnBuscar =
        document.getElementById("btnBuscar");

    const panelIndice =
        document.getElementById("panelIndice");

    const panelBusqueda =
        document.getElementById("panelBusqueda");

    const cerrarIndice =
        document.getElementById("cerrarIndice");

    const cerrarBusqueda =
        document.getElementById("cerrarBusqueda");

    const buscador =
        document.getElementById("buscador");

    const ejecutarBusqueda =
        document.getElementById("ejecutarBusqueda");

    const limpiarBusqueda =
        document.getElementById("limpiarBusqueda");

    const teclado =
        document.getElementById("tecladoVirtual");

    // ===================================================
    // ÍNDICE
    // ===================================================

    btnIndice?.addEventListener("click", evento => {

        evento.stopPropagation();

        cerrarPaneles();

        panelIndice?.classList.add("activo");
        panelIndice?.setAttribute(
            "aria-hidden",
            "false"
        );

        renderizarIndice();

    });

    // ===================================================
    // BUSCAR
    // ===================================================

    btnBuscar?.addEventListener("click", evento => {

        evento.stopPropagation();

        cerrarPaneles();

        panelBusqueda?.classList.add("activo");
        panelBusqueda?.setAttribute(
            "aria-hidden",
            "false"
        );

    });

    // ===================================================
    // CERRAR ÍNDICE
    // ===================================================

    cerrarIndice?.addEventListener("click", evento => {

        evento.stopPropagation();

        panelIndice?.classList.remove("activo");
        panelIndice?.setAttribute(
            "aria-hidden",
            "true"
        );

    });

    // ===================================================
    // CERRAR BÚSQUEDA
    // ===================================================

    cerrarBusqueda?.addEventListener("click", evento => {

        evento.stopPropagation();

        if (buscador) {
            buscador.value = "";
        }

        mostrarTodasLasFichas();
        cerrarPaneles();

    });

    // ===================================================
    // LIMPIAR BÚSQUEDA
    // ===================================================

    limpiarBusqueda?.addEventListener("click", evento => {

        evento.stopPropagation();

        if (!buscador) {
            return;
        }

        buscador.value = "";

        mostrarTodasLasFichas();



    });

    // ===================================================
    // BUSCADOR
    // ===================================================

    buscador?.addEventListener("input", () => {

        filtrarFichasExplorador(
            buscador.value
        );

    });

    // ===================================================
    // EJECUTAR BÚSQUEDA
    // ===================================================

    ejecutarBusqueda?.addEventListener("click", evento => {

        evento.stopPropagation();

        if (!buscador) {
            return;
        }

        filtrarFichasExplorador(
            buscador.value
        );

        panelBusqueda?.classList.remove("activo");
        panelBusqueda?.setAttribute(
            "aria-hidden",
            "true"
        );

    });

    // ===================================================
    // TECLADO VIRTUAL
    // ===================================================

    if (teclado) {

        const teclas =
            teclado.querySelectorAll(
                "button[data-tecla]"
            );

        teclas.forEach(tecla => {

            tecla.addEventListener("click", evento => {

                evento.stopPropagation();

                if (!buscador) {
                    return;
                }

                const valor =
                    tecla.dataset.tecla;

                if (!valor) {
                    return;
                }

                if (valor === "borrar") {

                    buscador.value =
                        buscador.value.slice(0, -1);

                }
                else if (valor === "espacio") {

                    buscador.value += " ";

                }
                else if (valor === "limpiar") {

                    buscador.value = "";

                }
                else {

                    buscador.value += valor;

                }

                buscador.dispatchEvent(
                    new Event("input", {
                        bubbles: true
                    })
                );

            });

        });

    }

    // ===================================================
    // EVENTOS GLOBALES
    // ===================================================

    document.addEventListener(
        "keydown",
        manejarEscape
    );

    document.addEventListener(
        "click",
        manejarClickExterior
    );

    // ===================================================
    // ESTADO INICIAL
    // ===================================================

    renderizarIndice();

    // Evitar duplicar temporizadores al reinicializar la vista.
    if (temporizadorActualizacionFichas !== null) {
        clearInterval(temporizadorActualizacionFichas);
    }

    temporizadorActualizacionFichas = setInterval(
        actualizarFichasExplorador,
        INTERVALO_ACTUALIZACION_FICHAS
    );



}

// =======================================================
// CARGAR FICHAS DESDE LA BASE DE DATOS
// =======================================================

async function cargarFichasExplorador() {

    const inicioCarga = performance.now();

    console.log("[RENDIMIENTO] Comienza cargarFichasExplorador");
    const contenedor =
        document.getElementById(
            "contenedorFichas"
        );

    try {

        // Las tres consultas se hacen EN PARALELO. Antes iban una
        // detrás de otra y los tiempos del servidor se sumaban.
        const inicioConsultas = performance.now();

        const [
            respuestaFichas,
            respuestaMenus,
            respuestaEtiquetas
        ] = await Promise.all([
            fetch("/api/public/fichas", { cache: "no-store" }),
            fetch("/api/public/menus", { cache: "no-store" }),
            fetch("/api/public/etiquetas", { cache: "no-store" }),
            cargarTextosGeneralesExplorador()
        ]);

        console.log(
            `[RENDIMIENTO] Respuestas HTTP recibidas: ${
                Math.round(performance.now() - inicioConsultas)
            } ms`
        );

        if (!respuestaFichas.ok) {
            throw new Error(
                `Error fichas HTTP ${respuestaFichas.status}`
            );
        }

        if (!respuestaMenus.ok) {
            throw new Error(
                `Error menús HTTP ${respuestaMenus.status}`
            );
        }

        if (!respuestaEtiquetas.ok) {
            throw new Error(
                `Error etiquetas HTTP ${respuestaEtiquetas.status}`
            );
        }

        const [
            datosFichas,
            datosMenus,
            datosEtiquetas
        ] = await Promise.all([
            respuestaFichas.json(),
            respuestaMenus.json(),
            respuestaEtiquetas.json()
        ]);

        console.log(
            `[RENDIMIENTO] JSON procesado: ${
                Math.round(performance.now() - inicioConsultas)
            } ms desde el comienzo de las consultas`
        );

        if (!Array.isArray(datosFichas)) {
            throw new Error("La API no devolvió un array de fichas.");
        }

        console.log(
            `[RENDIMIENTO] Cantidad de fichas: ${datosFichas.length}`
        );

        if (!Array.isArray(datosMenus)) {
            throw new Error(
                "La API no devolvió un array de menús."
            );
        }

        if (!Array.isArray(datosEtiquetas)) {
            throw new Error(
                "La API no devolvió un array de etiquetas."
            );
        }


        fichasExplorador =
            datosFichas.map(normalizarFicha);

        menusExplorador = datosMenus.map(menu => {
            let plantilla = null;

            try {
                plantilla = menu.plantilla_json
                    ? (
                        typeof menu.plantilla_json === "string"
                            ? JSON.parse(menu.plantilla_json)
                            : menu.plantilla_json
                    )
                    : null;
            } catch (error) {
                console.error(
                    "[explorador] Error leyendo la plantilla del menú:",
                    menu.id_menu,
                    error
                );
            }

            return {
                ...menu,
                plantilla
            };
        });

        etiquetasExplorador = datosEtiquetas;
        console.log(
            `[RENDIMIENTO] Datos normalizados: ${
                Math.round(performance.now() - inicioCarga)
            } ms desde el comienzo de la carga`
        );

        mostrarTodasLasFichas();
        renderizarIndice();
        actualizarMensajeCentral();
        // La apariencia se carga en segundo plano.
        // Si falla, se conserva el diseño original.
        cargarAparienciaGeneralExplorador();

    }
    catch (error) {

        console.error(
            "[explorador] Error cargando datos:",
            error
        );

        if (contenedor) {

            contenedor.innerHTML = `
                <div class="estado-explorador">
                    <strong>
                        No se pudo consultar el archivo
                    </strong>
                    <span>
                        Verifique la conexión con el servidor.
                    </span>
                </div>
            `;

        }

    }

}
function obtenerTextosActivosExplorador() {
    if (menuActivoExplorador === null) {
        return textosGeneralesExplorador;
    }

    const menu = menusExplorador.find(
        elemento =>
            Number(elemento.id_menu) ===
            Number(menuActivoExplorador)
    );

    const plantilla = menu?.plantilla;

    const heredaTextosGenerales =
        plantilla?.usarTextosGenerales ??
        plantilla?.usarAparienciaGeneral ??
        true;

    if (!plantilla || heredaTextosGenerales) {
        return textosGeneralesExplorador;
    }

    return {
        ...textosGeneralesExplorador,
        ...(plantilla.textos || {})
    };
}


// =======================================================
// ACTUALIZAR TEXTOS DEL ENCABEZADO
// =======================================================

function actualizarTextosEncabezadoExplorador() {
    const textos = obtenerTextosActivosExplorador();

    const elementos = {
        textoEncabezadoSuperior: textos.encabezadoSuperior,
        textoTituloPrincipal: textos.tituloPrincipal,
        textoSubtitulo: textos.subtitulo,
        textoBotonIndice: textos.botonIndice,
        textoBotonBuscar: textos.botonBuscar,
        textoEtiquetaIndice: textos.etiquetaIndice,
        textoTituloIndice: textos.tituloIndice,
        textoTituloBuscador: textos.tituloBuscador,
        textoEtiquetaBuscador: textos.etiquetaBuscador
    };

    Object.entries(elementos).forEach(([id, valor]) => {
        const elemento = document.getElementById(id);

        if (elemento && typeof valor === "string") {
            elemento.textContent = valor;
        }
    });

    const campoBusqueda = document.getElementById("buscador");

    if (
        campoBusqueda &&
        typeof textos.placeholderBuscador === "string"
    ) {
        campoBusqueda.placeholder = textos.placeholderBuscador;
    }
}

// =======================================================
// ACTUALIZAR FICHAS SIN PERDER EL FILTRO ACTIVO
// =======================================================

async function actualizarFichasExplorador() {
    if (
        actualizacionFichasEnCurso ||
        !document.getElementById("contenedorFichas")
    ) {
        return;
    }

    actualizacionFichasEnCurso = true;

    try {
        const respuesta = await fetch("/api/public/fichas", {
            cache: "no-store"
        });

        if (!respuesta.ok) {
            throw new Error(`HTTP ${respuesta.status}`);
        }

        const datos = await respuesta.json();

        if (!Array.isArray(datos)) {
            throw new Error("La API no devolvió un array de fichas.");
        }

        const fichasActualizadas = datos.map(normalizarFicha);

        const firmaAnterior = JSON.stringify(fichasExplorador);
        const firmaNueva = JSON.stringify(fichasActualizadas);

        if (firmaAnterior === firmaNueva) {
            return;
        }

        fichasExplorador = fichasActualizadas;

        console.log(
            "[explorador] Se detectaron cambios en las fichas."
        );

        if (etiquetaActivaExplorador !== null) {
            await mostrarFichasPorEtiqueta(etiquetaActivaExplorador);
        } else {
            const buscador = document.getElementById("buscador");
            const termino = buscador?.value || "";

            if (termino.trim()) {
                filtrarFichasExplorador(termino);
            } else {
                mostrarTodasLasFichas();
            }
        }

        actualizarMensajeCentral();

    } catch (error) {
        console.warn(
            "[explorador] No se pudieron actualizar las fichas:",
            error
        );
    } finally {
        actualizacionFichasEnCurso = false;
    }
}


// =======================================================
// CARGAR APARIENCIA DEL MENÚ GENERAL
// =======================================================

async function cargarAparienciaGeneralExplorador() {
    try {
        const respuesta = await fetch(
            "/api/public/configuracion/apariencia-general",
            { cache: "no-store" }
        );

        if (!respuesta.ok) {
            throw new Error(`HTTP ${respuesta.status}`);
        }

        const recibida = await respuesta.json();
        aparienciaGeneralPersonalizada =
            recibida.personalizada === true;

        const colorValido = color =>
            /^#[0-9a-fA-F]{6}$/.test(color || "");

        const formasPermitidas = [
            "rectangular",
            "cuadrada",
            "redondeada"
        ];

        aparienciaGeneralExplorador = {
            colorFondo: colorValido(recibida.colorFondo)
                ? recibida.colorFondo
                : APARIENCIA_GENERAL_PREDETERMINADA.colorFondo,

            colorBorde: colorValido(recibida.colorBorde)
                ? recibida.colorBorde
                : APARIENCIA_GENERAL_PREDETERMINADA.colorBorde,

            colorTexto: colorValido(recibida.colorTexto)
                ? recibida.colorTexto
                : APARIENCIA_GENERAL_PREDETERMINADA.colorTexto,

            forma: formasPermitidas.includes(recibida.forma)
                ? recibida.forma
                : APARIENCIA_GENERAL_PREDETERMINADA.forma,

            columnas: Number.isInteger(recibida.columnas) &&
                recibida.columnas >= 0 &&
                recibida.columnas <= 6
                ? recibida.columnas
                : APARIENCIA_GENERAL_PREDETERMINADA.columnas
        };

        // Si seguimos en TODOS, actualizar las tarjetas visibles.
        if (menuActivoExplorador === null) {
            const buscador = document.getElementById("buscador");
            const termino = buscador?.value || "";

            if (etiquetaActivaExplorador !== null) {
                await mostrarFichasPorEtiqueta(
                    etiquetaActivaExplorador
                );
            } else if (termino.trim()) {
                filtrarFichasExplorador(termino);
            } else {
                mostrarTodasLasFichas();
            }
        }

    } catch (error) {
        console.warn(
            "[explorador] No se pudo cargar la apariencia general. Se utilizará la original.",
            error
        );
    }
}


// =======================================================
// APLICAR APARIENCIA DEL MENÚ GENERAL
// =======================================================

function aplicarAparienciaGeneralAlContenedor(contenedor) {
    const apariencia = aparienciaGeneralExplorador;

    contenedor.classList.add("con-apariencia-general");
    contenedor.dataset.aparienciaGeneralPersonalizada =
        String(aparienciaGeneralPersonalizada);

    contenedor.style.setProperty(
        "--apariencia-general-color-fondo",
        apariencia.colorFondo
    );

    document.documentElement.style.setProperty(
        "--apariencia-general-color-fondo",
        apariencia.colorFondo
    );

    document.documentElement.style.setProperty(
        "--apariencia-general-color-borde",
        apariencia.colorBorde
    );

    document.documentElement.style.setProperty(
        "--apariencia-general-color-texto",
        apariencia.colorTexto
    );

    contenedor.style.setProperty(
        "--apariencia-general-color-borde",
        apariencia.colorBorde
    );

    contenedor.style.setProperty(
        "--apariencia-general-color-texto",
        apariencia.colorTexto
    );

    contenedor.style.setProperty(
        "--apariencia-general-columnas",
        apariencia.columnas === 0
            ? "auto-fill"
            : String(apariencia.columnas)
    );

    contenedor.dataset.formaAparienciaGeneral =
        apariencia.forma;

    contenedor.dataset.columnasAparienciaGeneral =
        String(apariencia.columnas);
}


// =======================================================
// LIMPIAR APARIENCIA DEL MENÚ GENERAL
// =======================================================

function limpiarAparienciaGeneralDelContenedor(contenedor) {

    contenedor.classList.remove("con-apariencia-general");

    contenedor.style.removeProperty(
        "--apariencia-general-color-fondo"
    );

    document.documentElement.style.removeProperty(
        "--apariencia-general-color-fondo"
    );

    document.documentElement.style.removeProperty(
        "--apariencia-general-color-borde"
    );

    document.documentElement.style.removeProperty(
        "--apariencia-general-color-texto"
    );

    contenedor.style.removeProperty(
        "--apariencia-general-color-borde"
    );

    contenedor.style.removeProperty(
        "--apariencia-general-color-texto"
    );

    contenedor.style.removeProperty(
        "--apariencia-general-columnas"
    );

    delete contenedor.dataset.formaAparienciaGeneral;
    delete contenedor.dataset.columnasAparienciaGeneral;
    delete contenedor.dataset.aparienciaGeneralPersonalizada;
}


// =======================================================
// NORMALIZAR FICHA
// =======================================================

function normalizarFicha(ficha) {

    const datos =
        ficha?.datos_json &&
        typeof ficha.datos_json === "object"
            ? ficha.datos_json
            : {};

    return {

        ...ficha,

        datos_json: datos,

        nombre:
            datos.Nombre ||
            ficha.titulo ||
            "",

        apellido:
            datos.Apellido ||
            "",

        fuerza:
            datos.Fuerza ||
            ""

    };

}
// =======================================================
// FICHAS DEL CONTEXTO ACTUAL
// =======================================================

function obtenerFichasDelMenuActivo() {
    if (menuActivoExplorador === null) {
        return fichasExplorador;
    }

    return fichasExplorador.filter(
        ficha =>
            Number(ficha.id_menu) ===
            Number(menuActivoExplorador)
    );
}

// =======================================================
// MOSTRAR FICHAS DEL CONTEXTO ACTUAL
// =======================================================

function mostrarTodasLasFichas() {
    const fichas = obtenerFichasDelMenuActivo();

    const menu = menusExplorador.find(
        elemento =>
            Number(elemento.id_menu) ===
            Number(menuActivoExplorador)
    );

    aplicarAparienciaVentanaMenu(
        menuActivoExplorador === null ? null : menu
    );

    const fichasOrdenadas = menuActivoExplorador === null
        ? fichas
        : ordenarFichasPorPlantilla(
            fichas,
            menu?.plantilla || null,
            menuActivoExplorador
        );

    renderizarResultados(fichasOrdenadas, {
        plantilla: menu?.plantilla || null
    });
}

// =======================================================
// FILTRAR FICHAS POR TEXTO
// =======================================================

function filtrarFichasExplorador(texto) {
    etiquetaActivaExplorador = null;
    const termino = normalizarTexto(texto);
    const fichasBase = obtenerFichasDelMenuActivo();

    const menu = menusExplorador.find(
        elemento =>
            Number(elemento.id_menu) ===
            Number(menuActivoExplorador)
    );

    if (!termino) {
        mostrarTodasLasFichas();
        volverAlInicioDeFichas();
        return;
    }

    const resultados = fichasBase.filter(
        ficha => fichaCoincideBusqueda(ficha, termino)
    );

    renderizarResultados(resultados, {
        plantilla: menu?.plantilla || null
    });

    volverAlInicioDeFichas();
}

// =======================================================
// ETIQUETAS DEL CONTEXTO ACTUAL
// =======================================================
async function obtenerEtiquetasDelMenuActivo() {
    if (menuActivoExplorador === null) {
        return etiquetasExplorador;
    }

    const idMenu = Number(menuActivoExplorador);

    const resultados = await Promise.all(
        etiquetasExplorador.map(async etiqueta => {
            try {
                const respuesta = await fetch(
                    `/api/public/fichas/etiqueta/${etiqueta.id_etiqueta}`
                );

                if (!respuesta.ok) {
                    return null;
                }

                const fichas = await respuesta.json();

                if (!Array.isArray(fichas)) {
                    return null;
                }

                const perteneceAlMenu = fichas.some(
                    ficha => Number(ficha.id_menu) === idMenu
                );

                return perteneceAlMenu ? etiqueta : null;
            } catch (error) {
                console.error(
                    "[explorador] Error comprobando etiqueta:",
                    etiqueta.nombre,
                    error
                );

                return null;
            }
        })
    );

    return resultados.filter(Boolean);
}

// =======================================================
// COMPROBAR COINCIDENCIA
// =======================================================

function fichaCoincideBusqueda(
    ficha,
    termino
) {

    if (!ficha) {
        return false;
    }

    if (
        normalizarTexto(ficha.titulo)
            .includes(termino)
    ) {
        return true;
    }

    if (
        normalizarTexto(ficha.nombre)
            .includes(termino)
    ) {
        return true;
    }

    if (
        normalizarTexto(ficha.apellido)
            .includes(termino)
    ) {
        return true;
    }

    if (
        ficha.datos_json &&
        typeof ficha.datos_json === "object"
    ) {

        const valores =
            Object.values(ficha.datos_json)
                .filter(
                    valor =>
                        valor !== null &&
                        valor !== undefined
                )
                .join(" ");

        if (
            normalizarTexto(valores)
                .includes(termino)
        ) {
            return true;
        }

    }

    return false;

}

// =======================================================
// NORMALIZAR TEXTO
// =======================================================

function normalizarTexto(texto) {

    return String(texto ?? "")
        .toLowerCase()
        .normalize("NFD")
        .replace(/[\u0300-\u036f]/g, "")
        .trim();

}


// =======================================================
// ADAPTAR COLUMNAS SEGÚN EL ESPACIO DISPONIBLE
// =======================================================


function ajustarColumnasFichas(contenedor, anchoDisponible) {

    if (!contenedor || anchoDisponible <= 0) {
        return;
    }

    const estilos = getComputedStyle(contenedor);

    const separacion = parseFloat(estilos.columnGap) || 22;

    const anchoMinimoFicha = 225;
    const anchoMaximoFicha = 320;
    const anchoObjetivoFicha = 270;

    const columnasMaximasPorEspacio = Math.max(
        1,
        Math.floor(
            (anchoDisponible + separacion) /
            (anchoMinimoFicha + separacion)
        )
    );

    const columnasMinimasPorEspacio = Math.max(
        1,
        Math.floor(
            (anchoDisponible + separacion) /
            (anchoMaximoFicha + separacion)
        )
    );

    const maximo = Math.min(
        6,
        columnasMaximasPorEspacio
    );

    const minimo = Math.min(
        maximo,
        columnasMinimasPorEspacio
    );

    const configuradas = Number(
        contenedor.dataset.columnasConfiguradasFicha || 0
    );

    let columnasEfectivas;

    if (configuradas > 0) {

        // Respetar la cantidad configurada.
        // Solo reducirla si no entra en el espacio disponible.
        columnasEfectivas = Math.min(
            maximo,
            configuradas
        );

    } else {

        // En automático se busca un tamaño equilibrado.
        const objetivo = Math.round(
            (anchoDisponible + separacion) /
            (anchoObjetivoFicha + separacion)
        );

        columnasEfectivas = Math.max(
            minimo,
            Math.min(maximo, objetivo)
        );
    }

    contenedor.dataset.columnasEfectivasFicha =
        String(columnasEfectivas);

    contenedor.dataset.columnasFicha =
        String(columnasEfectivas);

    contenedor.style.gridTemplateColumns =
        `repeat(${columnasEfectivas}, minmax(0, 1fr))`;
}


// =======================================================
// OBSERVAR CAMBIOS DE TAMAÑO DEL CONTENEDOR
// =======================================================

function observarAdaptacionColumnasFichas(contenedor) {

    if (!contenedor) {
        return;
    }

    if (!observadorColumnasFichas) {

        if (!("ResizeObserver" in window)) {
            console.warn(
                "[explorador] ResizeObserver no está disponible."
            );
            return;
        }

        observadorColumnasFichas = new ResizeObserver(
            entradas => {

                for (const entrada of entradas) {

                    if (
                        entrada.target !==
                        contenedorObservadoColumnasFichas
                    ) {
                        continue;
                    }

                    ajustarColumnasFichas(
                        entrada.target,
                        entrada.contentRect.width
                    );
                }
            }
        );
    }

    if (
        contenedorObservadoColumnasFichas !== contenedor
    ) {

        if (contenedorObservadoColumnasFichas) {
            observadorColumnasFichas.unobserve(
                contenedorObservadoColumnasFichas
            );
        }

        contenedorObservadoColumnasFichas = contenedor;

        observadorColumnasFichas.observe(contenedor);
    }

    // Primer cálculo inmediato, sin esperar al observador.
    const estilos = getComputedStyle(contenedor);

    const paddingHorizontal =
        (parseFloat(estilos.paddingLeft) || 0) +
        (parseFloat(estilos.paddingRight) || 0);

    ajustarColumnasFichas(
        contenedor,
        contenedor.clientWidth - paddingHorizontal
    );
}
// =======================================================
// RENDERIZAR RESULTADOS
// =======================================================

function renderizarResultados(resultados, opciones = {}) {

    actualizarTextosEncabezadoExplorador();
    const inicioRenderizado = performance.now();

    const contenedor =
        document.getElementById(
            "contenedorFichas"
        );

    if (!contenedor) {

        console.warn(
            "[explorador] No existe #contenedorFichas"
        );

        return;
    }


    // Eliminar la distribución anterior antes de aplicar
    // la apariencia del menú que se está mostrando.
    contenedor.style.removeProperty("grid-template-columns");

    const heredaAparienciaGeneralFichas =
        menuActivoExplorador === null ||
        (
            opciones.plantilla?.usarAparienciaGeneralFichas ??
            opciones.plantilla?.usarAparienciaGeneral ??
            true
        );

    if (heredaAparienciaGeneralFichas) {
        aplicarPlantillaAlContenedor(contenedor, null);
        aplicarAparienciaGeneralAlContenedor(contenedor);
    } else {
        limpiarAparienciaGeneralDelContenedor(contenedor);

        aplicarPlantillaAlContenedor(
            contenedor,
            opciones.plantilla || null
        );
    }

    // Conservar la cantidad elegida en la configuración.
    const columnasConfiguradas =
        heredaAparienciaGeneralFichas
            ? contenedor.dataset.columnasAparienciaGeneral
            : contenedor.dataset.columnasFicha;

    contenedor.dataset.columnasConfiguradasFicha =
        String(Number(columnasConfiguradas) || 0);

    // Adaptar la grilla al ancho real disponible.
    observarAdaptacionColumnasFichas(contenedor);

    if (
        !Array.isArray(resultados) ||
        resultados.length === 0
    ) {

        const estado = document.createElement("div");
        estado.className = "estado-explorador";

        const mensaje = document.createElement("span");
        mensaje.textContent =
            obtenerTextosActivosExplorador().fichasVacias ||
            "No se encontraron fichas.";

        estado.appendChild(mensaje);
        contenedor.replaceChildren(estado);

        return;
    }

    const ordenados = [...resultados];

    // Se arma todo fuera de pantalla y se reemplaza de una vez:
    // el contenedor nunca queda vacío entre repintadas.
    const fragmento =
        document.createDocumentFragment();

    ordenados.forEach((ficha, indice) => {

        const tarjeta =
            crearTarjetaDesdeFicha(ficha, indice);

        if (tarjeta) {
            fragmento.appendChild(tarjeta);
        }

    });

    contenedor.replaceChildren(fragmento);
    prepararPrecargaDeTarjetas(contenedor);

    console.log(
        `[RENDIMIENTO] Renderizadas ${resultados.length} fichas en ${
            Math.round(performance.now() - inicioRenderizado)
        } ms`
    );

}

// =======================================================
// CREAR TARJETA
// =======================================================

function crearTarjetaDesdeFicha(ficha, indice = Infinity) {

    if (!ficha) {
        return null;
    }

    const tarjeta =
        document.createElement("article");

    tarjeta.className = "tarjetaFicha";
    tarjeta.dataset.id =
        ficha.id_ficha || "";

    tarjeta.setAttribute(
        "role",
        "button"
    );

    tarjeta.setAttribute(
        "tabindex",
        "0"
    );

    // Fondo
    const fondo =
        document.createElement("div");

    fondo.className = "fondoFicha";

    tarjeta.appendChild(fondo);

    // Cabecera
    const cabecera =
        document.createElement("div");

    cabecera.className =
        "cabeceraFicha";

    const numero =
        document.createElement("span");

    numero.className =
        "numeroFicha";

    numero.textContent =
        obtenerTextosActivosExplorador().identificadorFicha ?? "ARCHIVO";

    cabecera.appendChild(numero);
    tarjeta.appendChild(cabecera);



    // Imagen
    const imagenContenedor =
        document.createElement("div");

    imagenContenedor.className =
        "imagenFicha";

    const imagen =
        document.createElement("img");

    const esPrimeraPantalla =
        indice < FICHAS_PRIMERA_PANTALLA;

    imagen.loading = esPrimeraPantalla
        ? "eager"
        : "lazy";

    imagen.decoding = "async";

    if (esPrimeraPantalla) {
        imagen.fetchPriority = "high";
    }

    imagen.alt =
        obtenerNombreFicha(ficha);

    imagen.src =
        obtenerImagenExplorador(ficha);

    imagen.onerror = function () {

        if (this.dataset.fallback) {
            return;
        }

        this.dataset.fallback = "true";
        this.src = "/imagenes/default.png";

    };

    imagenContenedor.appendChild(imagen);
    tarjeta.appendChild(imagenContenedor);

    // Información
    const informacion =
        document.createElement("div");

    informacion.className =
        "infoFicha";

    // Título
    const titulo = document.createElement("h3");

    titulo.className = "tituloCurvoFicha";
    titulo.textContent = obtenerNombreFicha(ficha);

    informacion.appendChild(titulo);

    // Campos de la plantilla
    const campos =
        document.createElement("div");

    campos.className =
        "camposTarjeta";

    const datos =
        ficha.datos_json || {};

    const camposPlantilla =
        ficha.plantilla
            ?.estructura
            ?.campos;



    informacion.appendChild(campos);
    tarjeta.appendChild(informacion);

    // Pie
    const pie =
        document.createElement("div");

    pie.className =
        "pieFicha";

    pie.textContent =
        obtenerTextosActivosExplorador().botonVerFicha || "VER FICHA";

    tarjeta.appendChild(pie);


    // Click
    tarjeta.addEventListener(
        "click",
        evento => {

            evento.stopPropagation();

            abrirVeterano(ficha);

        }
    );

    // Teclado
    tarjeta.addEventListener(
        "keydown",
        evento => {

            if (
                evento.key === "Enter" ||
                evento.key === " "
            ) {

                evento.preventDefault();

                abrirVeterano(ficha);

            }

        }
    );

    return tarjeta;

}

// =======================================================
// OBTENER IMAGEN
// =======================================================

function obtenerImagenExplorador(ficha) {

    if (
        !ficha ||
        !ficha.imagen ||
        typeof ficha.imagen !== "string"
    ) {
        return "/imagenes/default.png";
    }

    const imagen = ficha.imagen;

    if (
        imagen.startsWith("http://") ||
        imagen.startsWith("https://") ||
        imagen.startsWith("data:")
    ) {
        return imagen;
    }

    if (imagen.startsWith("/")) {
        return imagen;
    }

    return "/" +
        imagen.replace(/^\/+/, "");

}

// =======================================================
// OBTENER NOMBRE DE FICHA
// =======================================================

function obtenerNombreFicha(ficha) {

    if (!ficha) {
        return "Ficha sin nombre";
    }

    const nombre =
        ficha.datos_json?.Nombre;

    if (
        nombre &&
        String(nombre).trim()
    ) {
        return String(nombre).trim();
    }

    if (
        ficha.titulo &&
        String(ficha.titulo).trim()
    ) {
        return String(ficha.titulo).trim();
    }

    return "Ficha sin nombre";

}

// =======================================================
// ÍNDICE
// =======================================================

async function renderizarIndice() {

    const solicitudActual = ++solicitudIndice;

    const contenedor =
        document.querySelector(
            ".contenido-indice"
        );

    if (!contenedor) {
        return;
    }

    const menuConsultado = menuActivoExplorador;

    const etiquetasVisibles =
        await obtenerEtiquetasDelMenuActivo();

    // Si se seleccionó otro menú mientras esperábamos
    // la respuesta, descartamos este índice desactualizado.
    if (
        solicitudActual !== solicitudIndice ||
        menuConsultado !== menuActivoExplorador
    ) {
        return;
    }

    contenedor.innerHTML = "";

    // Columnas
    const columnaMenus =
        document.createElement("div");

    columnaMenus.className =
        "columna-indice columna-menus";

    const columnaEtiquetas =
        document.createElement("div");

    columnaEtiquetas.className =
        "columna-indice columna-etiquetas";

    // Títulos
    const tituloMenus =
        document.createElement("h3");

    tituloMenus.className =
        "titulo-indice-seccion";

    tituloMenus.textContent =
        obtenerTextosActivosExplorador().tituloIndice || "MENÚS";

    columnaMenus.appendChild(tituloMenus);
    // Botón para volver a mostrar todas las fichas
    const botonTodos = document.createElement("button");

    botonTodos.type = "button";
    botonTodos.className = "item-indice";
    botonTodos.textContent = "TODOS";

    if (menuActivoExplorador === null) {
        botonTodos.classList.add("menu-activo");
        botonTodos.setAttribute("aria-current", "true");
    }

    botonTodos.addEventListener("click", evento => {
        evento.stopPropagation();

        menuActivoExplorador = null;
        etiquetaActivaExplorador = null;

        const buscador = document.getElementById("buscador");
        if (buscador) {
            buscador.value = "";
        }

        mostrarTodasLasFichas();
        renderizarIndice();
        cerrarPaneles();
        actualizarMensajeCentral();
    });

    columnaMenus.appendChild(botonTodos);

    const tituloEtiquetas =
        document.createElement("h3");

    tituloEtiquetas.className =
        "titulo-indice-seccion";

    tituloEtiquetas.textContent =
    obtenerTextosActivosExplorador().tituloEtiquetas || "ETIQUETAS";

    columnaEtiquetas.appendChild(
        tituloEtiquetas
    );



    // Menús
    if (menusExplorador.length) {

        menusExplorador.forEach(menu => {

            const boton =
                document.createElement("button");

            boton.type = "button";
            boton.className = "item-indice";
            boton.textContent = menu.nombre;

            if (
                Number(menu.id_menu) === Number(menuActivoExplorador)
            ) {
                boton.classList.add("menu-activo");
                boton.setAttribute("aria-current", "true");
            }

            boton.addEventListener(
                "click",
                evento => {

                    evento.stopPropagation();

                    menuActivoExplorador = menu.id_menu;

                    mostrarFichasPorMenu(menu.id_menu);
                    renderizarIndice();

                }
            );

            columnaMenus.appendChild(boton);

        });

    }
    else {

        const vacio =
            document.createElement("p");

        vacio.className =
            "indice-vacio";

        vacio.textContent =
            obtenerTextosActivosExplorador().menusVacios ||
            "No hay menús disponibles.";

        columnaMenus.appendChild(vacio);

    }



    if (etiquetasVisibles.length) {

        etiquetasVisibles.forEach(etiqueta => {

            const boton =
                document.createElement("button");

            boton.type = "button";
            boton.className = "item-indice";
            boton.textContent = etiqueta.nombre;

            // Resaltar la etiqueta seleccionada.
            if (
                Number(etiqueta.id_etiqueta) ===
                Number(etiquetaActivaExplorador)
            ) {
                boton.classList.add("menu-activo");
                boton.setAttribute("aria-current", "true");
            }

            boton.addEventListener(
                "click",
                evento => {

                    evento.stopPropagation();

                    mostrarFichasPorEtiqueta(
                        etiqueta.id_etiqueta
                    );

                }
            );

            columnaEtiquetas.appendChild(boton);

        });

    }
    else {

        const vacio =
            document.createElement("p");

        vacio.className =
            "indice-vacio";

        vacio.textContent =
            obtenerTextosActivosExplorador().indiceVacio ||
            "El índice de veteranos aparecerá aquí.";

        columnaEtiquetas.appendChild(vacio);

    }

    contenedor.appendChild(columnaMenus);
    contenedor.appendChild(columnaEtiquetas);

}

// =======================================================
// FILTRAR POR MENÚ
// =======================================================


function ordenarFichasPorPlantilla(fichas, plantilla, idMenu) {
    const orden = plantilla?.interfaz?.ordenFichas || "titulo_asc";
    const resultado = [...fichas];

    const obtenerTitulo = ficha =>
        String(ficha?.titulo || ficha?.nombre || "").trim();

    const obtenerFecha = ficha => {
        const fecha = Date.parse(ficha?.creado || "");
        return Number.isFinite(fecha) ? fecha : 0;
    };

    switch (orden) {
        case "titulo_asc":
            return resultado.sort((a, b) =>
                obtenerTitulo(a).localeCompare(
                    obtenerTitulo(b), "es", { sensitivity: "base" }
                )
            );

        case "titulo_desc":
            return resultado.sort((a, b) =>
                obtenerTitulo(b).localeCompare(
                    obtenerTitulo(a), "es", { sensitivity: "base" }
                )
            );

        case "recientes":
            return resultado.sort((a, b) =>
                obtenerFecha(b) - obtenerFecha(a)
            );

        case "antiguas":
            return resultado.sort((a, b) =>
                obtenerFecha(a) - obtenerFecha(b)
            );

        case "aleatorio": {
            if (!ordenarFichasPorPlantilla.ordenesAleatorios) {
                ordenarFichasPorPlantilla.ordenesAleatorios = new Map();
            }

            const cache = ordenarFichasPorPlantilla.ordenesAleatorios;
            const clave = String(idMenu);
            const idsActuales = new Set(
                resultado.map(ficha => String(ficha.id_ficha))
            );

            let ordenGuardado = cache.get(clave);

            if (!ordenGuardado) {
                ordenGuardado = [...resultado];

                for (let i = ordenGuardado.length - 1; i > 0; i--) {
                    const j = Math.floor(Math.random() * (i + 1));
                    [ordenGuardado[i], ordenGuardado[j]] =
                        [ordenGuardado[j], ordenGuardado[i]];
                }
            } else {
                ordenGuardado = [
                    ...ordenGuardado.filter(ficha =>
                        idsActuales.has(String(ficha.id_ficha))
                    ),
                    ...resultado.filter(ficha =>
                        !ordenGuardado.some(guardada =>
                            String(guardada.id_ficha) ===
                            String(ficha.id_ficha)
                        )
                    )
                ];
            }

            cache.set(clave, ordenGuardado);
            return ordenGuardado;
        }

        default:
            return resultado.sort((a, b) =>
                obtenerTitulo(a).localeCompare(
                    obtenerTitulo(b), "es", { sensitivity: "base" }
                )
            );
    }
}


function mostrarFichasPorMenu(idMenu) {

    menuActivoExplorador = idMenu;
    etiquetaActivaExplorador = null;

    const menuSeleccionado = menusExplorador.find(
        menu => Number(menu.id_menu) === Number(idMenu)
    );

    aplicarAparienciaVentanaMenu(menuSeleccionado);

    const fichasFiltradas = fichasExplorador.filter(
        ficha => Number(ficha.id_menu) === Number(idMenu)
    );

    const plantilla = menuSeleccionado?.plantilla || null;



    const fichasOrdenadas = ordenarFichasPorPlantilla(
        fichasFiltradas,
        plantilla,
        idMenu
    );

    renderizarResultados(fichasOrdenadas, {
        plantilla: plantilla
    });

    volverAlInicioDeFichas();
    cerrarPaneles();
    actualizarMensajeCentral();
}


// =======================================================
// FILTRAR POR ETIQUETA
// =======================================================
async function mostrarFichasPorEtiqueta(idEtiqueta) {

    etiquetaActivaExplorador = idEtiqueta;
    renderizarIndice();


    try {
        const respuesta = await fetch(
            `/api/public/fichas/etiqueta/${idEtiqueta}`
        );

        if (!respuesta.ok) {
            throw new Error(`HTTP ${respuesta.status}`);
        }

        const datos = await respuesta.json();

        if (!Array.isArray(datos)) {
            throw new Error(
                "La API no devolvió un array de fichas."
            );
        }

        let fichasFiltradas = datos.map(normalizarFicha);

        // Si hay un menú activo, excluir las fichas de otros menús.
        if (menuActivoExplorador !== null) {
            fichasFiltradas = fichasFiltradas.filter(
                ficha =>
                    Number(ficha.id_menu) ===
                    Number(menuActivoExplorador)
            );
        }

        const menu = menusExplorador.find(
            elemento =>
                Number(elemento.id_menu) ===
                Number(menuActivoExplorador)
        );

        renderizarResultados(fichasFiltradas, {
            plantilla: menu?.plantilla || null
        });

        volverAlInicioDeFichas();
        cerrarPaneles();
        actualizarMensajeCentral();

    } catch (error) {
        console.error(
            "[explorador] Error filtrando por etiqueta:",
            error
        );
    }
}

// =======================================================
// ABRIR FICHA DESDE ÍNDICE
// =======================================================

function abrirFichaDesdeIndice(ficha) {

    if (!ficha) {
        return;
    }

    cerrarPaneles();

    const tarjeta =
        document.querySelector(
            `.tarjetaFicha[data-id="${ficha.id_ficha}"]`
        );

    if (tarjeta) {

        tarjeta.scrollIntoView({
            behavior: "auto",
            block: "center"
        });

        abrirVeterano(ficha);

        return;
    }

    abrirVeterano(ficha);

}

// =======================================================
// ABRIR HISTORIA COMPLETA
// =======================================================

function abrirVeterano(ficha) {

    if (!ficha) {
        return;
    }

    const id =
        ficha.id_ficha;

    if (!id) {

        console.warn(
            "[explorador] La ficha no tiene id_ficha."
        );

        return;
    }

    console.log(
        "[explorador] Abriendo ficha:",
        id
    );

    if (
        typeof window.abrirHistoriaCompleta ===
        "function"
    ) {

        window.abrirHistoriaCompleta(id);
        return;

    }

    console.warn(
        "[explorador] historiaCompleta.js todavía no está disponible."
    );

}

// =======================================================
// ACTUALIZAR MENSAJE CENTRAL
// =======================================================

function actualizarMensajeCentral() {

    const mensaje =
        document.getElementById(
            "mensajeExplorador"
        );

    if (!mensaje) {
        return;
    }

    mensaje.classList.toggle(
        "hay-fichas",
        fichasExplorador.length > 0
    );

}

// =======================================================
// CERRAR PANELES
// =======================================================

function cerrarPaneles() {

    const indice =
        document.getElementById(
            "panelIndice"
        );

    const busqueda =
        document.getElementById(
            "panelBusqueda"
        );

    const btnIndice =
        document.getElementById(
            "btnIndice"
        );

    const btnBuscar =
        document.getElementById(
            "btnBuscar"
        );

    // Si el foco está dentro de un panel que vamos a ocultar,
    // devolverlo al botón que permite volver a abrirlo.
    const elementoActivo = document.activeElement;

    if (indice?.contains(elementoActivo)) {
        btnIndice?.focus();
    } else if (busqueda?.contains(elementoActivo)) {
        btnBuscar?.focus();
    }

    indice?.classList.remove("activo");
    busqueda?.classList.remove("activo");

    indice?.setAttribute(
        "aria-hidden",
        "true"
    );

    busqueda?.setAttribute(
        "aria-hidden",
        "true"
    );

}

// =======================================================
// ESC
// =======================================================

function manejarEscape(evento) {

    if (evento.key === "Escape") {
        cerrarPaneles();
    }

}

// =======================================================
// CLICK EXTERIOR
// =======================================================

function manejarClickExterior(evento) {

    const indice =
        document.getElementById(
            "panelIndice"
        );

    const busqueda =
        document.getElementById(
            "panelBusqueda"
        );

    const btnIndice =
        document.getElementById(
            "btnIndice"
        );

    const btnBuscar =
        document.getElementById(
            "btnBuscar"
        );

    const dentroIndice =
        indice?.contains(evento.target);

    const dentroBusqueda =
        busqueda?.contains(evento.target);

    const botonIndice =
        btnIndice?.contains(evento.target);

    const botonBuscar =
        btnBuscar?.contains(evento.target);

    if (
        !dentroIndice &&
        !dentroBusqueda &&
        !botonIndice &&
        !botonBuscar
    ) {

        cerrarPaneles();

    }

}

// =======================================================
// API PÚBLICA
// =======================================================

window.exploradorPublico = {
    cargar: cargarFichasExplorador,
    obtener: () => [...fichasExplorador],
    buscar: filtrarFichasExplorador,
    cerrar: cerrarPaneles,

    reiniciar: () => {
        menuActivoExplorador = null;
        etiquetaActivaExplorador = null;
    }
};


function aplicarPlantillaAlContenedor(contenedor, plantilla) {

    const propiedadesAntiguas = [
        "--plantilla-color-principal",
        "--plantilla-color-secundario",
        "--plantilla-color-fondo",
        "--plantilla-color-texto",
        "--plantilla-fuente-titulo",
        "--plantilla-fuente-texto",
        "--plantilla-radio-borde",
        "--plantilla-separacion",
        "--plantilla-columnas",
        "--plantilla-grid-columnas",
        "--apariencia-general-color-fondo",
        "--apariencia-general-color-borde",
        "--apariencia-general-color-texto",
        "--apariencia-general-columnas"
    ];

    propiedadesAntiguas.forEach(propiedad => {
        contenedor.style.removeProperty(propiedad);
    });

    contenedor.classList.remove(
        "con-plantilla",
        "con-apariencia-general"
    );

    delete contenedor.dataset.formaFicha;
    delete contenedor.dataset.tamanoFicha;
    delete contenedor.dataset.vista;
    delete contenedor.dataset.mostrarImagen;
    delete contenedor.dataset.mostrarIndice;
    delete contenedor.dataset.formaAparienciaGeneral;
    delete contenedor.dataset.columnasAparienciaGeneral;
    delete contenedor.dataset.aparienciaGeneralPersonalizada;
    delete contenedor.dataset.columnasFicha;

    if (!plantilla) {
        return;
    }

    const apariencia = plantilla.apariencia || {};

    const colorValido = color =>
        /^#[0-9a-fA-F]{6}$/.test(color || "");

    // COLORES: MISMAS PROPIEDADES QUE TODOS

    const colorFondo = colorValido(apariencia.colorFondo)
        ? apariencia.colorFondo
        : APARIENCIA_GENERAL_PREDETERMINADA.colorFondo;

    const colorBorde = colorValido(apariencia.colorBorde)
        ? apariencia.colorBorde
        : APARIENCIA_GENERAL_PREDETERMINADA.colorBorde;

    const colorTexto = colorValido(apariencia.colorTexto)
        ? apariencia.colorTexto
        : APARIENCIA_GENERAL_PREDETERMINADA.colorTexto;

    contenedor.style.setProperty(
        "--apariencia-general-color-fondo",
        colorFondo
    );

    contenedor.style.setProperty(
        "--apariencia-general-color-borde",
        colorBorde
    );

    contenedor.style.setProperty(
        "--apariencia-general-color-texto",
        colorTexto
    );

    // Aplicar también los colores globalmente,
    // igual que sucede con la apariencia de TODOS.
    document.documentElement.style.setProperty(
        "--apariencia-general-color-fondo",
        colorFondo
    );

    document.documentElement.style.setProperty(
        "--apariencia-general-color-borde",
        colorBorde
    );

    document.documentElement.style.setProperty(
        "--apariencia-general-color-texto",
        colorTexto
    );

    // FORMA

    const formasPermitidas = [
        "rectangular",
        "cuadrada",
        "redondeada"
    ];

    const forma = formasPermitidas.includes(apariencia.forma)
        ? apariencia.forma
        : "rectangular";

    contenedor.dataset.formaFicha = forma;

    contenedor.dataset.formaAparienciaGeneral = forma;

    // COLUMNAS

    const columnas = Number(apariencia.columnas);

    const columnasValidas =
        Number.isInteger(columnas) &&
        columnas >= 0 &&
        columnas <= 6
            ? columnas
            : 0;

    // La variable general conserva el comportamiento de TODOS.
    contenedor.style.setProperty(
        "--apariencia-general-columnas",
        columnasValidas === 0
            ? "auto-fill"
            : String(columnasValidas)
    );

    // Columnas de la grilla de la plantilla.
    contenedor.style.setProperty(
        "--plantilla-grid-columnas",
        columnasValidas === 0
            ? "repeat(auto-fill, minmax(225px, 1fr))"
            : `repeat(${columnasValidas}, minmax(0, 1fr))`
    );

    // Se conserva el valor numérico para las reglas auxiliares.
    contenedor.style.setProperty(
        "--plantilla-columnas",
        String(columnasValidas)
    );

    contenedor.dataset.columnasAparienciaGeneral =
        String(columnasValidas);

    contenedor.dataset.columnasFicha =
        String(columnasValidas);

    // La plantilla tiene apariencia propia.
    contenedor.dataset.aparienciaGeneralPersonalizada = "true";

    contenedor.classList.add(
        "con-plantilla",
        "con-apariencia-general"
    );
}


function volverAlInicioDeFichas() {
    requestAnimationFrame(() => {
        const pantalla = document.querySelector(
            ".pantalla-veteranos"
        );

        const contenedor = document.getElementById(
            "contenedorFichas"
        );

        if (!pantalla || !contenedor) {
            console.warn(
                "[explorador] No se encontró la pantalla o el contenedor de fichas."
            );
            return;
        }

        const posicion =
            contenedor.getBoundingClientRect().top -
            pantalla.getBoundingClientRect().top +
            pantalla.scrollTop;

        pantalla.scrollTo({
            top: Math.max(0, posicion - 150),
            behavior: "auto"
        });
    });
}

