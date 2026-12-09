const Multimedia = require("../modelos/multimedia");
const { createHash } = require("node:crypto");
const { subirArchivo, eliminarArchivo } = require("../config/almacenamientoSupabase");
const cachePublico = require("../middleware/cachePublico");
const tiposMultimedia = new Set(["imagen", "video", "audio", "pdf"]);

const miniaturaPorTipo = (tipo) => ({
    imagen: "\u{1F5BC}\u{FE0F}",
    video: "\u{1F3A5}",
    audio: "\u{1F3B5}",
    pdf: "\u{1F4C4}"
}[tipo] || "\u{1F4C1}");

const idPositivo = (valor) =>
    /^\d+$/.test(String(valor ?? "")) &&
    Number.isSafeInteger(Number(valor)) &&
    Number(valor) > 0;

const validarDatosMultimedia = (cuerpo, archivoRequerido = false) => {
    if (!idPositivo(cuerpo?.id_ficha)) {
        return "Debe seleccionar una ficha válida.";
    }

    if (!tiposMultimedia.has(cuerpo?.tipo_multi)) {
        return "Debe seleccionar un tipo de multimedia válido.";
    }

    if (archivoRequerido && !cuerpo?.archivoPresente) {
        return "Debe seleccionar un archivo multimedia.";
    }

    if (
        cuerpo?.activo !== undefined &&
        cuerpo.activo !== null &&
        ![0, 1, "0", "1"].includes(cuerpo.activo)
    ) {
        return "El estado debe ser activo o inactivo.";
    }

    return null;
};

const obtenerMetadatosSubida = (archivo, rutaPublica) => {
    if (!archivo?.buffer) return {};
    let storage_key = null;
    try {
        const url = new URL(rutaPublica);
        const proyecto = new URL(process.env.SUPABASE_URL);
        const bucket = process.env.SUPABASE_BUCKET || "multimedia";
        const prefijo = `/storage/v1/object/public/${bucket}/`;
        if (url.origin === proyecto.origin && url.pathname.startsWith(prefijo)) {
            storage_key = decodeURIComponent(url.pathname.slice(prefijo.length));
        }
    } catch {
        // En modo local los archivos se procesan desde la ruta SQLite local.
    }
    return {
        checksum_sha256: createHash("sha256").update(archivo.buffer).digest("hex"),
        mime_type: archivo.mimetype || null,
        tamano_bytes: archivo.size ?? archivo.buffer.length,
        storage_key
    };
};



const limpiarArchivoSubido = async (ruta) => {
    if (!ruta) return;

    try {
        await eliminarArchivo(ruta);
    } catch {
        console.error("No se pudo limpiar un archivo recién subido.");
    }
};

// ==========================
// LISTAR MULTIMEDIA POR FICHA
// ==========================

const listarPorFicha = async(req,res)=>{

    try{


        const multimedia =
        await Multimedia.obtenerPorFicha(
            req.params.id_ficha
        );


        res.json(multimedia);


    }catch(error){


        res.status(500).json({

            error:error.message

        });


    }

};

const listarMultimedia = async(req,res)=>{

    try{

        const multimedia =
        await Multimedia.obtenerMultimedia();

        res.json(multimedia);

    }catch(error){

        res.status(500).json({
            error:error.message
        });

    }

};

const crearMultimedia = async(req,res)=>{

    const cuerpo = req.body || {};
    const errorValidacion = validarDatosMultimedia({
        ...cuerpo,
        archivoPresente: Boolean(req.file)
    }, true);

    if (errorValidacion) {
        return res.status(400).json({ error: errorValidacion });
    }

    let rutaSubida = null;

    try {
        rutaSubida = await subirArchivo(
            req.file,
            `multimedia/${cuerpo.tipo_multi}`
        );

        const datos = {
            id_ficha: cuerpo.id_ficha,
            descripcion: cuerpo.descripcion,
            ruta_archivo: rutaSubida,
            tipo_multi: cuerpo.tipo_multi,
            miniatura: miniaturaPorTipo(cuerpo.tipo_multi),
            activo: cuerpo.activo ?? 1,
            mime_type: req.file.mimetype,
            tamano_bytes: req.file.size,
            ...obtenerMetadatosSubida(req.file, rutaSubida),
            // creado es timestamptz en PostgreSQL: guardar el instante con zona UTC explícita.
            creado: new Date().toISOString(),
            // actualizado es TEXT y la interfaz espera la hora local argentina.
            actualizado: fechaArgentina()
        };

        const id = await Multimedia.crear(datos);
        cachePublico.invalidar(["fichas"]);
        // El registro quedó guardado; el archivo ya no debe limpiarse desde el catch.
        rutaSubida = null;

        res.json({
            mensaje: "Multimedia creada correctamente",
            id_multimedia: id
        });

    } catch(error) {
        await limpiarArchivoSubido(rutaSubida);
        res.status(500).json({ error: error.message });
    }

};

const obtenerMultimedia = async(req,res)=>{

    try{

        const multimedia =
        await Multimedia.obtenerPorId(req.params.id);

        res.json(multimedia);

    }catch(error){

        res.status(500).json({
            error:error.message
        });

    }

};


