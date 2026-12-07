// =======================================================
// PLANTILLAS
// Museo Malvinas · Archivo Histórico
//
// RESPONSABILIDADES:
// • Crear, editar, guardar y eliminar plantillas.
// • Configurar la interfaz y sus campos.
// • Mostrar la vista previa.
// • Autoguardar y recuperar borradores.
//
// IMPORTANTE:
// • No utiliza tamanoFicha ni separacion.
// • Mantiene la vista previa de plantillas guardadas.
// =======================================================

console.log("Módulo plantillas cargado");

// =======================================================
// ESTADO
// =======================================================

let plantillaEditando = null;
let indiceCampoEditando = null;
let campoEliminar = null;
let plantillaEliminar = null;
let archivoFondoVentanaPendiente = null;
let rutaFondoVentanaSubidoPendiente = null;
let textosGeneralesPlantillas = null;


const CONFIG_PLANTILLA_DEFAULT = {
    version: 1,

    interfaz: {
        ordenFichas: "titulo_asc"
    },

    // MISMA CONFIGURACIÓN DE FICHAS QUE TODOS
    apariencia: {
        colorFondo: "#041018",
        colorBorde: "#C5A46D",
        colorTexto: "#EEE9DC",
        forma: "rectangular",
        columnas: 0
    },

    // APARIENCIA PROPIA DE LA VENTANA
    ventana: {
        colorPanel: "#041018",
        colorTexto: "#EEE9DC",
        colorAcento: "#DBB060",
        fondoImagen: null
    },

    textos: {
        encabezadoSuperior: "ARCHIVO HISTÓRICO · 1982",
        tituloPrincipal: "MALVINAS ARGENTINAS",
        subtitulo: "VETERANOS · MEMORIA · HISTORIA · HOMENAJE",
        botonIndice: "ÍNDICE",
        tituloIndice: "Índice de veteranos",
        tituloEtiquetas: "ETIQUETAS",
        etiquetaIndice: "ARCHIVO",
        indiceVacio: "El índice de veteranos aparecerá aquí.",
        menusVacios: "No hay menús disponibles.",

        botonBuscar: "BUSCAR",
        tituloBuscador: "Buscar veterano",
        etiquetaBuscador: "CONSULTA DE ARCHIVO",
        placeholderBuscador: "Escriba el nombre del veterano...",

        identificadorFicha: "ARCHIVO",
        botonVerFicha: "VER FICHA",
        fichasVacias: "No se encontraron fichas.",

        organismoHistoria: "Museo Malvinas · Archivo Historico",
        pieHistoria: "Archivo Historico Digital"
    },

    // HERENCIAS INDEPENDIENTES
    usarAparienciaGeneralFichas: true,
    usarAparienciaGeneralExplorador: true,
    usarTextosGenerales: true,

    estructura: {
        campos: []
    }
};

let plantillaActual = crearPlantillaDefault();


// =======================================================
// CREAR CONFIGURACIÓN PREDETERMINADA
// =======================================================

function crearPlantillaDefault() {
    return JSON.parse(JSON.stringify(CONFIG_PLANTILLA_DEFAULT));
}


// =======================================================
// NORMALIZAR CONFIGURACIÓN
// Completa valores faltantes y migra plantillas antiguas.
// =======================================================
function normalizarPlantilla(datos = {}) {
    const defaults = crearPlantillaDefault();

    const interfazRecibida = datos.interfaz || {};
    const aparienciaRecibida = datos.apariencia || {};
    const ventanaRecibida = datos.ventana || {};
    const estructuraRecibida = datos.estructura || {};

    // INTERFAZ
    // El único ajuste de interfaz que se conserva es el orden.
    const interfaz = {
        ordenFichas:
            interfazRecibida.ordenFichas ||
            defaults.interfaz.ordenFichas
    };

    // APARIENCIA DE LAS FICHAS
    // Mantiene compatibilidad con las propiedades antiguas.
    const apariencia = {
        colorFondo:
            aparienciaRecibida.colorFondo ??
            defaults.apariencia.colorFondo,

        colorBorde:
            aparienciaRecibida.colorBorde ??
            defaults.apariencia.colorBorde,

        colorTexto:
            aparienciaRecibida.colorTexto ??
            defaults.apariencia.colorTexto,

        forma:
            aparienciaRecibida.forma ??
            interfazRecibida.formaFicha ??
            defaults.apariencia.forma,

        columnas:
            aparienciaRecibida.columnas ??
            interfazRecibida.columnas ??
            defaults.apariencia.columnas
    };

    if (
        !["rectangular", "cuadrada", "redondeada"]
            .includes(apariencia.forma)
    ) {
        apariencia.forma = "rectangular";
    }

    const columnas = Number(apariencia.columnas);

    apariencia.columnas =
        Number.isInteger(columnas) &&
        columnas >= 0 &&
        columnas <= 6
            ? columnas
            : 0;

    // APARIENCIA DE LA VENTANA
    const ventana = {
        ...defaults.ventana,
        ...ventanaRecibida
    };

    // TEXTOS
    const textos = {
        ...defaults.textos,
        ...(datos.textos || {})
    };

    // CAMPOS DINÁMICOS
    const campos = Array.isArray(estructuraRecibida.campos)
        ? estructuraRecibida.campos.map(campo => ({
            ...campo,
            mostrarTarjeta: campo.mostrarTarjeta ?? true,
            mostrarHistoria: campo.mostrarHistoria ?? true
        }))
        : [];

    // MIGRACIÓN DE LA ANTIGUA HERENCIA ÚNICA
    const herenciaAnterior = datos.usarAparienciaGeneral;

    const usarAparienciaGeneralFichas =
        datos.usarAparienciaGeneralFichas ??
        herenciaAnterior ??
        defaults.usarAparienciaGeneralFichas;

    const usarAparienciaGeneralExplorador =
        datos.usarAparienciaGeneralExplorador ??
        herenciaAnterior ??
        defaults.usarAparienciaGeneralExplorador;

    const usarTextosGenerales =
        datos.usarTextosGenerales ??
        herenciaAnterior ??
        defaults.usarTextosGenerales;

    return {
        version: datos.version ?? defaults.version,

        interfaz,
        apariencia,
        ventana,
        textos,

        usarAparienciaGeneralFichas,
        usarAparienciaGeneralExplorador,
        usarTextosGenerales,

        estructura: {
            ...estructuraRecibida,
            campos
        }
    };
}


// =======================================================
// CARGAR TEXTOS GENERALES DE TODOS
// =======================================================

async function cargarTextosGeneralesPlantillas() {
    try {
        const respuesta = await window.fetchProtegido(
            "/api/configuracion/textos-generales"
        );

        if (!respuesta.ok) {
            throw new Error("No se pudieron obtener los textos generales.");
        }

        textosGeneralesPlantillas = await respuesta.json();

        return textosGeneralesPlantillas;
    } catch (error) {
        console.error(
            "Error cargando los textos generales de TODOS:",
            error
        );

        return null;
    }
}

// =======================================================
// LEER CONFIGURACIÓN DEL FORMULARIO
// =======================================================

