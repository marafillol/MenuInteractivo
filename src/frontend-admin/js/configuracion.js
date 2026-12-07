// =========================================================
// CONFIGURACIÓN GENERAL
// Museo Malvinas
//
// Esta configuración maneja solamente:
// • Orientación del tótem
// • Tiempo de inactividad
// =========================================================


async function leerRespuestaConfiguracion(respuesta){

    const contenido = await respuesta.text();

    try{

        return JSON.parse(contenido);

    }catch(error){

        throw new Error(
            "La configuración no recibió una respuesta válida del servidor. Recargá la página e iniciá nuevamente la aplicación."
        );

    }

}


// =========================================================
// CONFIGURACIÓN DEL VISITANTE
// =========================================================

async function cargarConfiguracionEstilo(){

    const respuesta = await window.fetchProtegido(
        "/api/configuracion/estilo-visitante"
    );

    const configuracion =
        await leerRespuestaConfiguracion(respuesta);

    if(!respuesta.ok){

        throw new Error(
            configuracion.error ||
            "No se pudo cargar la configuración."
        );

    }


    // -----------------------------------------------------
    // ORIENTACIÓN DEL TÓTEM
    // -----------------------------------------------------

    const selectTotem =
        document.getElementById(
            "orientacionTotemConfiguracion"
        );

    if(selectTotem){

        selectTotem.value =
            configuracion.orientacionTotem ||
            localStorage.getItem("totemMode") ||
            "horizontal";

    }


    // -----------------------------------------------------
    // TIEMPO DE INACTIVIDAD (segundos, 0 = desactivado)
    // -----------------------------------------------------

    const inputInactividad =
        document.getElementById(
            "tiempoInactividadConfiguracion"
        );

    if(inputInactividad){

        inputInactividad.value =
            configuracion.tiempoInactividad ?? 0;

    }

}


// =========================================================
// MENSAJE DE CONFIGURACIÓN
// =========================================================

function mostrarMensajeConfiguracion(
    mensaje,
    esError = false
){

    const elemento =
        document.getElementById(
            "mensajeConfiguracion"
        );

    if(!elemento){

        return;

    }

    elemento.textContent = mensaje;

    elemento.style.color =
        esError
            ? "#8b3a3a"
            : "#163A61";

}


// =========================================================
// GUARDAR CONFIGURACIÓN DEL VISITANTE
// =========================================================

async function guardarConfiguracionEstilo(evento){

    evento.preventDefault();


    // -----------------------------------------------------
    // ORIENTACIÓN DEL TÓTEM
    // -----------------------------------------------------

    const selectTotem =
        document.getElementById(
            "orientacionTotemConfiguracion"
        );

    const orientacionTotem =
        selectTotem
            ? selectTotem.value
            : "horizontal";


    // -----------------------------------------------------
    // TIEMPO DE INACTIVIDAD (segundos, 0 = desactivado)
    // -----------------------------------------------------

    const inputInactividad =
        document.getElementById(
            "tiempoInactividadConfiguracion"
        );

    let tiempoInactividad = 0;

    if(inputInactividad){

        tiempoInactividad =
            Math.floor(
                Number(inputInactividad.value) || 0
            );

        if(
            tiempoInactividad < 0 ||
            (tiempoInactividad > 0 && tiempoInactividad < 10)
        ){

            mostrarMensajeConfiguracion(
                "El tiempo de inactividad debe ser 0 (desactivado) o de al menos 10 segundos.",
                true
            );

            return;

        }

    }


    // Guardamos también localmente para que
    // el tótem pueda reaccionar inmediatamente.

    localStorage.setItem(
        "totemMode",
        orientacionTotem
    );


    const configuracion = {

        orientacionTotem:

            orientacionTotem,

        // Solo se envía si el campo existe en el formulario
        ...(inputInactividad
            ? { tiempoInactividad: tiempoInactividad }
            : {})

    };


    try{

        const respuesta =
            await window.fetchProtegido(
                "/api/configuracion/estilo-visitante",
                {
                    method:"PUT",

                    headers:{
                        "Content-Type":
                            "application/json"
                    },

                    body:
                        JSON.stringify(
                            configuracion
                        )
                }
            );


        const resultado =
            await leerRespuestaConfiguracion(
                respuesta
            );


        if(!respuesta.ok){

            throw new Error(
                resultado.error ||
                "No se pudo guardar la configuración."
            );

        }


        mostrarMensajeConfiguracion(
            "Configuración guardada correctamente."
        );


    }catch(error){

        mostrarMensajeConfiguracion(
            error.message,
            true
        );

    }

}


