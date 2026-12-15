// Claves AES de los recursos emitidos y entregas de clave (paso 5).
// Sin HSM: fuera del alcance de esta etapa (ver PLAN.md).
'use strict';

const crypto = require('node:crypto');
const fs = require('node:fs/promises');
const path = require('node:path');

const { decryptResource, wrapKeyForRecipient, unwrapKey, assetAAD, keyWrapAAD } = require('../src/crypto');
const { downloadFromIPFS, computeCID } = require('../src/ipfs');
const { verifyAgainstLedger } = require('../src/integrity');
const { findAsset, allAssets } = require('./readmodel');
const { getAllOrgs, orgKeyForMsp, paths } = require('../src/config');

// fhirResourceID -> { aesKey, ownerOrgKey, ... }. Por recurso y no por
// paciente+tipo: dos recursos del mismo tipo y paciente tienen claves distintas.
const keyStore = new Map();

// Sobres de clave generados tras cada PERMIT (nunca la clave en claro).
const deliveries = [];

// --- Persistencia con cifrado en reposo --------------------------------------
// Estado en PFI_DATA_DIR (por defecto application/.data/), cifrado con AES-256-GCM.
// Clave maestra derivada con scrypt de PFI_KEYSTORE_SECRET; sin ella se usa una
// clave de desarrollo no secreta.
const DATA_DIR = process.env.PFI_DATA_DIR || path.join(__dirname, '..', '.data');
const STATE_FILE = path.join(DATA_DIR, 'keystore.json');

let masterKey;
function keystoreKey() {
  if (masterKey) return masterKey;
  const secret = process.env.PFI_KEYSTORE_SECRET;
  if (!secret) {
    console.warn('[keys] PFI_KEYSTORE_SECRET no seteado: el keystore en disco se cifra con una clave de DESARROLLO (no secreta). Setear la variable en despliegue real.');
  }
  masterKey = crypto.scryptSync(secret || 'pfi-dev-keystore-no-secreto', 'pfi-keystore-at-rest-v1', 32);
  return masterKey;
}

function serializeState() {
  return JSON.stringify({
    version: 1,
    keys: [...keyStore.values()].map((e) => ({ ...e, aesKey: e.aesKey.toString('base64') })),
    deliveries,
  });
}

// Formato: iv || tag || ct en base64.
function encryptState(jsonStr) {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', keystoreKey(), iv);
  const ct = Buffer.concat([cipher.update(Buffer.from(jsonStr, 'utf8')), cipher.final()]);
  const tag = cipher.getAuthTag();
  return JSON.stringify({ v: 1, enc: Buffer.concat([iv, tag, ct]).toString('base64') });
}

// Acepta también el formato anterior en claro (sin campo `enc`).
function decryptState(fileStr) {
  const parsed = JSON.parse(fileStr);
  if (!parsed.enc) return parsed;
  const blob = Buffer.from(parsed.enc, 'base64');
  const iv = blob.subarray(0, 12);
  const tag = blob.subarray(12, 28);
  const ct = blob.subarray(28);
  const d = crypto.createDecipheriv('aes-256-gcm', keystoreKey(), iv);
  d.setAuthTag(tag);
  const plain = Buffer.concat([d.update(ct), d.final()]);
  return JSON.parse(plain.toString('utf8'));
}

// Escritura serializada y atómica (tmp + rename).
let writeChain = Promise.resolve();
function persist() {
  writeChain = writeChain
    .then(async () => {
      await fs.mkdir(DATA_DIR, { recursive: true });
      const tmp = `${STATE_FILE}.${process.pid}.tmp`;
      await fs.writeFile(tmp, encryptState(serializeState()));
      await fs.rename(tmp, STATE_FILE);
    })
    .catch((err) => console.error('[keys] no se pudo persistir el keystore:', err.message));
  return writeChain;
}

// Rellena keyStore y deliveries sin reasignarlos: `deliveries` se exporta por
// referencia. Archivo ausente o ilegible -> estado vacío.
async function loadState() {
  let raw;
  try {
    raw = await fs.readFile(STATE_FILE, 'utf8');
  } catch (err) {
    if (err.code === 'ENOENT') return { keys: 0, deliveries: 0 };
    throw err;
  }
  let data;
  try {
    data = decryptState(raw);
  } catch {
    console.error('[keys] keystore.json ilegible o clave maestra equivocada, se arranca vacío');
    return { keys: 0, deliveries: 0 };
  }
  keyStore.clear();
  deliveries.length = 0;
  for (const e of data.keys || []) {
    keyStore.set(e.fhirResourceID, { ...e, aesKey: Buffer.from(e.aesKey, 'base64') });
  }
  for (const d of data.deliveries || []) deliveries.push(d);
  return { keys: keyStore.size, deliveries: deliveries.length };
}