function leerConfiguracionInterfaz() {
    if (!plantillaActual) {
        plantillaActual = crearPlantillaDefault();
    }

    if (!plantillaActual.interfaz) plantillaActual.interfaz = {};
    if (!plantillaActual.apariencia) plantillaActual.apariencia = {};
    if (!plantillaActual.ventana) plantillaActual.ventana = {};
    if (!plantillaActual.textos) {
        plantillaActual.textos = crearPlantillaDefault().textos;
    }

    const obtenerValor = id =>
        document.getElementById(id)?.value;

    const obtenerMarcado = (id, predeterminado = true) =>
        document.getElementById(id)?.checked ?? predeterminado;

    // ===================================================
    // INTERFAZ
    // ===================================================

    const ordenFichas = obtenerValor("ordenFichasPlantilla");

    if (ordenFichas !== undefined) {
        plantillaActual.interfaz.ordenFichas = ordenFichas;
    }

    // ===================================================
    // APARIENCIA DE LAS FICHAS
    // ===================================================

    const apariencia = plantillaActual.apariencia;

    const camposApariencia = {
        colorFondo: "colorFondoFichasPlantilla",
        colorBorde: "colorBordeFichasPlantilla",
        colorTexto: "colorTextoFichasPlantilla",
        forma: "formaFichaPlantilla"
    };

    Object.entries(camposApariencia).forEach(([propiedad, id]) => {
        const valor = obtenerValor(id);

        if (valor !== undefined) {
            apariencia[propiedad] = valor;
        }
    });

    const columnas = obtenerValor("columnasPlantilla");

    if (columnas !== undefined && columnas !== "") {
        const numeroColumnas = Number(columnas);

        if (Number.isFinite(numeroColumnas)) {
            apariencia.columnas = Math.max(
                0,
                Math.min(6, numeroColumnas)
            );
        }
    }

    // ===================================================
    // APARIENCIA DE LA VENTANA
    // ===================================================

    const ventana = plantillaActual.ventana;

    const camposVentana = {
        colorPanel: "colorPanelVentanaPlantilla",
        colorTexto: "colorTextoVentanaPlantilla",
        colorAcento: "colorAcentoVentanaPlantilla"
    };

    Object.entries(camposVentana).forEach(([propiedad, id]) => {
        const valor = obtenerValor(id);

        if (valor !== undefined) {
            ventana[propiedad] = valor;
        }
    });

    // ===================================================
    // HERENCIAS INDEPENDIENTES
    // ===================================================

    plantillaActual.usarAparienciaGeneralFichas =
        obtenerMarcado("usarAparienciaGeneralFichasPlantilla");

    plantillaActual.usarAparienciaGeneralExplorador =
        obtenerMarcado("usarAparienciaGeneralExploradorPlantilla");

    plantillaActual.usarTextosGenerales =
        obtenerMarcado("usarTextosGeneralesPlantilla");

    // ===================================================
    // TEXTOS PROPIOS
    // ===================================================

    if (!plantillaActual.usarTextosGenerales) {
        const camposTexto = {
            encabezadoSuperior: "textoEncabezadoSuperiorPlantilla",
            tituloPrincipal: "textoTituloPrincipalPlantilla",
            subtitulo: "textoSubtituloPlantilla",

            botonIndice: "textoBotonIndicePlantilla",
            tituloIndice: "textoTituloIndicePlantilla",
            tituloEtiquetas: "textoTituloEtiquetasPlantilla",
            etiquetaIndice: "textoEtiquetaIndicePlantilla",
            indiceVacio: "textoIndiceVacioPlantilla",
            menusVacios: "textoMenusVaciosPlantilla",

            botonBuscar: "textoBotonBuscarPlantilla",
            tituloBuscador: "textoTituloBuscadorPlantilla",
            etiquetaBuscador: "textoEtiquetaBuscadorPlantilla",
            placeholderBuscador: "textoPlaceholderBuscadorPlantilla",

            identificadorFicha: "textoIdentificadorFichaPlantilla",
            botonVerFicha: "textoBotonVerFichaPlantilla",
            fichasVacias: "textoFichasVaciasPlantilla",

            organismoHistoria: "textoOrganismoHistoriaPlantilla",
            pieHistoria: "textoPieHistoriaPlantilla"
        };

        Object.entries(camposTexto).forEach(([propiedad, id]) => {
            const valor = obtenerValor(id);

            if (valor !== undefined) {
                plantillaActual.textos[propiedad] = valor;
            }
        });
    }

    // Eliminar propiedades antiguas que ya no se utilizan.
    delete plantillaActual.usarAparienciaGeneral;
    delete plantillaActual.interfaz.columnas;
    delete plantillaActual.interfaz.formaFicha;
    delete plantillaActual.interfaz.tamanoFicha;
    delete plantillaActual.interfaz.separacion;
}


// =======================================================
// CAMBIOS DE CONFIGURACIÓN
// =======================================================

function actualizarControlesAparienciaPlantilla() {
    const heredaFichas =
        document.getElementById(
            "usarAparienciaGeneralFichasPlantilla"
        )?.checked ?? true;

    const heredaVentana =
        document.getElementById(
            "usarAparienciaGeneralExploradorPlantilla"
        )?.checked ?? true;

    const heredaTextos =
        document.getElementById(
            "usarTextosGeneralesPlantilla"
        )?.checked ?? true;

    const controlesFichas = [
        "colorFondoFichasPlantilla",
        "colorBordeFichasPlantilla",
        "colorTextoFichasPlantilla",
        "formaFichaPlantilla",
        "columnasPlantilla"
    ];

    const controlesVentana = [
        "colorPanelVentanaPlantilla",
        "colorTextoVentanaPlantilla",
        "colorAcentoVentanaPlantilla",
        "fondoImagenVentanaPlantilla",
        "quitarFondoVentanaPlantilla"
    ];

    const controlesTextos = [
        "textoEncabezadoSuperiorPlantilla",
        "textoTituloPrincipalPlantilla",
        "textoSubtituloPlantilla",

        "textoBotonIndicePlantilla",
        "textoTituloIndicePlantilla",
        "textoTituloEtiquetasPlantilla",
        "textoEtiquetaIndicePlantilla",
        "textoIndiceVacioPlantilla",
        "textoMenusVaciosPlantilla",

        "textoBotonBuscarPlantilla",
        "textoTituloBuscadorPlantilla",
        "textoEtiquetaBuscadorPlantilla",
        "textoPlaceholderBuscadorPlantilla",

        "textoIdentificadorFichaPlantilla",
        "textoBotonVerFichaPlantilla",
        "textoFichasVaciasPlantilla",

        "textoOrganismoHistoriaPlantilla",
        "textoPieHistoriaPlantilla"
    ];

    const actualizarEstado = (ids, deshabilitado) => {
        ids.forEach(id => {
            const elemento = document.getElementById(id);

            if (elemento) {
                elemento.disabled = deshabilitado;
            }
        });
    };

    actualizarEstado(controlesFichas, heredaFichas);
    actualizarEstado(controlesVentana, heredaVentana);
    actualizarEstado(controlesTextos, heredaTextos);
}