// =========================================================
// COPIA DE SEGURIDAD (base de datos + almacenamiento, en .zip)
// =========================================================

function mostrarMensajeCopiaSeguridad(
    mensaje,
    esError = false
){

    const elemento =
        document.getElementById(
            "mensajeCopiaSeguridad"
        );

    if(!elemento){

        return;

    }

    elemento.textContent = mensaje;

    elemento.style.color =
        esError
            ? "#8b3a3a"
            : "#163A61";

}


async function descargarCopiaSeguridad(){

    const boton =
        document.getElementById(
            "btnCopiaSeguridad"
        );

    if(!boton || boton.disabled){

        return;

    }

    boton.disabled = true;

    mostrarMensajeConfiguracion("");

    mostrarMensajeCopiaSeguridad(
        "Generando la copia de seguridad, esto puede tardar varios minutos..."
    );


    try{

        const respuesta =
            await window.fetchProtegido(
                "/api/configuracion/copia-seguridad"
            );


        if(!respuesta.ok){

            let detalle = "";

            try{

                const datos =
                    await respuesta.json();

                detalle =
                    datos.error || "";

            }catch(e){

                // la respuesta de error no era JSON

            }

            throw new Error(
                detalle ||
                "No se pudo generar la copia de seguridad."
            );

        }


        const blob =
            await respuesta.blob();


        const fecha =
            new Date()
                .toISOString()
                .slice(0, 10);

        const enlace =
            document.createElement("a");

        enlace.href =
            URL.createObjectURL(blob);

        enlace.download =
            `copia-seguridad-${fecha}.zip`;

        document.body.appendChild(enlace);

        enlace.click();

        enlace.remove();

        setTimeout(
            () => URL.revokeObjectURL(enlace.href),
            60000
        );


       mostrarMensajeCopiaSeguridad(
        "ZIP descargado. Revisá manifiesto.json para confirmar que no haya errores."
        );

    }catch(error){

        mostrarMensajeCopiaSeguridad(
            error.message,
            true
        );

    }finally{

        boton.disabled = false;

    }

}


// =========================================================
// APLICAR CONFIGURACIÓN ADMIN GUARDADA
// =========================================================
//
// Ya no aplica colores ni estilos visuales.
// Solamente queda disponible para cargar la
// configuración guardada si otro archivo la necesita.
// =========================================================

async function aplicarConfiguracionAdminGuardada(){

    try{

        const respuesta =
            await window.fetchProtegido(
                "/api/configuracion/estilo-admin"
            );


        const configuracion =
            await leerRespuestaConfiguracion(
                respuesta
            );


        if(!respuesta.ok){

            return;

        }


        // La configuración queda disponible
        // sin modificar visualmente el panel.

        return configuracion;


    }catch(error){

        console.warn(
            "No se pudo cargar la configuración del panel."
        );

    }

}


window.aplicarConfiguracionAdminGuardada =
    aplicarConfiguracionAdminGuardada;
// =========================================================
// MODAL REUTILIZABLE DE CONFIRMACIÓN
// =========================================================

let accionPendienteConfiguracion = null;


function abrirModalConfirmacionConfiguracion(
    mensaje,
    accion
){

    const modal = document.getElementById(
        "modalConfirmacionConfiguracion"
    );

    const texto = document.getElementById(
        "mensajeModalConfiguracion"
    );

    if(!modal || !texto){

        console.error(
            "No se encontró el modal de confirmación de Configuración."
        );

        return;

    }

    accionPendienteConfiguracion = accion;

    texto.textContent = mensaje;

    modal.classList.remove("modal-oculto");

}


