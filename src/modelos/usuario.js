const db = require("../database");

const obtenerPorEmail = (email)=>{

    return new Promise((resolve,reject)=>{

        db.get(

            `
            SELECT *
            FROM usuario
            WHERE email = ?
            `,

            [email],

            (error,fila)=>{

                if(error){

                    reject(error);

                }else{

                    resolve(fila);

                }

            }

        );

    });

};


const vincularSupabaseUID = (id_usuario, supabase_uid) => {

    return new Promise((resolve, reject) => {

        db.run(
            `
            UPDATE usuario
            SET supabase_uid = ?
            WHERE id_usuario = ?
            AND supabase_uid IS NULL
            `,
            [
                supabase_uid,
                id_usuario
            ],
            function(error) {

                if (error) {
                    return reject(error);
                }

                if (this.changes !== 1) {
                    return reject(
                        new Error("No se pudo vincular el usuario local con Supabase.")
                    );
                }

                resolve();

            }
        );

    });

};


const obtenerUsuarios = ()=>{

    return new Promise((resolve,reject)=>{


        db.all(
            `
            SELECT *
            FROM usuario
            ORDER BY id_usuario DESC
            `,
            [],
            (error, filas)=>{


                if(error){

                    reject(error);

                }else{

                    resolve(filas);

                }


            }
        );


    });

};


const crearUsuario = (datos)=>{

    return new Promise((resolve,reject)=>{


        db.run(

            `
            INSERT INTO usuario
            (
            supabase_uid,
            nombre,
            email,
            rol,
            activo
            )
            VALUES
            (?,?,?,?,?)
            `,

            [
             datos.supabase_uid,
             datos.nombre,
             datos.email,
             datos.rol,
             datos.activo
            ],

            function(error){

                if(error){

                    reject(error);

                }else{

                    resolve({
                        id_usuario:this.lastID
                    });

                }

            }

        );


    });

};

const crearUsuarioLocal = (datos) => {

    return new Promise((resolve, reject) => {

        db.run(
            `
            INSERT INTO usuario
            (
                nombre,
                email,
                rol,
                activo,
                password_hash
            )
            VALUES
            (?,?,?,?,?)
            `,
            [
                datos.nombre,
                datos.email,
                datos.rol,
                datos.activo,
                datos.password_hash
            ],
            function(error) {
                if (error) {
                    reject(error);
                } else {
                    resolve({ id_usuario: this.lastID });
                }
            }
        );

    });

};


// ======================================
// OBTENER USUARIO POR SUPABASE UID
// ======================================

const obtenerPorId = (id_usuario)=>{

    return new Promise((resolve,reject)=>{


        db.get(

            `
            SELECT *
            FROM usuario
            WHERE id_usuario = ?
            `,

            [id_usuario],

            (error,fila)=>{


                if(error){

                    reject(error);

                }else{

                    resolve(fila);

                }

            }

        );


    });

};

const actualizarUsuario = (id_usuario, datos)=>{

    return new Promise((resolve,reject)=>{


        db.run(

            `
            UPDATE usuario
            SET
            nombre=?,
            email=?,
            rol=?,
            activo=?
            WHERE id_usuario=?
            `,

            [
                datos.nombre,
                datos.email,
                datos.rol,
                datos.activo,
                id_usuario
            ],

            function(error){

                if(error){

                    reject(error);

                }else{

                    resolve();

                }

            }

        );


    });

};

const eliminarUsuario = (id_usuario)=>{

    return new Promise((resolve,reject)=>{


        db.run(

            `
            DELETE FROM usuario
            WHERE id_usuario=?
            `,

            [id_usuario],

            function(error){

                if(error){
                    reject(error);
                }else{
                    resolve();
                }

            }

        );


    });

};

const actualizarPasswordHash = (id_usuario, password_hash) => {

    return new Promise((resolve, reject) => {

        db.run(
            `
            UPDATE usuario
            SET password_hash = ?, actualizado = datetime('now','-3 hours')
            WHERE id_usuario = ?
            `,
            [password_hash, id_usuario],
            function(error) {
                if (error) {
                    reject(error);
                } else {
                    resolve();
                }
            }
        );

    });

};


const existeSupabaseUID = (supabase_uid)=>{

    return new Promise((resolve,reject)=>{


        db.get(

            `
            SELECT *
            FROM usuario
            WHERE supabase_uid = ?
            `,

            [supabase_uid],

            (error,fila)=>{


                if(error){

                    reject(error);

                }else{

                    resolve(fila);

                }

            }

        );


    });

};


const obtenerPorSupabaseUID = (supabase_uid)=>{

    return new Promise((resolve,reject)=>{


        db.get(

            `
            SELECT *
            FROM usuario
            WHERE supabase_uid = ?
            `,

            [supabase_uid],

            (error,fila)=>{


                if(error){

                    reject(error);

                }else{

                    resolve(fila);

                }

            }

        );


    });

};


const contarAdministradoresActivos = ()=>{

    return new Promise((resolve,reject)=>{


        db.get(

            `
            SELECT COUNT(*) AS cantidad
            FROM usuario
            WHERE rol = 'admin'
            AND activo = 1
            `,

            [],

            (error,fila)=>{

                if(error){

                    reject(error);

                }else{

                    resolve(fila.cantidad);

                }

            }

        );


    });

};
const registrarBajaRemota = async (supabase_uid) => {
    if (!supabase_uid) {
        throw new Error("No se puede registrar una baja sin supabase_uid.");
    }

    await db.withTransaction(async (consultar) => {
        await consultar(
            `
            INSERT INTO sync_usuarios_bajas (supabase_uid)
            VALUES (?)
            ON CONFLICT (supabase_uid) DO NOTHING
            `,
            [supabase_uid]
        );

        await consultar(
            `
            DELETE FROM usuario
            WHERE supabase_uid = ?
            `,
            [supabase_uid]
        );
    });
};

const encolarActualizacionRemota = (supabase_uid, datos) => {
    return new Promise((resolve, reject) => {
        db.run(
            `
            INSERT INTO cola_sync_usuarios (operacion, supabase_uid, datos)
            VALUES ('actualizar', ?, ?)
            `,
            [supabase_uid, JSON.stringify(datos)],
            (error) => {
                if (error) return reject(error);
                resolve();
            }
        );
    });
};


const encolarEliminacionYEliminarLocal = async (id_usuario, supabase_uid) => {
    if (!supabase_uid) {
        throw new Error("No se puede encolar una eliminación sin supabase_uid.");
    }

    return db.withTransaction(async (consultar) => {
        await consultar(
            `
            INSERT INTO cola_sync_usuarios (operacion, supabase_uid)
            VALUES ('eliminar', ?)
            `,
            [supabase_uid]
        );

        const resultado = await consultar(
            `DELETE FROM usuario WHERE id_usuario = ?`,
            [id_usuario]
        );

        if (resultado.rowCount !== 1) {
            throw new Error("No se pudo eliminar el usuario local.");
        }
    });
};

module.exports = {

    obtenerPorEmail,
    obtenerUsuarios,
    crearUsuario,
    crearUsuarioLocal,
    obtenerPorId,
    vincularSupabaseUID,
    actualizarUsuario,
    eliminarUsuario,
    actualizarPasswordHash,
    existeSupabaseUID,
    obtenerPorSupabaseUID,
    contarAdministradoresActivos,
    encolarActualizacionRemota,
    encolarEliminacionYEliminarLocal,
    registrarBajaRemota
};
