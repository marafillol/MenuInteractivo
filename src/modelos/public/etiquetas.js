const db = require("../../database");


// =======================================================
// OBTENER TODAS LAS ETIQUETAS ACTIVAS
// =======================================================

const obtenerTodas = () => {

    return new Promise((resolve,reject)=>{

        db.all(

            `
            SELECT

                id_etiqueta,
                nombre,
                descripcion

            FROM etiqueta

            WHERE activo = 1
              AND sync_deleted_at IS NULL

            ORDER BY nombre
            `,

            [],

            (error,filas)=>{

                if(error){

                    reject(error);

                }else{

                    resolve(filas);

                }

            }

        );

    });

};


module.exports = {

    obtenerTodas

};