const IDS_CONFIGURACION_PLANTILLA = [
    "ordenFichasPlantilla",
    "columnasPlantilla",
    "formaFichaPlantilla",

    // Herencia y apariencia de fichas
    "usarAparienciaGeneralFichasPlantilla",
    "colorFondoFichasPlantilla",
    "colorBordeFichasPlantilla",
    "colorTextoFichasPlantilla",

    // Herencia y apariencia de ventana
    "usarAparienciaGeneralExploradorPlantilla",
    "colorPanelVentanaPlantilla",
    "colorTextoVentanaPlantilla",
    "colorAcentoVentanaPlantilla",
    "fondoImagenVentanaPlantilla",
    "quitarFondoVentanaPlantilla",

    // Herencia de textos
    "usarTextosGeneralesPlantilla",

    // Textos del explorador
    "textoEncabezadoSuperiorPlantilla",
    "textoTituloPrincipalPlantilla",
    "textoSubtituloPlantilla",

    "textoBotonIndicePlantilla",
    "textoTituloIndicePlantilla",
    "textoTituloEtiquetasPlantilla",
    "textoEtiquetaIndicePlantilla",
    "textoIndiceVacioPlantilla",
    "textoMenusVaciosPlantilla",

    "textoBotonBuscarPlantilla",
    "textoTituloBuscadorPlantilla",
    "textoEtiquetaBuscadorPlantilla",
    "textoPlaceholderBuscadorPlantilla",

    "textoIdentificadorFichaPlantilla",
    "textoBotonVerFichaPlantilla",
    "textoFichasVaciasPlantilla",

    "textoOrganismoHistoriaPlantilla",
    "textoPieHistoriaPlantilla"
];

document.addEventListener("change", function (event) {

    if (event.target.id === "fondoImagenVentanaPlantilla") {
        const archivo = event.target.files?.[0];

        if (!archivo) return;

        archivoFondoVentanaPendiente = archivo;
        rutaFondoVentanaSubidoPendiente = null;

        const urlTemporal = URL.createObjectURL(archivo);

        mostrarVistaPreviaFondoVentanaPlantilla(urlTemporal);

        guardarBorradorPlantilla();
        return;
    }

    if (!IDS_CONFIGURACION_PLANTILLA.includes(event.target.id)) {
        return;
    }


    const idsHerencia = [
        "usarAparienciaGeneralFichasPlantilla",
        "usarAparienciaGeneralExploradorPlantilla",
        "usarTextosGeneralesPlantilla"
    ];

    if (idsHerencia.includes(event.target.id)) {

        // Si se deja de heredar los textos,
        // recuperar los textos propios de la plantilla.
        if (
            event.target.id === "usarTextosGeneralesPlantilla" &&
            !event.target.checked
        ) {
            const textos = plantillaActual.textos || {};

            Object.entries(textos).forEach(([clave, valor]) => {
                const elemento = document.getElementById(
                    `${clave}Plantilla`
                );

                if (elemento) {
                    elemento.value = valor ?? "";
                }
            });
        }

        actualizarControlesAparienciaPlantilla();
    }

    leerConfiguracionInterfaz();
    actualizarVistaPreviaPlantilla();
    guardarBorradorPlantilla();
});


// =======================================================
// AUTOGUARDADO DE BORRADORES
// Utiliza el módulo window.Borradores.
// =======================================================

function obtenerClaveBorradorPlantilla() {
    if (
        !window.Borradores ||
        !window.usuarioActual?.id_usuario
    ) {
        return null;
    }

    return plantillaEditando
        ? String(plantillaEditando)
        : "nuevo";
}


function obtenerDatosBorradorPlantilla() {
    leerConfiguracionInterfaz();

    const plantillaLimpia = normalizarPlantilla(
        JSON.parse(JSON.stringify(plantillaActual))
    );

    return {
        nombre:
            document.getElementById("nombrePlantilla")?.value ?? "",

        descripcion:
            document.getElementById("descripcionPlantilla")?.value ?? "",

        activo:
            document.getElementById("activoPlantilla")?.checked ?? true,

        plantilla: plantillaLimpia
    };
}


function guardarBorradorPlantilla() {
    const modal = document.getElementById("modalPlantilla");
    const clave = obtenerClaveBorradorPlantilla();

    if (
        !modal ||
        !clave ||
        !window.Borradores ||
        window.getComputedStyle(modal).display === "none"
    ) {
        return;
    }

    try {
        const datos = obtenerDatosBorradorPlantilla();

        window.Borradores.guardar(
            "plantillas",
            clave,
            datos
        );
    } catch (error) {
        console.error("Error guardando borrador de plantilla:", error);
    }
}


function recuperarBorradorPlantilla() {
    const clave = obtenerClaveBorradorPlantilla();

    if (!clave || !window.Borradores) {
        return false;
    }

    try {
        const borrador = window.Borradores.leer(
            "plantillas",
            clave
        );

        if (!borrador?.datos) {
            return false;
        }

        const datos = borrador.datos;

        const nombre = document.getElementById("nombrePlantilla");
        const descripcion = document.getElementById("descripcionPlantilla");
        const activo = document.getElementById("activoPlantilla");

        if (nombre) {
            nombre.value = datos.nombre ?? "";
        }

        if (descripcion) {
            descripcion.value = datos.descripcion ?? "";
        }

        if (activo) {
            activo.checked = datos.activo ?? true;
        }

        plantillaActual = normalizarPlantilla(
            datos.plantilla || {}
        );

        cargarConfiguracionEnFormulario();
        mostrarCamposPlantilla();
        actualizarVistaPreviaPlantilla();

        return true;
    } catch (error) {
        console.error("Error recuperando borrador de plantilla:", error);
        return false;
    }
}


// Instalar los eventos una sola vez.
if (!window.__autoguardadoPlantillasInicializado) {
    window.__autoguardadoPlantillasInicializado = true;

    const guardarSiCorresponde = event => {
        const modal = document.getElementById("modalPlantilla");

        if (
            modal &&
            modal.contains(event.target) &&
            event.target.id !== "btnGuardarPlantilla"
        ) {
            guardarBorradorPlantilla();
        }
    };

    document.addEventListener("input", guardarSiCorresponde);
    document.addEventListener("change", guardarSiCorresponde);
}


// =======================================================
// INICIAR MÓDULO DE PLANTILLAS
// =======================================================

async function iniciarPlantillas() {
    const modulo = document.getElementById("moduloPlantillas");

    if (!modulo || modulo.dataset.plantillasInicializado === "true") {
        return;
    }

    modulo.dataset.plantillasInicializado = "true";
    await cargarTextosGeneralesPlantillas();

    modulo.addEventListener("click", function (event) {
        const boton = event.target.closest("#nuevaPlantilla");

        if (!boton) {
            return;
        }

        limpiarFormularioPlantilla();

        const modal = document.getElementById("modalPlantilla");

        if (modal) {
            modal.style.display = "flex";
        }

        if (!recuperarBorradorPlantilla()) {
            actualizarVistaPreviaPlantilla();
        }
    });
}


// =======================================================
// CERRAR MODAL DE PLANTILLA
// No elimina el borrador: permite recuperarlo después.
// =======================================================

function cerrarModalPlantilla() {
    const modal = document.getElementById("modalPlantilla");

    if (modal) {
        modal.style.display = "none";
    }

    plantillaEditando = null;
    indiceCampoEditando = null;
}