function cerrarModalConfirmacionConfiguracion(){

    const modal = document.getElementById(
        "modalConfirmacionConfiguracion"
    );

    if(modal){

        modal.classList.add("modal-oculto");

    }

    accionPendienteConfiguracion = null;

}


async function confirmarAccionConfiguracion(){

    if(!accionPendienteConfiguracion){

        return;

    }

    const botonAceptar = document.getElementById(
        "btnAceptarModalConfiguracion"
    );

    if(botonAceptar){

        botonAceptar.disabled = true;

    }

    const accion = accionPendienteConfiguracion;

    cerrarModalConfirmacionConfiguracion();

    try{

        await accion();

    }finally{

        if(botonAceptar){

            botonAceptar.disabled = false;

        }

    }

}


function iniciarModalConfirmacionConfiguracion(){

    const botonCancelar = document.getElementById(
        "btnCancelarModalConfiguracion"
    );

    const botonAceptar = document.getElementById(
        "btnAceptarModalConfiguracion"
    );

    if(botonCancelar){

        botonCancelar.addEventListener(
            "click",
            cerrarModalConfirmacionConfiguracion
        );

    }

    if(botonAceptar){

        botonAceptar.addEventListener(
            "click",
            confirmarAccionConfiguracion
        );

    }

}

// =========================================================
// APARIENCIA DEL MENÚ GENERAL
// =========================================================


function mostrarMensajeAparienciaGeneral(mensaje, esError = false) {
    const elemento = document.getElementById(
        "mensajeAparienciaGeneral"
    );

    if (!elemento) return;

    elemento.textContent = mensaje;
    elemento.style.color = esError ? "#8b3a3a" : "#163A61";
}


// Cargar apariencia guardada o valores originales.
async function cargarAparienciaGeneral() {
    const respuesta = await window.fetchProtegido(
        "/api/configuracion/apariencia-general"
    );

    const apariencia = await leerRespuestaConfiguracion(respuesta);

    if (!respuesta.ok) {
        throw new Error(
            apariencia.error || "No se pudo cargar la apariencia."
        );
    }

    document.getElementById("colorFondoAparienciaGeneral").value =
        apariencia.colorFondo;

    document.getElementById("colorBordeAparienciaGeneral").value =
        apariencia.colorBorde;

    document.getElementById("colorTextoAparienciaGeneral").value =
        apariencia.colorTexto;

    document.getElementById("formaAparienciaGeneral").value =
        apariencia.forma;

    document.getElementById("columnasAparienciaGeneral").value =
        String(apariencia.columnas);
}


// Obtener los valores actuales de los controles.
function obtenerValoresAparienciaGeneral() {
    return {
        colorFondo: document.getElementById(
            "colorFondoAparienciaGeneral"
        ).value,

        colorBorde: document.getElementById(
            "colorBordeAparienciaGeneral"
        ).value,

        colorTexto: document.getElementById(
            "colorTextoAparienciaGeneral"
        ).value,

        forma: document.getElementById(
            "formaAparienciaGeneral"
        ).value,

        columnas: Number(document.getElementById(
            "columnasAparienciaGeneral"
        ).value)
    };
}


// Guardar personalización.
async function guardarAparienciaGeneral() {
    const boton = document.getElementById(
        "btnGuardarAparienciaGeneral"
    );

    if (!boton || boton.disabled) return;

    boton.disabled = true;

    try {
        const apariencia = obtenerValoresAparienciaGeneral();

        const respuesta = await window.fetchProtegido(
            "/api/configuracion/apariencia-general",
            {
                method: "PUT",
                headers: {
                    "Content-Type": "application/json"
                },
                body: JSON.stringify(apariencia)
            }
        );

        const resultado = await leerRespuestaConfiguracion(respuesta);

        if (!respuesta.ok) {
            throw new Error(
                resultado.error || "No se pudo guardar la apariencia."
            );
        }

        mostrarMensajeAparienciaGeneral(
            "Apariencia del menú general guardada correctamente."
        );

    } catch (error) {
        mostrarMensajeAparienciaGeneral(error.message, true);
    } finally {
        boton.disabled = false;
    }
}


