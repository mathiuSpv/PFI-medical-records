// Verificación del contenido descargado de IPFS contra el CID anclado en el ledger.
// GCM no alcanza: un blob válido de otro activo descifra sin error.
//   1. El CID usado para descargar debe ser el del ledger (referencia local adulterada).
//   2. El contenido debe recalcular ese CID (nodo de almacenamiento que devuelve otra cosa).
'use strict';

class IntegrityError extends Error {
  constructor(code, message, detalle = {}) {
    super(message);
    this.name = 'IntegrityError';
    this.code = code;
    this.status = 409; // Conflict
    this.detalle = detalle;
  }
}

/**
 * Contrasta el contenido descargado con la referencia anclada en la cadena.
 *
 * @param {object}   args
 * @param {object}   args.asset      activo tal como está registrado en el ledger.
 * @param {string}   args.cidUsado   CID con el que efectivamente se descargó.
 * @param {Buffer}   args.blob       contenido recibido del almacenamiento.
 * @param {Function} args.computeCID (buffer) => Promise<string>; inyectable para tests sin IPFS.
 * @returns {Promise<{ok: true, cid: string}>} o lanza IntegrityError.
 */
async function verifyAgainstLedger({ asset, cidUsado, blob, computeCID }) {
  if (!asset || !asset.IpfsCid) {
    throw new IntegrityError(
      'activo-sin-referencia',
      'El activo no está registrado en la cadena o no tiene CID anclado: no hay contra qué verificar.',
      { fhirResourceID: asset?.FhirResourceID ?? null },
    );
  }

  if (cidUsado && cidUsado !== asset.IpfsCid) {
    throw new IntegrityError(
      'cid-no-coincide-con-el-ledger',
      `La referencia usada para descargar no es la registrada en la cadena: se descargó «${cidUsado}» y el ledger ancla «${asset.IpfsCid}».`,
      { cidUsado, cidEnLedger: asset.IpfsCid, fhirResourceID: asset.FhirResourceID },
    );
  }

  const cidRecalculado = await computeCID(blob);
  if (cidRecalculado !== asset.IpfsCid) {
    throw new IntegrityError(
      'contenido-alterado',
      `El contenido recibido no corresponde a la referencia anclada: recalculado «${cidRecalculado}», registrado «${asset.IpfsCid}».`,
      { cidRecalculado, cidEnLedger: asset.IpfsCid, fhirResourceID: asset.FhirResourceID },
    );
  }

  return { ok: true, cid: asset.IpfsCid };
}

module.exports = { verifyAgainstLedger, IntegrityError };