// =======================================================
// CARGAR CONFIGURACIÓN EN EL FORMULARIO
// =======================================================
function cargarConfiguracionEnFormulario() {
    plantillaActual = normalizarPlantilla(plantillaActual);

    const interfaz = plantillaActual.interfaz;
    const apariencia = plantillaActual.apariencia;
    const ventana = plantillaActual.ventana;

    const textos =
        plantillaActual.usarTextosGenerales && textosGeneralesPlantillas
            ? textosGeneralesPlantillas
            : plantillaActual.textos;

    const asignarValor = (id, valor) => {
        const elemento = document.getElementById(id);

        if (elemento && valor !== undefined && valor !== null) {
            elemento.value = valor;
        }
    };

    const asignarMarcado = (id, valor) => {
        const elemento = document.getElementById(id);

        if (elemento) {
            elemento.checked = Boolean(valor);
        }
    };

    // INTERFAZ
    asignarValor(
        "ordenFichasPlantilla",
        interfaz.ordenFichas || "titulo_asc"
    );

    // APARIENCIA DE LAS FICHAS
    asignarValor("columnasPlantilla", apariencia.columnas);
    asignarValor("formaFichaPlantilla", apariencia.forma);


    asignarValor(
        "colorFondoFichasPlantilla",
        apariencia.colorFondo
    );

    asignarValor(
        "colorBordeFichasPlantilla",
        apariencia.colorBorde
    );

    asignarValor(
        "colorTextoFichasPlantilla",
        apariencia.colorTexto
    );

    // APARIENCIA DE LA VENTANA
    asignarValor("colorPanelVentanaPlantilla", ventana.colorPanel);
    asignarValor("colorTextoVentanaPlantilla", ventana.colorTexto);
    asignarValor("colorAcentoVentanaPlantilla", ventana.colorAcento);

    mostrarVistaPreviaFondoVentanaPlantilla(ventana.fondoImagen);

    // TEXTOS DEL EXPLORADOR
    const camposTexto = {
        encabezadoSuperior: "textoEncabezadoSuperiorPlantilla",
        tituloPrincipal: "textoTituloPrincipalPlantilla",
        subtitulo: "textoSubtituloPlantilla",

        botonIndice: "textoBotonIndicePlantilla",
        tituloIndice: "textoTituloIndicePlantilla",
        tituloEtiquetas: "textoTituloEtiquetasPlantilla",
        etiquetaIndice: "textoEtiquetaIndicePlantilla",
        indiceVacio: "textoIndiceVacioPlantilla",
        menusVacios: "textoMenusVaciosPlantilla",


        botonBuscar: "textoBotonBuscarPlantilla",
        tituloBuscador: "textoTituloBuscadorPlantilla",
        etiquetaBuscador: "textoEtiquetaBuscadorPlantilla",
        placeholderBuscador: "textoPlaceholderBuscadorPlantilla",

        identificadorFicha: "textoIdentificadorFichaPlantilla",
        botonVerFicha: "textoBotonVerFichaPlantilla",
        fichasVacias: "textoFichasVaciasPlantilla",

        organismoHistoria: "textoOrganismoHistoriaPlantilla",
        pieHistoria: "textoPieHistoriaPlantilla"
    };

    Object.entries(camposTexto).forEach(([propiedad, id]) => {
        asignarValor(id, textos[propiedad]);
    });

    // HERENCIAS INDEPENDIENTES
    asignarMarcado(
        "usarAparienciaGeneralFichasPlantilla",
        plantillaActual.usarAparienciaGeneralFichas
    );

    asignarMarcado(
        "usarAparienciaGeneralExploradorPlantilla",
        plantillaActual.usarAparienciaGeneralExplorador
    );

    asignarMarcado(
        "usarTextosGeneralesPlantilla",
        plantillaActual.usarTextosGenerales
    );

    actualizarControlesAparienciaPlantilla();
}

// =======================================================
// LIMPIAR FORMULARIO PARA UNA NUEVA PLANTILLA
// No elimina el borrador anterior.
// =======================================================

function limpiarFormularioPlantilla() {
    plantillaEditando = null;
    indiceCampoEditando = null;
    archivoFondoVentanaPendiente = null;
    rutaFondoVentanaSubidoPendiente = null;

    const inputFondo = document.getElementById(
        "fondoImagenVentanaPlantilla"
    );

    if (inputFondo) {
        inputFondo.value = "";
    }

    plantillaActual = crearPlantillaDefault();

    const titulo = document.getElementById("tituloModalPlantilla");
    const nombre = document.getElementById("nombrePlantilla");
    const descripcion = document.getElementById("descripcionPlantilla");
    const activo = document.getElementById("activoPlantilla");

    if (titulo) {
        titulo.textContent = "Nueva plantilla";
    }

    if (nombre) {
        nombre.value = "";
    }

    if (descripcion) {
        descripcion.value = "";
    }

    if (activo) {
        activo.checked = true;
    }

    cargarConfiguracionEnFormulario();
    mostrarCamposPlantilla();
    actualizarVistaPreviaPlantilla();
}


// =======================================================
// VISTA PREVIA DEL FONDO DE LA VENTANA
// =======================================================

function mostrarVistaPreviaFondoVentanaPlantilla(ruta) {
    const contenedor = document.getElementById(
        "vistaPreviaFondoVentanaPlantilla"
    );

    const imagen = document.getElementById(
        "imagenFondoVentanaPlantilla"
    );

    if (!contenedor || !imagen) return;

    if (!ruta) {
        imagen.removeAttribute("src");
        contenedor.hidden = true;
        return;
    }

    const url = /^(https?:\/\/|blob:)/i.test(ruta)
        ? ruta
        : "/" + ruta.replace(/^\/+/, "");

    imagen.src = url;
    contenedor.hidden = false;
}
// =======================================================
// CAMPOS DINÁMICOS
// =======================================================

function abrirNuevoCampo() {
    indiceCampoEditando = null;

    const etiqueta = document.getElementById("etiquetaCampo");
    const nombre = document.getElementById("nombreCampo");
    const tipo = document.getElementById("tipoCampo");

    if (etiqueta) etiqueta.value = "";
    if (nombre) nombre.value = "";
    if (tipo) tipo.value = "text";

    const mostrarTarjeta = document.getElementById("mostrarTarjetaCampo");
    const mostrarHistoria = document.getElementById("mostrarHistoriaCampo");

    if (mostrarTarjeta) mostrarTarjeta.checked = true;
    if (mostrarHistoria) mostrarHistoria.checked = true;

    const modal = document.getElementById("modalCampoPlantilla");

    if (modal) {
        modal.style.display = "flex";
    }
}


function cerrarCampoPlantilla() {
    const modal = document.getElementById("modalCampoPlantilla");

    if (modal) {
        modal.style.display = "none";
    }
}


function guardarCampo() {
    const etiqueta =
        document.getElementById("etiquetaCampo")?.value.trim() ?? "";

    const nombre =
        document.getElementById("nombreCampo")?.value.trim() ?? "";

    const tipo =
        document.getElementById("tipoCampo")?.value ?? "text";

    const mostrarTarjeta =
        document.getElementById("mostrarTarjetaCampo")?.checked ?? true;

    const mostrarHistoria =
        document.getElementById("mostrarHistoriaCampo")?.checked ?? true;

    if (!etiqueta || !nombre) {
        mostrarMensajePlantilla(
            "Debés completar la etiqueta y el nombre interno del campo antes de guardar."
        );
        return;
    }

    const campo = {
        etiqueta,
        nombre,
        tipo,
        mostrarTarjeta,
        mostrarHistoria
    };

    if (!plantillaActual.estructura) {
        plantillaActual.estructura = { campos: [] };
    }

    if (!Array.isArray(plantillaActual.estructura.campos)) {
        plantillaActual.estructura.campos = [];
    }

    if (indiceCampoEditando === null) {
        plantillaActual.estructura.campos.push(campo);
    } else {
        plantillaActual.estructura.campos[indiceCampoEditando] = campo;
    }

    cerrarCampoPlantilla();
    mostrarCamposPlantilla();
    actualizarVistaPreviaPlantilla();
    guardarBorradorPlantilla();
}