// Restaurar los valores originales.
// El servidor elimina solamente la clave de personalización.
async function restaurarAparienciaGeneral() {

    const boton = document.getElementById(
        "btnRestaurarAparienciaGeneral"
    );

    if (!boton || boton.disabled) return;

    abrirModalConfirmacionConfiguracion(
        "¿Querés restaurar la apariencia original del menú general?",

        async () => {

            boton.disabled = true;

            try {

                const respuesta = await window.fetchProtegido(
                    "/api/configuracion/apariencia-general",
                    {
                        method: "DELETE"
                    }
                );

                const resultado =
                    await leerRespuestaConfiguracion(respuesta);

                if (!respuesta.ok) {
                    throw new Error(
                        resultado.error ||
                        "No se pudo restaurar la apariencia."
                    );
                }

                await cargarAparienciaGeneral();

                mostrarMensajeAparienciaGeneral(
                    "Se restauró la apariencia original correctamente."
                );

            } catch (error) {

                mostrarMensajeAparienciaGeneral(
                    error.message,
                    true
                );

            } finally {

                boton.disabled = false;

            }

        }
    );

}
// Registrar eventos y cargar los valores.
function iniciarAparienciaGeneral() {
    const botonGuardar = document.getElementById(
        "btnGuardarAparienciaGeneral"
    );

    const botonRestaurar = document.getElementById(
        "btnRestaurarAparienciaGeneral"
    );

    if (botonGuardar) {
        botonGuardar.addEventListener(
            "click",
            guardarAparienciaGeneral
        );
    }

    if (botonRestaurar) {
        botonRestaurar.addEventListener(
            "click",
            restaurarAparienciaGeneral
        );
    }

    cargarAparienciaGeneral().catch(error => {
        mostrarMensajeAparienciaGeneral(error.message, true);
    });
}


// =========================================================
// APARIENCIA GENERAL DEL EXPLORADOR
// =========================================================

let urlVistaPreviaFondoExplorador = null;

function mostrarMensajeAparienciaExplorador(
    mensaje,
    esError = false
) {
    const elemento = document.getElementById(
        "mensajeAparienciaExplorador"
    );

    if (!elemento) return;

    elemento.textContent = mensaje;
    elemento.style.color = esError ? "#8b3a3a" : "#163A61";
}


// Convierte una ruta local o URL de Supabase
// en una dirección que pueda utilizar el navegador.
function obtenerUrlFondoExplorador(ruta) {
    if (!ruta) return "";

    if (/^https?:\/\//i.test(ruta)) {
        return ruta;
    }

    return "/" + ruta.replace(/^\/+/, "");
}


// Muestra la imagen en la vista previa.
function mostrarVistaPreviaFondoExplorador(ruta) {
    const contenedor = document.getElementById(
        "vistaPreviaFondoExplorador"
    );

    const imagen = document.getElementById(
        "imagenActualFondoExplorador"
    );

    if (!contenedor || !imagen) return;

    if (urlVistaPreviaFondoExplorador) {
        URL.revokeObjectURL(urlVistaPreviaFondoExplorador);
        urlVistaPreviaFondoExplorador = null;
    }

    if (!ruta) {
        imagen.removeAttribute("src");
        contenedor.hidden = true;
        return;
    }

    imagen.src = obtenerUrlFondoExplorador(ruta);
    contenedor.hidden = false;
}


// Cargar apariencia guardada.
async function cargarAparienciaExplorador() {
    const respuesta = await window.fetchProtegido(
        "/api/configuracion/apariencia-explorador"
    );

    const apariencia = await leerRespuestaConfiguracion(
        respuesta
    );

    if (!respuesta.ok) {
        throw new Error(
            apariencia.error ||
            "No se pudo cargar la apariencia del explorador."
        );
    }


    document.getElementById("colorPanelExplorador").value =
        apariencia.colorPanel;

    document.getElementById("colorTextoExplorador").value =
        apariencia.colorTexto;

    document.getElementById("colorAcentoExplorador").value =
        apariencia.colorAcento;

    mostrarVistaPreviaFondoExplorador(
        apariencia.fondoImagen
    );
}


