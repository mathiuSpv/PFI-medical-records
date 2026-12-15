// Alta y baja de instituciones desde el dashboard.
// Ejecuta scripts con argumentos que llegan por HTTP: se validan acá y se
// lanzan con spawn y array de argumentos, sin shell.
'use strict';

const path = require('node:path');
const { spawn } = require('node:child_process');

const { evaluateJSON, defaultOrgKey, dropConn } = require('./connections');
const { probe } = require('./health');
const { NETWORK_HOME, getAllOrgs } = require('../src/config');

// Mismo patrón que addOrg.sh; el key se usa como nombre de host, contenedor y canal.
const KEY_RE = /^[a-z][a-z0-9]{2,15}$/;
const KEYS_RESERVADOS = new Set(['orderer', 'example', 'generated', 'all']);
// La jurisdicción forma el nombre del canal (canal-<jur>).
const JUR_RE = /^[a-z][a-z0-9-]{1,30}$/;

function validarJurisdiccion(jur) {
  if (jur === undefined || jur === null || String(jur).trim() === '') return '';
  const j = String(jur).trim();
  if (!JUR_RE.test(j)) {
    throw new Error('jurisdicción inválida: minúsculas, dígitos y guiones (p.ej. caba, buenos-aires)');
  }
  return j;
}

function validarKey(key) {
  if (typeof key !== 'string' || !KEY_RE.test(key)) {
    throw new Error('key inválido: minúsculas y dígitos, empieza con letra, 3-16 caracteres');
  }
  if (KEYS_RESERVADOS.has(key)) {
    throw new Error(`key reservado: ${key}`);
  }
  return key;
}

function validarTexto(valor, campo, max) {
  const texto = String(valor ?? '').trim();
  if (!texto) throw new Error(`${campo} es obligatorio`);
  if (texto.length > max) throw new Error(`${campo}: máximo ${max} caracteres`);
  if (/[\r\n]/.test(texto)) throw new Error(`${campo}: sin saltos de línea`);
  return texto;
}

