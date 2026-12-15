// Seudonimización del identificador de paciente con HMAC-SHA256 y una clave de red.
// Un SHA-256 directo del DNI (~10^8 valores) se invierte por fuerza bruta
// (Ley 25.326). Con la clave, todas las instituciones derivan el mismo valor.
// Se calcula en la aplicación y no en el chaincode, cuyo read/write set queda en
// el ledger. Límite: la clave es compartida, no protege contra un miembro que
// enumere (requeriría OPRF; fuera de alcance).
'use strict';

const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');

const { NETWORK_HOME } = require('./config');

const KEY_FILE = path.join(NETWORK_HOME, 'organizations', 'patient-index.key');

let cachedKey = null;

// La clave la genera `network.sh up` y se borra con `down`; regenerarla
// invalida las referencias ya registradas en el ledger.
function indexKey() {
  if (cachedKey) return cachedKey;

  let hex;
  try {
    hex = fs.readFileSync(KEY_FILE, 'utf8').trim();
  } catch {
    throw new Error(
      `No existe la clave de índice de pacientes (${KEY_FILE}). ¿Corriste 'network.sh up'?`,
    );
  }
  if (!/^[0-9a-f]{64}$/.test(hex)) {
    throw new Error(`La clave de índice de pacientes está corrupta (${KEY_FILE}): se esperan 64 hex`);
  }

  cachedKey = Buffer.from(hex, 'hex');
  return cachedKey;
}

// Referencia opaca y estable del paciente; es lo único que llega al ledger.
function patientRef(patientId) {
  const id = String(patientId ?? '').trim();
  if (!id) {
    throw new Error('El identificador de paciente es obligatorio');
  }
  return crypto.createHmac('sha256', indexKey()).update(id, 'utf8').digest('hex');
}

module.exports = { KEY_FILE, patientRef };