// Obtener colores seleccionados.
function obtenerValoresAparienciaExplorador() {
    return {


        colorPanel: document.getElementById(
            "colorPanelExplorador"
        ).value,

        colorTexto: document.getElementById(
            "colorTextoExplorador"
        ).value,

        colorAcento: document.getElementById(
            "colorAcentoExplorador"
        ).value
    };
}


// Guardar los colores.
async function guardarAparienciaExplorador() {
    const boton = document.getElementById(
        "btnGuardarAparienciaExplorador"
    );

    if (!boton || boton.disabled) return;

    boton.disabled = true;

    try {
        const apariencia =
            obtenerValoresAparienciaExplorador();

        const respuesta = await window.fetchProtegido(
            "/api/configuracion/apariencia-explorador",
            {
                method: "PUT",
                headers: {
                    "Content-Type": "application/json"
                },
                body: JSON.stringify(apariencia)
            }
        );

        const resultado =
            await leerRespuestaConfiguracion(respuesta);

        if (!respuesta.ok) {
            throw new Error(
                resultado.error ||
                "No se pudieron guardar los colores."
            );
        }

        mostrarMensajeAparienciaExplorador(
            "Los colores del explorador se guardaron correctamente."
        );

    } catch (error) {
        mostrarMensajeAparienciaExplorador(
            error.message,
            true
        );
    } finally {
        boton.disabled = false;
    }
}


// Subir o reemplazar la imagen de fondo.
async function subirFondoExplorador() {
    const boton = document.getElementById(
        "btnSubirFondoExplorador"
    );

    const input = document.getElementById(
        "imagenFondoExplorador"
    );

    if (!boton || boton.disabled || !input) return;

    const archivo = input.files[0];

    if (!archivo) {
        mostrarMensajeAparienciaExplorador(
            "Seleccioná una imagen antes de subirla.",
            true
        );
        return;
    }

    const tiposPermitidos = [
        "image/jpeg",
        "image/png",
        "image/webp",
        "image/gif"
    ];

    if (!tiposPermitidos.includes(archivo.type)) {
        mostrarMensajeAparienciaExplorador(
            "El archivo debe ser JPG, PNG, WEBP o GIF.",
            true
        );
        return;
    }

    if (archivo.size > 10 * 1024 * 1024) {
        mostrarMensajeAparienciaExplorador(
            "La imagen no puede superar los 10 MB.",
            true
        );
        return;
    }

    boton.disabled = true;

    try {
        const formulario = new FormData();

        formulario.append("imagen", archivo);

        const respuesta = await window.fetchProtegido(
            "/api/configuracion/apariencia-explorador/fondo",
            {
                method: "POST",
                body: formulario
            }
        );

        const resultado =
            await leerRespuestaConfiguracion(respuesta);

        if (!respuesta.ok) {
            throw new Error(
                resultado.error ||
                "No se pudo subir la imagen."
            );
        }

        input.value = "";

        mostrarVistaPreviaFondoExplorador(
            resultado.fondoImagen
        );

        mostrarMensajeAparienciaExplorador(
            "La imagen de fondo se actualizó correctamente."
        );

    } catch (error) {
        mostrarMensajeAparienciaExplorador(
            error.message,
            true
        );
    } finally {
        boton.disabled = false;
    }
}


// Restaurar toda la apariencia original del explorador.
async function restaurarAparienciaExplorador() {

    const boton = document.getElementById(
        "btnRestaurarAparienciaExplorador"
    );

    if (!boton || boton.disabled) return;

    abrirModalConfirmacionConfiguracion(
        "¿Querés restaurar la apariencia original del explorador? Se eliminarán sus colores personalizados y su imagen de fondo.",

        async () => {

            boton.disabled = true;

            try {

                const respuesta = await window.fetchProtegido(
                    "/api/configuracion/apariencia-explorador",
                    {
                        method: "DELETE"
                    }
                );

                const resultado =
                    await leerRespuestaConfiguracion(respuesta);

                if (!respuesta.ok) {
                    throw new Error(
                        resultado.error ||
                        "No se pudo restaurar la apariencia."
                    );
                }

                await cargarAparienciaExplorador();

                document.getElementById(
                    "imagenFondoExplorador"
                ).value = "";

                mostrarMensajeAparienciaExplorador(
                    "Se restauró la apariencia original del explorador."
                );

            } catch (error) {

                mostrarMensajeAparienciaExplorador(
                    error.message,
                    true
                );

            } finally {

                boton.disabled = false;

            }

        }
    );

}