function mostrarCamposPlantilla() {
    const lista = document.getElementById("listaCamposPlantilla");

    if (!lista) {
        return;
    }

    lista.innerHTML = "";

    const campos = plantillaActual?.estructura?.campos || [];

    if (campos.length === 0) {
        lista.innerHTML = "<p>No hay campos agregados.</p>";
        return;
    }

    campos.forEach((campo, indice) => {
        const item = document.createElement("div");
        item.className = "item-campo";

        const informacion = document.createElement("div");

        const etiqueta = document.createElement("strong");
        etiqueta.textContent = campo.etiqueta || campo.nombre || "Campo";

        const nombre = document.createElement("small");
        nombre.textContent = campo.nombre || "";

        const tipo = document.createElement("small");
        tipo.textContent = campo.tipo || "text";

        informacion.append(
            etiqueta,
            document.createElement("br"),
            nombre,
            document.createElement("br"),
            tipo
        );

        const acciones = document.createElement("div");

        // Subir campo
        const botonSubir = document.createElement("button");
        botonSubir.type = "button";
        botonSubir.className = "btn-editar-plantilla";
        botonSubir.textContent = "↑ Subir";
        botonSubir.disabled = indice === 0;
        botonSubir.title = "Mover campo hacia arriba";
        botonSubir.addEventListener("click", () => {
            moverCampoPlantilla(indice, -1);
        });

        // Bajar campo
        const botonBajar = document.createElement("button");
        botonBajar.type = "button";
        botonBajar.className = "btn-editar-plantilla";
        botonBajar.textContent = "↓ Bajar";
        botonBajar.disabled = indice === campos.length - 1;
        botonBajar.title = "Mover campo hacia abajo";
        botonBajar.addEventListener("click", () => {
            moverCampoPlantilla(indice, 1);
        });

        // Editar campo
        const botonEditar = document.createElement("button");
        botonEditar.type = "button";
        botonEditar.className = "btn-editar-plantilla";
        botonEditar.textContent = "Editar";
        botonEditar.addEventListener("click", () => editarCampo(indice));

        // Eliminar campo
        const botonEliminar = document.createElement("button");
        botonEliminar.type = "button";
        botonEliminar.className = "btn-eliminar-plantilla";
        botonEliminar.textContent = "Eliminar";
        botonEliminar.addEventListener("click", () => eliminarCampo(indice));

        acciones.append(
            botonSubir,
            botonBajar,
            botonEditar,
            botonEliminar
        );

        item.append(informacion, acciones);
        lista.appendChild(item);
    });
}


function moverCampoPlantilla(indice, direccion) {
    const campos = plantillaActual?.estructura?.campos;

    if (!Array.isArray(campos)) {
        return;
    }

    const nuevoIndice = indice + direccion;

    if (nuevoIndice < 0 || nuevoIndice >= campos.length) {
        return;
    }

    // Intercambiar la posición de los campos.
    [campos[indice], campos[nuevoIndice]] = [
        campos[nuevoIndice],
        campos[indice]
    ];

    // Actualizar la lista y la vista previa.
    mostrarCamposPlantilla();
    actualizarVistaPreviaPlantilla();

    // Guardar el nuevo orden en el borrador.
    guardarBorradorPlantilla();
}


function editarCampo(indice) {
    const campo = plantillaActual?.estructura?.campos?.[indice];

    if (!campo) {
        return;
    }

    indiceCampoEditando = indice;

    const etiqueta = document.getElementById("etiquetaCampo");
    const nombre = document.getElementById("nombreCampo");
    const tipo = document.getElementById("tipoCampo");
    const mostrarTarjeta = document.getElementById("mostrarTarjetaCampo");
    const mostrarHistoria = document.getElementById("mostrarHistoriaCampo");

    if (etiqueta) etiqueta.value = campo.etiqueta || "";
    if (nombre) nombre.value = campo.nombre || "";
    if (tipo) tipo.value = campo.tipo || "text";

    if (mostrarTarjeta) {
        mostrarTarjeta.checked = campo.mostrarTarjeta ?? true;
    }

    if (mostrarHistoria) {
        mostrarHistoria.checked = campo.mostrarHistoria ?? true;
    }

    const modal = document.getElementById("modalCampoPlantilla");

    if (modal) {
        modal.style.display = "flex";
    }
}


function eliminarCampo(indice) {
    campoEliminar = indice;

    const modal = document.getElementById("modalEliminarCampo");

    if (modal) {
        modal.style.display = "flex";
    }
}


function cerrarEliminarCampoPlantilla() {
    campoEliminar = null;

    const modal = document.getElementById("modalEliminarCampo");

    if (modal) {
        modal.style.display = "none";
    }
}


function confirmarEliminarCampo() {
    if (campoEliminar === null) {
        return;
    }

    plantillaActual.estructura.campos.splice(campoEliminar, 1);

    mostrarCamposPlantilla();
    actualizarVistaPreviaPlantilla();
    guardarBorradorPlantilla();

    cerrarEliminarCampoPlantilla();
}