// Dos regex: con /g, .test() avanza lastIndex y da falsos negativos alternados.
const ANSI_G = /\x1b\[[0-9;]*m/g;
const ANSI_TEST = /\x1b\[[0-9;]*m/;

// Corre un script de network/scripts sin shell, con argumentos como array.
function runNetworkScript(script, args, onLine) {
  return new Promise((resolve, reject) => {
    const proc = spawn('bash', [path.join(NETWORK_HOME, 'scripts', script), ...args], {
      cwd: NETWORK_HOME,
      env: { ...process.env, NETWORK_HOME },
    });

    const salida = [];
    const consumir = (chunk) => {
      for (const linea of chunk.toString().split('\n')) {
        // Solo las líneas con color (infoln/successln/errorln) van al usuario;
        // se guarda toda la salida para armar el mensaje de error.
        const esNarracion = ANSI_TEST.test(linea);
        const limpia = linea.replace(ANSI_G, '').trimEnd();
        if (!limpia) continue;
        salida.push(limpia);
        if (esNarracion) onLine?.(limpia);
      }
    };

    proc.stdout.on('data', consumir);
    proc.stderr.on('data', consumir);
    proc.on('error', reject);
    proc.on('close', (code) => {
      if (code === 0) resolve(salida);
      else reject(new Error(salida.slice(-3).join(' · ') || `${script} terminó con código ${code}`));
    });
  });
}

// Espera a que el ledger refleje el estado: `peer chaincode invoke` vuelve tras
// el endorsement, antes del commit del bloque.
async function esperarEstadoOnChain(mspId, estadoEsperado, intentos = 8) {
  for (let i = 0; i < intentos; i++) {
    const clinicas = await listClinics();
    const objetivo = clinicas.find((c) => c.mspId === mspId);
    if (objetivo?.onChain?.estado === estadoEsperado) return clinicas;
    if (i < intentos - 1) await new Promise((r) => setTimeout(r, 1000));
  }
  return listClinics();
}

// Una sola alta o baja a la vez: dos actualizaciones de config del mismo canal
// en paralelo hacen que el orderer rechace la segunda por versión.
let operacionEnCurso = null;

async function conExclusion(descripcion, fn) {
  if (operacionEnCurso) {
    throw new Error(`Hay otra operación en curso: ${operacionEnCurso}`);
  }
  operacionEnCurso = descripcion;
  try {
    return await fn();
  } finally {
    operacionEnCurso = null;
  }
}

// Alta: MSP y peer nuevos, y actualización de config de canal-nacional firmada
// por las existentes. Tarda ~40 s; el progreso se emite por SSE.
async function addClinic({ key, nombre, jurisdiccion }, broadcast) {
  const k = validarKey(key);
  const n = validarTexto(nombre, 'nombre', 60);
  // Opcional; si se indica, el canal provincial debe existir.
  const j = validarJurisdiccion(jurisdiccion);

  return conExclusion(`alta de ${k}`, async () => {
    broadcast?.({ type: 'clinic-op', op: 'alta', key: k, estado: 'en-curso', linea: `Dando de alta ${n}…` });
    try {
      await runNetworkScript('addOrg.sh', j ? [k, n, j] : [k, n], (linea) =>
        broadcast?.({ type: 'clinic-op', op: 'alta', key: k, estado: 'en-curso', linea }),
      );
    } catch (err) {
      broadcast?.({ type: 'clinic-op', op: 'alta', key: k, estado: 'error', linea: err.message });
      throw err;
    }
    broadcast?.({ type: 'clinic-op', op: 'alta', key: k, estado: 'ok', linea: `${n} dada de alta` });
    const mspId = getAllOrgs()[k]?.mspId;
    return mspId ? esperarEstadoOnChain(mspId, 'ACTIVA') : listClinics();
  });
}

// Baja: revoca consentimientos hacia la org, registra la baja on-chain, la quita
// de la config del canal y apaga su peer.
async function removeClinic({ key, motivo }, broadcast) {
  const k = validarKey(key);
  const m = validarTexto(motivo || 'baja solicitada', 'motivo', 200);

  return conExclusion(`baja de ${k}`, async () => {
    broadcast?.({ type: 'clinic-op', op: 'baja', key: k, estado: 'en-curso', linea: `Dando de baja ${k}…` });
    try {
      await runNetworkScript('removeOrg.sh', [k, m], (linea) =>
        broadcast?.({ type: 'clinic-op', op: 'baja', key: k, estado: 'en-curso', linea }),
      );
    } catch (err) {
      broadcast?.({ type: 'clinic-op', op: 'baja', key: k, estado: 'error', linea: err.message });
      throw err;
    }
    await dropConn(k);
    broadcast?.({ type: 'clinic-op', op: 'baja', key: k, estado: 'ok', linea: `${k} dada de baja` });
    const mspId = getAllOrgs()[k]?.mspId;
    return mspId ? esperarEstadoOnChain(mspId, 'BAJA') : listClinics();
  });
}

// Devuelve por separado el registro local, el on-chain y la salud del peer,
// porque pueden discrepar.
async function listClinics() {
  const locales = Object.values(getAllOrgs());

  let onChain = [];
  try {
    onChain = await evaluateJSON(defaultOrgKey(), 'GetAllClinics');
  } catch {
    // Sin red o sin chaincode: solo la vista local.
  }
  const porMsp = Object.fromEntries(onChain.map((c) => [c.MspID, c]));

  return Promise.all(
    locales.map(async (org) => {
      const salud = await probe(`http://127.0.0.1:${org.operationsPort}/healthz`);
      const registro = porMsp[org.mspId];
      return {
        ...org,
        peerOk: salud.ok,
        onChain: registro
          ? {
              estado: registro.Estado,
              registradaPor: registro.RegisteredByOrg,
              registradaEl: registro.RegisteredAt,
              bajaPor: registro.DeactivatedByOrg,
              bajaEl: registro.DeactivatedAt,
              motivoBaja: registro.MotivoBaja,
            }
          : null,
      };
    }),
  );
}

module.exports = { addClinic, removeClinic, listClinics };