// Registrar eventos y cargar la configuración.
function iniciarAparienciaExplorador() {
    const botonGuardar = document.getElementById(
        "btnGuardarAparienciaExplorador"
    );

    const botonSubir = document.getElementById(
        "btnSubirFondoExplorador"
    );

    const botonRestaurar = document.getElementById(
        "btnRestaurarAparienciaExplorador"
    );

    const inputImagen = document.getElementById(
        "imagenFondoExplorador"
    );

    if (botonGuardar) {
        botonGuardar.addEventListener(
            "click",
            guardarAparienciaExplorador
        );
    }

    if (botonSubir) {
        botonSubir.addEventListener(
            "click",
            subirFondoExplorador
        );
    }

    if (botonRestaurar) {
        botonRestaurar.addEventListener(
            "click",
            restaurarAparienciaExplorador
        );
    }

    if (inputImagen) {
        inputImagen.addEventListener("change", () => {
            const archivo = inputImagen.files[0];

            if (!archivo) return;

            if (urlVistaPreviaFondoExplorador) {
                URL.revokeObjectURL(
                    urlVistaPreviaFondoExplorador
                );
            }

            urlVistaPreviaFondoExplorador =
                URL.createObjectURL(archivo);

            const imagen = document.getElementById(
                "imagenActualFondoExplorador"
            );

            const contenedor = document.getElementById(
                "vistaPreviaFondoExplorador"
            );

            imagen.src = urlVistaPreviaFondoExplorador;
            contenedor.hidden = false;
        });
    }

    cargarAparienciaExplorador().catch(error => {
        mostrarMensajeAparienciaExplorador(
            error.message,
            true
        );
    });
}


// =========================================================
// TEXTOS GENERALES DEL MENÚ
// =========================================================

const camposTextosGenerales = {
    encabezadoSuperior: "textoEncabezadoSuperior",
    tituloPrincipal: "textoTituloPrincipal",
    subtitulo: "textoSubtitulo",

    botonIndice: "textoBotonIndice",
    tituloIndice: "textoTituloIndice",
    tituloEtiquetas: "textoTituloEtiquetas",
    etiquetaIndice: "textoEtiquetaIndice",
    indiceVacio: "textoIndiceVacio",
    menusVacios: "textoMenusVacios",

    botonBuscar: "textoBotonBuscar",
    tituloBuscador: "textoTituloBuscador",
    etiquetaBuscador: "textoEtiquetaBuscador",
    placeholderBuscador: "textoPlaceholderBuscador",

    identificadorFicha: "textoIdentificadorFicha",
    botonVerFicha: "textoBotonVerFicha",
    fichasVacias: "textoFichasVacias",

    organismoHistoria: "textoOrganismoHistoriaGeneral",
    pieHistoria: "textoPieHistoriaGeneral"
};


function mostrarMensajeTextosHistoriaGeneral(
    mensaje,
    esError = false
) {
    const elemento = document.getElementById(
        "mensajeTextosHistoriaGeneral"
    );

    if (!elemento) return;

    elemento.textContent = mensaje;
    elemento.style.color = esError ? "#8b3a3a" : "#163A61";
}


// Cargar todos los textos guardados.
async function cargarTextosHistoriaGeneral() {
    const respuesta = await window.fetchProtegido(
        "/api/configuracion/textos-generales"
    );

    const textos = await leerRespuestaConfiguracion(respuesta);

    if (!respuesta.ok) {
        throw new Error(
            textos.error || "No se pudieron cargar los textos."
        );
    }

    Object.entries(camposTextosGenerales).forEach(
        ([clave, id]) => {
            const campo = document.getElementById(id);

            if (campo) {
                campo.value = textos[clave] ?? "";
            }
        }
    );
}


// Obtener todos los textos editables.
function obtenerValoresTextosGenerales() {
    const textos = {};

    Object.entries(camposTextosGenerales).forEach(
        ([clave, id]) => {
            const campo = document.getElementById(id);

            if (campo) {
                textos[clave] = campo.value;
            }
        }
    );

    return textos;
}