// =======================================================
// VISTA PREVIA EN EL FORMULARIO
// =======================================================
function actualizarVistaPreviaPlantilla() {
    const contenedor = document.getElementById("vistaPreviaPlantilla");

    if (!contenedor) {
        return;
    }

    leerConfiguracionInterfaz();

    const plantilla = normalizarPlantilla(plantillaActual);
    const apariencia = plantilla.apariencia;
    const campos = plantilla.estructura.campos;

    contenedor.innerHTML = "";

    // HERENCIAS INDEPENDIENTES
    const seccionesHeredadas = [];

    if (plantilla.usarAparienciaGeneralFichas) {
        seccionesHeredadas.push("fichas");
    }

    if (plantilla.usarAparienciaGeneralExplorador) {
        seccionesHeredadas.push("ventana del explorador");
    }

    if (plantilla.usarTextosGenerales) {
        seccionesHeredadas.push("textos");
    }

    if (seccionesHeredadas.length > 0) {
        const aviso = document.createElement("div");
        aviso.className = "aviso-apariencia-general";
        aviso.textContent =
            `Esta plantilla hereda de TODOS: ${seccionesHeredadas.join(", ")}.`;

        contenedor.appendChild(aviso);
    }

    const preview = document.createElement("div");
    preview.className = "preview-interfaz";

    preview.style.setProperty(
        "--preview-color-fondo",
        apariencia.colorFondo
    );

    preview.style.setProperty(
        "--preview-color-borde",
        apariencia.colorBorde
    );

    preview.style.setProperty(
        "--preview-color-texto",
        apariencia.colorTexto
    );

    preview.style.backgroundColor = apariencia.colorFondo;
    preview.style.color = apariencia.colorTexto;

    // ENCABEZADO
    const encabezado = document.createElement("div");
    encabezado.className = "preview-encabezado";

    const titulo = document.createElement("h3");
    titulo.textContent = "Ejemplo de menú";
    titulo.style.color = apariencia.colorTexto;

    encabezado.appendChild(titulo);

    const buscador = document.createElement("div");
    buscador.className = "preview-buscador";
    buscador.textContent = "⌕  Buscar fichas...";
    encabezado.appendChild(buscador);

    preview.appendChild(encabezado);

    // ÍNDICE
    const indice = document.createElement("div");
    indice.className = "preview-indice";
    indice.textContent = "ÍNDICE DE FICHAS";
    preview.appendChild(indice);

    // TARJETAS
    const tarjetas = document.createElement("div");
    tarjetas.className = "preview-tarjetas";
    tarjetas.style.display = "grid";

    tarjetas.style.gridTemplateColumns =
        apariencia.columnas === 0
            ? "repeat(auto-fit, minmax(120px, 1fr))"
            : `repeat(${apariencia.columnas}, minmax(0, 1fr))`;

    const tarjeta = document.createElement("article");
    tarjeta.className = "preview-tarjeta";

    tarjeta.style.borderRadius =
        apariencia.forma === "redondeada"
            ? "22px"
            : apariencia.forma === "cuadrada"
                ? "4px"
                : "0";

    tarjeta.style.borderColor = apariencia.colorBorde;
    tarjeta.style.backgroundColor = apariencia.colorFondo;
    tarjeta.style.color = apariencia.colorTexto;

    if (apariencia.forma === "cuadrada") {
        tarjeta.style.aspectRatio = "1 / 1";
    }

    // IMAGEN
    const imagen = document.createElement("div");
    imagen.className = "preview-imagen";

    const img = document.createElement("img");
    img.src = "/imagenes/default.png";
    img.alt = "Imagen de ejemplo";
    img.onerror = function () {
        this.style.display = "none";
    };

    imagen.appendChild(img);
    tarjeta.appendChild(imagen);

    // TÍTULO
    const tituloFicha = document.createElement("h4");
    tituloFicha.textContent = "Título de ejemplo";
    tituloFicha.style.color = apariencia.colorTexto;

    tarjeta.appendChild(tituloFicha);

    // RESUMEN
    const resumen = document.createElement("p");
    resumen.textContent = "Aquí se mostrará el resumen de la ficha.";
    tarjeta.appendChild(resumen);

    // ETIQUETAS
    const etiquetas = document.createElement("div");
    etiquetas.className = "preview-etiquetas";
    etiquetas.textContent = "Etiqueta de ejemplo";
    tarjeta.appendChild(etiquetas);

    // CAMPOS DINÁMICOS
    campos
        .filter(campo => campo.mostrarTarjeta ?? true)
        .forEach(campo => {
            const campoPreview = document.createElement("div");
            campoPreview.className = "preview-campo";

            const etiqueta = document.createElement("label");
            etiqueta.textContent =
                campo.etiqueta || campo.nombre || "Campo";

            campoPreview.appendChild(etiqueta);

            if (campo.tipo === "textarea") {
                const control = document.createElement("textarea");
                control.disabled = true;
                control.placeholder = campo.etiqueta || "";
                campoPreview.appendChild(control);
            } else {
                const control = document.createElement("input");

                control.type = [
                    "text", "date", "number", "email", "url"
                ].includes(campo.tipo)
                    ? campo.tipo
                    : "text";

                control.disabled = true;
                control.placeholder = campo.etiqueta || "";
                campoPreview.appendChild(control);
            }

            tarjeta.appendChild(campoPreview);
        });

    tarjetas.appendChild(tarjeta);
    preview.appendChild(tarjetas);

    // INFORMACIÓN TÉCNICA
    const configuracion = document.createElement("small");
    configuracion.className = "preview-configuracion";

    configuracion.textContent =
        `Columnas: ${
            apariencia.columnas === 0
                ? "Automáticas"
                : apariencia.columnas
        } | Orden: ${plantilla.interfaz.ordenFichas}`;

    preview.appendChild(configuracion);
    contenedor.appendChild(preview);
}
// =======================================================
// GUARDAR PLANTILLA
// =======================================================

async function guardarPlantilla() {
    leerConfiguracionInterfaz();

    const nombre =
        document.getElementById("nombrePlantilla")?.value.trim() ?? "";

    const descripcion =
        document.getElementById("descripcionPlantilla")?.value.trim() ?? "";

    const activo =
        document.getElementById("activoPlantilla")?.checked ?? true;

    if (!nombre) {
        mostrarMensajePlantilla(
            "Debés completar el nombre de la plantilla antes de guardar."
        );
        return;
    }

    const claveBorrador = obtenerClaveBorradorPlantilla();
    const estabaEditando = Boolean(plantillaEditando);

    try {
        // 1. Crear la plantilla si todavía no tiene ID.
        if (!plantillaEditando) {
            const respuestaCrear = await window.fetchProtegido(
                "/api/plantillas",
                {
                    method: "POST",
                    headers: {
                        "Content-Type": "application/json"
                    },
                    body: JSON.stringify({
                        nombre,
                        descripcion,
                        activo: activo ? 1 : 0,
                        plantilla_json: JSON.stringify(
                            normalizarPlantilla(plantillaActual)
                        )
                    })
                }
            );

            const resultadoCrear = await respuestaCrear.json();

            if (!respuestaCrear.ok) {
                throw new Error(
                    resultadoCrear.error || "No se pudo crear la plantilla."
                );
            }

            if (!resultadoCrear.id_plantilla) {
                throw new Error(
                    "La plantilla se creó, pero no se recibió su identificador."
                );
            }

            // Conservar el ID para que un reintento no cree otra plantilla.
            plantillaEditando = resultadoCrear.id_plantilla;

            // Trasladar el borrador de "nuevo" al ID definitivo.
            if (claveBorrador && window.Borradores) {
                window.Borradores.guardar(
                    "plantillas",
                    String(plantillaEditando),
                    obtenerDatosBorradorPlantilla()
                );
            }
        }

        const idPlantilla = plantillaEditando;

        // 2. Subir la imagen solamente si todavía no tenemos su ruta.
        if (
            archivoFondoVentanaPendiente &&
            !rutaFondoVentanaSubidoPendiente
        ) {
            const formulario = new FormData();

            formulario.append(
                "imagen",
                archivoFondoVentanaPendiente
            );

            const respuestaImagen = await window.fetchProtegido(
                `/api/plantillas/${idPlantilla}/ventana/fondo`,
                {
                    method: "POST",
                    body: formulario
                }
            );

            const resultadoImagen = await respuestaImagen.json();

            if (!respuestaImagen.ok || !resultadoImagen.fondoImagen) {
                throw new Error(
                    resultadoImagen.error ||
                    "No se pudo subir la imagen de fondo."
                );
            }

            rutaFondoVentanaSubidoPendiente =
                resultadoImagen.fondoImagen;
        }

        // 3. Incorporar la ruta definitiva al JSON.
        if (rutaFondoVentanaSubidoPendiente) {
            plantillaActual.ventana.fondoImagen =
                rutaFondoVentanaSubidoPendiente;
        }

        // 4. Guardar la configuración completa.
        const datos = {
            nombre,
            descripcion,
            activo: activo ? 1 : 0,
            plantilla_json: JSON.stringify(
                normalizarPlantilla(plantillaActual)
            )
        };

        const respuestaFinal = await window.fetchProtegido(
            `/api/plantillas/${idPlantilla}`,
            {
                method: "PUT",
                headers: {
                    "Content-Type": "application/json"
                },
                body: JSON.stringify(datos)
            }
        );

        const resultadoFinal = await respuestaFinal.json();

        if (!respuestaFinal.ok) {
            throw new Error(
                resultadoFinal.error ||
                "No se pudo guardar la configuración de la plantilla."
            );
        }

        // 5. Eliminar borradores únicamente cuando todo terminó bien.
        if (window.Borradores) {
            if (claveBorrador) {
                window.Borradores.eliminar(
                    "plantillas",
                    claveBorrador
                );
            }

            if (idPlantilla) {
                window.Borradores.eliminar(
                    "plantillas",
                    String(idPlantilla)
                );
            }
        }

        archivoFondoVentanaPendiente = null;
        rutaFondoVentanaSubidoPendiente = null;

        const inputFondo = document.getElementById(
            "fondoImagenVentanaPlantilla"
        );

        if (inputFondo) {
            inputFondo.value = "";
        }

        cerrarModalPlantilla();

        mostrarMensajePlantilla(
            estabaEditando
                ? "Plantilla actualizada correctamente."
                : "Plantilla creada correctamente."
        );

        await cargarPlantillas();

    } catch (error) {
        console.error("Error guardando plantilla:", error);

        // Conservar los cambios para permitir reintentar.
        guardarBorradorPlantilla();

        mostrarMensajePlantilla(
            `No se pudo completar el guardado: ${error.message}. ` +
            "Tus cambios se conservaron; podés volver a intentarlo."
        );
    }
}



