const Plantilla = require("../modelos/plantilla");
const cachePublico = require("../middleware/cachePublico");
const { interpretarJson } =
    require("../utilidades/interpretarJson");

const { subirArchivo } =
    require("../config/almacenamientoSupabase");
// ======================================
// LISTAR PLANTILLAS
// ======================================

const listarPlantillas = async(req,res)=>{

    try{

        const plantillas =
        await Plantilla.obtenerPlantillas();

        res.json(plantillas);

    }
    catch(error){

        res.status(500).json({

            error:error.message

        });

    }

};

// ======================================
// SUBIR FONDO DE VENTANA DE PLANTILLA
// ======================================

const subirFondoVentana = async (req, res) => {
    try {
        if (!req.file) {
            return res.status(400).json({
                error: "No se recibió ninguna imagen."
            });
        }

        const plantilla = await Plantilla.obtenerPorId(
            req.params.id
        );

        if (!plantilla) {
            return res.status(404).json({
                error: "Plantilla no encontrada."
            });
        }

        const ruta = await subirArchivo(
            req.file,
            "configuracion"
        );

        return res.json({
            fondoImagen: ruta
        });

    } catch (error) {
        console.error("ERROR SUBIR FONDO DE PLANTILLA:", error);

        return res.status(500).json({
            error: error.message
        });
    }
};

// ======================================
// OBTENER PLANTILLA POR ID
// ======================================

const obtenerPlantilla = async(req,res)=>{

    try{

        const plantilla =
        await Plantilla.obtenerPorId(
            req.params.id_plantilla
        );

        if(!plantilla){

            return res.status(404).json({

                error:"Plantilla no encontrada"

            });

        }

        plantilla.plantilla_json =
            interpretarJson(plantilla.plantilla_json);

        res.json(plantilla);

    }
    catch(error){

        res.status(500).json({

            error:error.message

        });

    }

};


// ======================================
// OBTENER PLANTILLA POR MENÃš
// ======================================


const obtenerPlantillaPorMenu = async(req,res)=>{

    try{

        const plantilla =
        await Plantilla.obtenerPorMenu(
            req.params.id_menu
        );

        if(!plantilla){

            return res.status(404).json({

                error:"Plantilla no encontrada"

            });

        }

        plantilla.plantilla_json =
            interpretarJson(plantilla.plantilla_json);

        res.json(plantilla);

    }
    catch(error){

        console.error(error);

        res.status(500).json({

            error:error.message

        });

    }

};


// ======================================
// CREAR PLANTILLA
// ======================================

const crearPlantilla = async(req,res)=>{

    try{

        const id =
        await Plantilla.crear(req.body);
        cachePublico.invalidar(["fichas", "menus"]);

        res.json({

            id_plantilla:id

        });

    }
    catch(error){

        res.status(500).json({

            error:error.message

        });

    }

};


// ======================================
// ACTUALIZAR PLANTILLA
// ======================================

const actualizarPlantilla = async(req,res)=>{

    try{

        await Plantilla.actualizar(

            req.params.id,

            req.body

        );
        cachePublico.invalidar(["fichas", "menus"]);

        res.json({

            mensaje:"Plantilla actualizada"

        });

    }
    catch(error){

        res.status(500).json({

            error:error.message

        });

    }

};


// ======================================
// ELIMINAR PLANTILLA
// ======================================

const eliminarPlantilla = async (req, res) => {
    try {
        const resultado = await Plantilla.eliminarSiNoUtilizada(req.params.id);

        if (!resultado.encontrada) {
            return res.status(404).json({
                error: "Plantilla no encontrada."
            });
        }

        if (resultado.cantidad > 0) {
            return res.status(400).json({
                error: "No se puede eliminar la plantilla porque está siendo utilizada por un menú."
            });
        }

        cachePublico.invalidar(["fichas", "menus"]);

        return res.json({
            mensaje: "Plantilla eliminada correctamente"
        });

    } catch (error) {
        console.error("ERROR ELIMINAR PLANTILLA:", error);

        return res.status(500).json({
            error: error.message
        });
    }
};


module.exports = {

    listarPlantillas,
    obtenerPlantilla,
    obtenerPlantillaPorMenu,
    crearPlantilla,
    actualizarPlantilla,
    eliminarPlantilla,
    subirFondoVentana

};
