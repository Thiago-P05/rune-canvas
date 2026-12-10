// Puente de datos heredado: expone SÓLO la lectura de la lista de diagramas
// que este plugin guardaba en Store.SessionValue("architectures", []) antes de
// que Arquitectura pasara a ser una extensión aparte (id "rune-arquitectura").
//
// Contrato: "rune-canvas.legacyArchitectures" (version 1)
//   get(key) -> array  = lista confirmada del tablero (puede ser [])
//               undefined = DESCONOCIDO: error de Store, clave inválida o valor
//                           corrupto. El consumidor NO debe tratarlo como vacío
//                           confirmado ni marcar nada.
//
// No escribe, no borra, no toca locks ni otros Stores, no registra UI, panel ni
// tool. La ventana que lo consume nunca recibe el Store: sólo la lista que pide
// por clave. Se detecta la capacidad y cualquier fallo del host queda contenido:
// sin Contracts o sin Store, este plugin sigue funcionando igual.
"use strict";

const ID = "rune-canvas.legacyArchitectures";
const VERSION = 1;

module.exports = function legacyArchitectures(ctx) {
    let contracts = null, store = null;
    try {
        if (!ctx || typeof ctx.GetService !== "function") return null;
        contracts = ctx.GetService("Contracts");
        store = ctx.GetService("Store").SessionValue("architectures", []);
    } catch (_) {
        return null;
    }
    if (!contracts || typeof contracts.Provide !== "function") return null;
    if (!store || typeof store.Get !== "function") return null;

    const value = {
        version: VERSION,
        get(key) {
            if (typeof key !== "string" || !key.trim()) return undefined;
            try {
                const raw = store.Get(key);
                // A non-array local value is corrupt data, not a confirmed empty board.
                return Array.isArray(raw) ? raw : undefined;
            } catch (_) {
                // A failed read is unknown: the consumer must retry, never mark.
                return undefined;
            }
        },
    };

    try {
        return contracts.Provide(ID, value) || null;
    } catch (_) {
        return null;
    }
};

module.exports.ID = ID;
module.exports.VERSION = VERSION;