// =======================================================
// CARGAR PLANTILLAS GUARDADAS
// =======================================================

async function cargarPlantillas() {
    try {
        const respuesta = await window.fetchProtegido("/api/plantillas");

        if (!respuesta.ok) {
            throw new Error("No se pudieron cargar las plantillas.");
        }

        const plantillas = await respuesta.json();
        const contenedor = document.getElementById("gridPlantillas");

        if (!contenedor) {
            return;
        }

        contenedor.innerHTML = "";

        plantillas.forEach(plantilla => {
            let datos = {};

            try {
                datos = typeof plantilla.plantilla_json === "string"
                    ? JSON.parse(plantilla.plantilla_json)
                    : plantilla.plantilla_json || {};
            } catch (error) {
                console.error(
                    "Error leyendo la configuración de una plantilla:",
                    error
                );
            }

            const campos = datos.estructura?.campos || [];
            const tarjeta = document.createElement("article");

            const plantillaActiva =
                plantilla.activo === 1 ||
                plantilla.activo === true ||
                plantilla.activo === "1";

            tarjeta.className = plantillaActiva
                ? "tarjeta-plantilla"
                : "tarjeta-plantilla plantilla-inactiva";

            tarjeta.dataset.idPlantilla = String(plantilla.id_plantilla);

            const informacion = document.createElement("div");
            informacion.className = "info-plantilla";

            const titulo = document.createElement("h3");
            titulo.textContent = plantilla.nombre || "Plantilla sin nombre";

            const descripcion = document.createElement("p");
            descripcion.textContent = plantilla.descripcion || "-";

            const cantidadCampos = document.createElement("small");
            cantidadCampos.textContent =
                `${campos.length} campo${campos.length !== 1 ? "s" : ""}`;

            const salto = document.createElement("br");

            const estado = document.createElement("small");
            estado.textContent = plantillaActiva ? "Activa" : "Inactiva";

            const acciones = document.createElement("div");
            acciones.className = "acciones-plantilla";

            const botonVista = document.createElement("button");
            botonVista.type = "button";
            botonVista.className = "btn-vista-plantilla";
            botonVista.textContent = "Vista previa";
            botonVista.addEventListener("click", () => {
                vistaPreviaPlantilla(plantilla.id_plantilla);
            });

            const botonEditar = document.createElement("button");
            botonEditar.type = "button";
            botonEditar.className = "btn-editar-plantilla";
            botonEditar.textContent = "Editar";
            botonEditar.addEventListener("click", () => {
                editarPlantilla(plantilla.id_plantilla);
            });

            const botonEliminar = document.createElement("button");
            botonEliminar.type = "button";
            botonEliminar.className = "btn-eliminar-plantilla";
            botonEliminar.textContent = "Eliminar";
            botonEliminar.addEventListener("click", () => {
                abrirEliminarPlantilla(plantilla.id_plantilla);
            });

            acciones.append(botonVista, botonEditar, botonEliminar);

            informacion.append(
                titulo,
                descripcion,
                cantidadCampos,
                salto,
                estado,
                acciones
            );

            tarjeta.appendChild(informacion);
            contenedor.appendChild(tarjeta);
        });
    } catch (error) {
        console.error("Error cargando plantillas:", error);
        mostrarMensajePlantilla("No se pudieron cargar las plantillas.");
    }
}


// =======================================================
// VISTA PREVIA DE UNA PLANTILLA GUARDADA
// Se conserva esta función para el botón "Vista previa".
// =======================================================
async function vistaPreviaPlantilla(id) {
    try {
        const respuesta = await window.fetchProtegido(
            `/api/plantillas/${id}`
        );

        if (!respuesta.ok) {
            throw new Error("No se pudo obtener la plantilla.");
        }

        const plantilla = await respuesta.json();

        const datos = normalizarPlantilla(
            typeof plantilla.plantilla_json === "string"
                ? JSON.parse(plantilla.plantilla_json)
                : plantilla.plantilla_json || {}
        );

        const contenedor =
            document.getElementById("contenidoVistaPlantilla");

        if (!contenedor) {
            return;
        }

        contenedor.innerHTML = "";

        // TÍTULO Y DESCRIPCIÓN
        const titulo = document.createElement("h3");
        titulo.textContent = plantilla.nombre || "Plantilla";

        const descripcion = document.createElement("p");
        descripcion.textContent = plantilla.descripcion || "";

        contenedor.append(titulo, descripcion);

        // HERENCIAS INDEPENDIENTES
        const seccionesHeredadas = [];

        if (datos.usarAparienciaGeneralFichas) {
            seccionesHeredadas.push("fichas");
        }

        if (datos.usarAparienciaGeneralExplorador) {
            seccionesHeredadas.push("ventana del explorador");
        }

        if (datos.usarTextosGenerales) {
            seccionesHeredadas.push("textos");
        }

        if (seccionesHeredadas.length > 0) {
            const aviso = document.createElement("div");
            aviso.className = "aviso-apariencia-general";
            aviso.textContent =
                `Esta plantilla hereda de TODOS: ${seccionesHeredadas.join(", ")}.`;

            contenedor.appendChild(aviso);
        }

        const separador = document.createElement("hr");
        contenedor.appendChild(separador);

        const apariencia = datos.apariencia;
        const campos = datos.estructura.campos;

        // CONTENEDOR DE LA FICHA
        const ficha = document.createElement("article");
        ficha.className = "preview-tarjeta";

        ficha.style.backgroundColor = apariencia.colorFondo;
        ficha.style.color = apariencia.colorTexto;
        ficha.style.borderColor = apariencia.colorBorde;

        ficha.style.borderRadius =
            apariencia.forma === "redondeada"
                ? "22px"
                : apariencia.forma === "cuadrada"
                    ? "4px"
                    : "0";

        if (apariencia.forma === "cuadrada") {
            ficha.style.aspectRatio = "1 / 1";
        }

        // IMAGEN
        const imagenContenedor = document.createElement("div");
        imagenContenedor.className = "preview-imagen";

        const imagen = document.createElement("img");
        imagen.src = "/imagenes/default.png";
        imagen.alt = "Imagen de ejemplo";
        imagen.width = 150;
        imagen.onerror = function () {
            this.style.display = "none";
        };

        imagenContenedor.appendChild(imagen);
        ficha.appendChild(imagenContenedor);

        // TÍTULO
        const tituloFicha = document.createElement("h2");
        tituloFicha.textContent = "Título de ejemplo";
        tituloFicha.style.color = apariencia.colorTexto;
        ficha.appendChild(tituloFicha);

        // RESUMEN
        const resumen = document.createElement("p");
        resumen.textContent =
            "Este es un resumen de ejemplo de la ficha.";

        ficha.appendChild(resumen);

        // ETIQUETAS
        const etiquetas = document.createElement("p");
        etiquetas.className = "preview-etiquetas";
        etiquetas.textContent = "Etiqueta de ejemplo";

        ficha.appendChild(etiquetas);

        // CAMPOS DINÁMICOS
        campos
            .filter(campo => campo.mostrarHistoria ?? true)
            .forEach(campo => {
                const bloque = document.createElement("div");
                bloque.className = "campo-preview";

                const etiqueta = document.createElement("label");
                etiqueta.textContent =
                    campo.etiqueta || campo.nombre || "Campo";

                bloque.appendChild(etiqueta);

                const valor = document.createElement("p");
                valor.textContent = "Contenido de ejemplo";

                bloque.appendChild(valor);
                ficha.appendChild(bloque);
            });

        contenedor.appendChild(ficha);

        // INFORMACIÓN TÉCNICA
        const informacionTecnica = document.createElement("small");

        informacionTecnica.textContent =
            `Columnas: ${
                apariencia.columnas === 0
                    ? "Automáticas"
                    : apariencia.columnas
            } | Orden: ${datos.interfaz.ordenFichas}`;

        contenedor.appendChild(informacionTecnica);

        // ABRIR MODAL
        const modal = document.getElementById("modalVistaPlantilla");

        if (modal) {
            modal.style.display = "flex";
        }
    } catch (error) {
        console.error("Error mostrando vista previa:", error);

        mostrarMensajePlantilla(
            "No se pudo mostrar la vista previa de la plantilla."
        );
    }
}