// Guardar todos los textos.
async function guardarTextosHistoriaGeneral() {
    const boton = document.getElementById(
        "btnGuardarTextosHistoriaGeneral"
    );

    if (!boton || boton.disabled) return;

    boton.disabled = true;

    try {
        const respuesta = await window.fetchProtegido(
            "/api/configuracion/textos-generales",
            {
                method: "PUT",
                headers: {
                    "Content-Type": "application/json"
                },
                body: JSON.stringify(
                    obtenerValoresTextosGenerales()
                )
            }
        );

        const resultado = await leerRespuestaConfiguracion(respuesta);

        if (!respuesta.ok) {
            throw new Error(
                resultado.error || "No se pudieron guardar los textos."
            );
        }

        mostrarMensajeTextosHistoriaGeneral(
            "Los textos generales se guardaron correctamente."
        );

    } catch (error) {
        mostrarMensajeTextosHistoriaGeneral(error.message, true);
    } finally {
        boton.disabled = false;
    }
}


// Restaurar todos los textos originales.
async function restaurarTextosHistoriaGeneral() {

    const boton = document.getElementById(
        "btnRestaurarTextosHistoriaGeneral"
    );

    if (!boton || boton.disabled) return;

    abrirModalConfirmacionConfiguracion(
        "¿Querés restaurar todos los textos originales del menú general?",

        async () => {

            boton.disabled = true;

            try {

                const respuesta = await window.fetchProtegido(
                    "/api/configuracion/textos-generales",
                    {
                        method: "DELETE"
                    }
                );

                const resultado =
                    await leerRespuestaConfiguracion(respuesta);

                if (!respuesta.ok) {
                    throw new Error(
                        resultado.error ||
                        "No se pudieron restaurar los textos originales."
                    );
                }

                await cargarTextosHistoriaGeneral();

                mostrarMensajeTextosHistoriaGeneral(
                    "Se restauraron todos los textos originales correctamente."
                );

            } catch (error) {

                mostrarMensajeTextosHistoriaGeneral(
                    error.message,
                    true
                );

            } finally {

                boton.disabled = false;

            }

        }
    );

}

// Registrar eventos y cargar los textos.
function iniciarTextosHistoriaGeneral() {
    const botonGuardar = document.getElementById(
        "btnGuardarTextosHistoriaGeneral"
    );

    const botonRestaurar = document.getElementById(
        "btnRestaurarTextosHistoriaGeneral"
    );

    if (botonGuardar) {
        botonGuardar.addEventListener(
            "click",
            guardarTextosHistoriaGeneral
        );
    }

    if (botonRestaurar) {
        botonRestaurar.addEventListener(
            "click",
            restaurarTextosHistoriaGeneral
        );
    }

    cargarTextosHistoriaGeneral().catch(error => {
        mostrarMensajeTextosHistoriaGeneral(error.message, true);
    });
}


// =========================================================
// INICIAR CONFIGURACIÓN
// =========================================================

function iniciarConfiguracion(){
    iniciarModalConfirmacionConfiguracion();
    const formulario =
        document.getElementById(
            "formularioEstiloVisitante"
        );


    // -----------------------------------------------------
    // VISITANTE
    // -----------------------------------------------------

    if(formulario){

        formulario.addEventListener(
            "submit",
            guardarConfiguracionEstilo
        );


        cargarConfiguracionEstilo()
            .catch(
                error =>
                    mostrarMensajeConfiguracion(
                        error.message,
                        true
                    )
            );

    }


    // -----------------------------------------------------
    // COPIA DE SEGURIDAD
    // -----------------------------------------------------

    const botonCopia =
        document.getElementById(
            "btnCopiaSeguridad"
        );

    if(botonCopia){

        botonCopia.addEventListener(
            "click",
            descargarCopiaSeguridad
        );

    }

    // -----------------------------------------------------
    // APARIENCIA DEL MENÚ GENERAL
    // -----------------------------------------------------

    iniciarAparienciaGeneral();
    iniciarAparienciaExplorador();
    iniciarTextosHistoriaGeneral();



}