// Solo se guardan las claves de recursos emitidos por este proceso; para los
// demás un PERMIT no genera entrega.
function rememberKey(entry) {
  keyStore.set(entry.fhirResourceID, entry);
  persist();
}

// Paso 5: envuelve la clave AES para el certificado del solicitante y registra
// la entrega. Devuelve null si no hay clave local o el solicitante es el dueño.
function deliverKeyFor(payload) {
  const entry = keyStore.get(payload.FhirResourceID);
  if (!entry || payload.RequesterOrg === entry.ownerMspId) return null;

  const envelope = wrapKeyForRecipient(entry.aesKey, payload.RequesterCertPEM, keyWrapAAD(payload.FhirResourceID));
  const delivery = {
    id: crypto.randomUUID(),
    txId: payload.TxID,
    timestamp: new Date().toISOString(),
    fromOrg: entry.ownerMspId,
    toOrg: payload.RequesterOrg,
    recipientOrgKey: orgKeyForMsp(payload.RequesterOrg),
    recipientSubject: envelope.recipientSubject,
    fhirResourceID: entry.fhirResourceID,
    resourceType: entry.resourceType,
    patientIDHash: entry.patientIDHash,
    cid: entry.cid,
    envelope,
  };
  deliveries.push(delivery);
  persist();
  return delivery;
}

async function decryptDelivery(deliveryId, orgKey) {
  const delivery = deliveries.find((d) => d.id === deliveryId);
  if (!delivery) {
    throw new Error(`No existe la entrega ${deliveryId}`);
  }
  const mspId = getAllOrgs()[orgKey]?.mspId;
  if (delivery.toOrg !== mspId) {
    throw new Error(`La entrega es para ${delivery.toOrg}, no para ${mspId}`);
  }

  // Lectura directa de la clave privada del destinatario: solo válido en
  // desarrollo; en despliegue real corre en la instancia de esa org.
  const cfg = paths(orgKey);
  const keyFiles = await fs.readdir(cfg.keyDirectoryPath);
  const privateKeyPem = await fs.readFile(path.join(cfg.keyDirectoryPath, keyFiles[0]));
  const privateKey = crypto.createPrivateKey(privateKeyPem);

  const aesKey = unwrapKey(delivery.envelope, privateKey, keyWrapAAD(delivery.fhirResourceID));
  const blob = await downloadFromIPFS(delivery.cid);

  // Se verifica contra el ledger antes de descifrar: el CID de la entrega es
  // estado local y podría no ser el del activo.
  const asset = await findAsset(delivery.fhirResourceID);
  const integridad = await verifyAgainstLedger({
    asset,
    cidUsado: delivery.cid,
    blob,
    computeCID,
  });

  const resource = decryptResource(blob, aesKey, assetAAD(delivery.fhirResourceID, delivery.resourceType, delivery.patientIDHash));
  return {
    resource,
    fhirResourceID: delivery.fhirResourceID,
    cid: delivery.cid,
    integridad,
  };
}

// Verifica el blob cifrado contra el CID anclado; no requiere la clave AES.
async function verifyAssetIntegrity(fhirResourceID, orgKey) {
  const asset = await findAsset(fhirResourceID);
  const blob = await downloadFromIPFS(asset.IpfsCid);
  const integridad = await verifyAgainstLedger({
    asset,
    cidUsado: asset.IpfsCid,
    blob,
    computeCID,
  });
  return {
    fhirResourceID,
    cidEnLedger: asset.IpfsCid,
    bytes: blob.length,
    ...integridad,
  };
}

// Verifica la integridad de todos los activos de todos los canales. Un fallo
// se registra y no corta el recorrido.
async function auditIntegrity() {
  const assets = await allAssets();
  const resultados = [];
  for (const a of assets) {
    try {
      const r = await verifyAssetIntegrity(a.FhirResourceID);
      resultados.push({ fhirResourceID: a.FhirResourceID, ok: r.ok !== false });
    } catch (err) {
      resultados.push({ fhirResourceID: a.FhirResourceID, ok: false, error: err.message });
    }
  }
  const failed = resultados.filter((r) => !r.ok);
  return { checked: resultados.length, ok: resultados.length - failed.length, failed };
}

module.exports = {
  deliveries,
  loadState,
  auditIntegrity,
  rememberKey,
  deliverKeyFor,
  decryptDelivery,
  verifyAssetIntegrity,
};