// ==========================
// ACTUALIZAR MULTIMEDIA
// ==========================

const actualizarMultimedia = async(req,res)=>{

    const cuerpo = req.body || {};
    const errorValidacion = validarDatosMultimedia(cuerpo);

    if (errorValidacion) {
        return res.status(400).json({ error: errorValidacion });
    }

    if (!idPositivo(req.params.id)) {
        return res.status(400).json({ error: "Debe indicar un identificador de multimedia válido." });
    }

    let rutaNuevaSubida = null;
    let guardado = false;

    try {
        const multimediaActual = await Multimedia.obtenerPorId(req.params.id);

        if (!multimediaActual) {
            return res.status(404).json({
                error: "No se encontró la multimedia."
            });
        }

        if (cuerpo.tipo_multi !== multimediaActual.tipo_multi && !req.file) {
            return res.status(400).json({
                error: "Para cambiar el tipo de multimedia debe seleccionar el archivo nuevo."
            });
        }

        const rutaAnterior = multimediaActual.ruta_archivo;

        if (req.file) {
            rutaNuevaSubida = await subirArchivo(
                req.file,
                `multimedia/${cuerpo.tipo_multi}`
            );
        }

        const datos = {
            id_ficha: cuerpo.id_ficha,
            descripcion: cuerpo.descripcion,
            ruta_archivo: rutaNuevaSubida || rutaAnterior,
            tipo_multi: cuerpo.tipo_multi,
            miniatura: req.file
                ? miniaturaPorTipo(cuerpo.tipo_multi)
                : multimediaActual.miniatura,
            activo: cuerpo.activo ?? multimediaActual.activo,
            mime_type: req.file?.mimetype || multimediaActual.mime_type || null,
            tamano_bytes: req.file?.size ?? multimediaActual.tamano_bytes ?? null,
            storage_key: req.file
                ? obtenerMetadatosSubida(req.file, rutaNuevaSubida).storage_key
                : multimediaActual.storage_key ?? null,
            checksum_sha256: req.file
                ? obtenerMetadatosSubida(req.file, rutaNuevaSubida).checksum_sha256
                : multimediaActual.checksum_sha256 ?? null,
            archivoNuevo: Boolean(req.file),
            actualizado: fechaArgentina()
        };

        await Multimedia.actualizar(req.params.id, datos);
        cachePublico.invalidar(["fichas"]);
        guardado = true;

        let advertencia = null;
        const conservarArchivoParaReplicas = Boolean(multimediaActual.sync_id);
        if (
            rutaNuevaSubida &&
            rutaAnterior &&
            rutaAnterior !== rutaNuevaSubida &&
            !conservarArchivoParaReplicas
        ) {
            try {
                await eliminarArchivo(rutaAnterior);
            } catch {
                advertencia = "Se guardaron los cambios, pero no se pudo eliminar el archivo anterior del almacenamiento.";
                console.error("No se pudo limpiar el archivo multimedia anterior.");
            }
        }

        rutaNuevaSubida = null;

        res.json({
            mensaje: "Multimedia actualizada correctamente",
            ...(advertencia ? { advertencia } : {})
        });

    } catch(error) {
        if (rutaNuevaSubida && !guardado) {
            await limpiarArchivoSubido(rutaNuevaSubida);
        }

        const noEncontrada = error.message === "No se encontró la multimedia.";
        res.status(noEncontrada ? 404 : 500).json({
            error: error.message
        });
    }

};


const eliminarMultimedia = async(req,res)=>{

    if (!idPositivo(req.params.id)) {
        return res.status(400).json({
            error: "Debe indicar un identificador de multimedia válido."
        });
    }

    try {
        const multimediaActual = await Multimedia.obtenerPorId(req.params.id);

        if (!multimediaActual) {
            return res.status(404).json({
                error: "No se encontró la multimedia."
            });
        }

        await Multimedia.eliminar(req.params.id);
        cachePublico.invalidar(["fichas"]);

        let advertencia = null;
         if (!multimediaActual.sync_id && multimediaActual.ruta_archivo) {
            try {
                await eliminarArchivo(multimediaActual.ruta_archivo);
            } catch {
                advertencia = "El registro se eliminó, pero no se pudo eliminar el archivo del almacenamiento.";
                console.error("No se pudo limpiar el archivo multimedia eliminado.");
            }
        }

        res.json({
            mensaje: "Multimedia eliminada correctamente",
            ...(advertencia ? { advertencia } : {})
        });

    } catch(error) {
        const noEncontrada = error.message === "No se encontró la multimedia.";
        res.status(noEncontrada ? 404 : 500).json({
            error: error.message
        });
    }

};


function fechaArgentina(){

    return new Date().toLocaleString(
        "sv-SE",
        {
            timeZone:"America/Argentina/Buenos_Aires"
        }
    ).replace(" "," ");

}


module.exports = {

    listarMultimedia,
    listarPorFicha,
    crearMultimedia,
    actualizarMultimedia,
    eliminarMultimedia,
    obtenerMultimedia,
    fechaArgentina

};