function cerrarPreviewPlantilla() {
    const modal = document.getElementById("modalVistaPlantilla");

    if (modal) {
        modal.style.display = "none";
    }
}


// =======================================================
// EDITAR PLANTILLA
// =======================================================

async function editarPlantilla(id) {
    try {

        archivoFondoVentanaPendiente = null;
        rutaFondoVentanaSubidoPendiente = null;
        const respuesta = await window.fetchProtegido(
            `/api/plantillas/${id}`
        );

        if (!respuesta.ok) {
            throw new Error("No se pudo obtener la plantilla.");
        }

        const plantilla = await respuesta.json();

        plantillaEditando = id;

        plantillaActual = normalizarPlantilla(
            typeof plantilla.plantilla_json === "string"
                ? JSON.parse(plantilla.plantilla_json)
                : plantilla.plantilla_json || {}
        );

        const titulo = document.getElementById("tituloModalPlantilla");
        const nombre = document.getElementById("nombrePlantilla");
        const descripcion = document.getElementById("descripcionPlantilla");
        const activo = document.getElementById("activoPlantilla");

        if (titulo) titulo.textContent = "Editar plantilla";
        if (nombre) nombre.value = plantilla.nombre || "";
        if (descripcion) descripcion.value = plantilla.descripcion || "";

        if (activo) {
            activo.checked = plantilla.activo == 1;
        }

        cargarConfiguracionEnFormulario();
        mostrarCamposPlantilla();
        actualizarVistaPreviaPlantilla();

        const modal = document.getElementById("modalPlantilla");

        if (modal) {
            modal.style.display = "flex";
        }

        // Si existe un borrador de esta plantilla, recuperarlo.
        recuperarBorradorPlantilla();
    } catch (error) {
        console.error("Error editando plantilla:", error);

        mostrarMensajePlantilla("No se pudo abrir la plantilla para editar.");
    }
}


// =======================================================
// ELIMINAR PLANTILLA
// =======================================================

function abrirEliminarPlantilla(id) {
    plantillaEliminar = id;

    const modal = document.getElementById("modalEliminarPlantilla");

    if (modal) {
        modal.style.display = "flex";
    }
}


function cerrarEliminarPlantilla() {
    plantillaEliminar = null;

    const modal = document.getElementById("modalEliminarPlantilla");

    if (modal) {
        modal.style.display = "none";
    }
}


async function confirmarEliminarPlantilla() {
    if (plantillaEliminar === null) {
        return;
    }

    try {
        const respuesta = await window.fetchProtegido(
            `/api/plantillas/${plantillaEliminar}`,
            {
                method: "DELETE"
            }
        );

        const resultado = await respuesta.json();

        if (!respuesta.ok) {
            mostrarMensajePlantilla(
                resultado.error || "No se pudo eliminar la plantilla."
            );
            return;
        }

        cerrarEliminarPlantilla();
        await cargarPlantillas();

        mostrarMensajePlantilla("Plantilla eliminada correctamente.");
    } catch (error) {
        console.error("Error eliminando plantilla:", error);

        mostrarMensajePlantilla(
            "Ocurrió un error al eliminar la plantilla."
        );
    }
}


// =======================================================
// MENSAJES
// =======================================================

function mostrarMensajePlantilla(mensaje) {
    const texto = document.getElementById("textoMensajePlantilla");
    const modal = document.getElementById("modalMensajePlantilla");

    if (texto) {
        texto.textContent = mensaje;
    }

    if (modal) {
        modal.style.display = "flex";
    }
}


function cerrarMensajePlantilla() {
    const modal = document.getElementById("modalMensajePlantilla");

    if (modal) {
        modal.style.display = "none";
    }

    plantillaEliminar = null;
}


// =======================================================
// EVENTOS DE BOTONES
// =======================================================

document.addEventListener("click", function (event) {
    const boton = event.target.closest("button");

    if (!boton) {
        return;
    }

    switch (boton.id) {
        case "btnGuardarPlantilla":
            guardarPlantilla();
            break;

        case "btnNuevoCampo":
            abrirNuevoCampo();
            break;

        case "btnGuardarCampo":
            guardarCampo();
            break;

                case "quitarFondoVentanaPlantilla":
                    archivoFondoVentanaPendiente = null;
                    rutaFondoVentanaSubidoPendiente = null;

                    plantillaActual.ventana.fondoImagen = null;

                    const inputFondo = document.getElementById(
                        "fondoImagenVentanaPlantilla"
                    );

                    if (inputFondo) {
                        inputFondo.value = "";
                    }

                    mostrarVistaPreviaFondoVentanaPlantilla(null);
                    guardarBorradorPlantilla();
                    break;
    }
});


// =======================================================
// CERRAR MODALES AL HACER CLIC EN EL FONDO
// =======================================================

document.addEventListener("click", function (event) {
    const modal = event.target;

    if (
        modal instanceof HTMLElement &&
        modal.classList.contains("modal-plantilla")
    ) {
        modal.style.display = "none";
    }
});