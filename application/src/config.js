// Configuración de clínicas, canales y chaincode.
// Las orgs salen de network/organizations/clinics.json (lo crea `network.sh up`);
// se relee al cambiar el mtime para tomar altas en caliente sin reiniciar.
'use strict';

const fs = require('node:fs');
const path = require('node:path');

const NETWORK_HOME = path.resolve(__dirname, '..', '..', 'network');
const CLINICS_FILE = path.join(NETWORK_HOME, 'organizations', 'clinics.json');

// Canal nacional: solo transporta lo que cruza un límite provincial (ver channelForOrgs).
const NATIONAL_CHANNEL = 'canal-nacional';
// Alias: el BFF y la UI lo importan con este nombre.
const CHANNEL_NAME = NATIONAL_CHANNEL;
const CHAINCODE_NAME = 'consent';

let cache = { mtimeMs: 0, clinics: [] };

// Devuelve el registro completo (activas y dadas de baja).
function loadClinics() {
  let stat;
  try {
    stat = fs.statSync(CLINICS_FILE);
  } catch {
    throw new Error(
      `No existe el registro de clínicas (${CLINICS_FILE}). ¿Corriste 'network.sh up'?`,
    );
  }

  if (stat.mtimeMs !== cache.mtimeMs) {
    const parsed = JSON.parse(fs.readFileSync(CLINICS_FILE, 'utf8'));
    cache = { mtimeMs: stat.mtimeMs, clinics: parsed.clinics ?? [] };
  }
  return cache.clinics;
}

function toOrg(clinic) {
  return {
    key: clinic.key,
    nombre: clinic.nombre,
    mspId: clinic.mspId,
    domain: clinic.domain,
    // El cliente corre fuera de docker; el certificado TLS es del hostname
    // interno, por eso connect.js sobrescribe el target name.
    peerEndpoint: `127.0.0.1:${clinic.peerPort}`,
    peerHostAlias: `peer0.${clinic.domain}`,
    operationsPort: clinic.operationsPort,
    privateChannel: clinic.privateChannel,
    jurisdiccion: clinic.jurisdiccion ?? null,
    jurisdictionChannel: clinic.jurisdictionChannel ?? null,
    estado: clinic.estado,
  };
}

// { <key>: org } solo con clínicas activas: una dada de baja no tiene peer ni membresía.
function getOrgs() {
  return Object.fromEntries(
    loadClinics()
      .filter((c) => c.estado === 'activa')
      .map((c) => [c.key, toOrg(c)]),
  );
}

// Incluye las dadas de baja, para mostrarlas en la UI.
function getAllOrgs() {
  return Object.fromEntries(loadClinics().map((c) => [c.key, toOrg(c)]));
}

// Canales de los tres niveles: canal-nacional, canal-<jurisdiccion> por cada
// provincia con clínicas activas, y el canal privado de cada clínica.
// Las dos clínicas iniciales usan canal-generica-1/2 (fijos en configtx) y las
// dadas de alta en caliente canal-<key> (addOrg.sh). No colisionan; unificarlos
// requiere recrear canales en el orderer (devolución del 50%).
function getChannels() {
  const orgs = Object.values(getOrgs());
  const jurisdiccionales = [...new Set(orgs.map((o) => o.jurisdictionChannel).filter(Boolean))];
  return [NATIONAL_CHANNEL, ...jurisdiccionales, ...orgs.map((o) => o.privateChannel)];
}

// { <jurisdicción>: { channel, orgs[] } } para la vista de topología de la UI.
function jurisdictionChannels() {
  const out = {};
  for (const org of Object.values(getOrgs())) {
    if (!org.jurisdiccion) continue;
    out[org.jurisdiccion] ??= { channel: org.jurisdictionChannel, orgs: [] };
    out[org.jurisdiccion].orgs.push(org.key);
  }
  return out;
}

// Canal en el que se resuelve un intercambio entre dos instituciones: misma
// jurisdicción -> canal provincial; distintas -> canal nacional. Una sola
// institución opera en su canal jurisdiccional.
// Fabric no permite transacciones entre canales: el BFF publica la referencia
// del activo en el nacional como segunda transacción (actions.grantConsent) y
// las lecturas unen y de-duplican (server/readmodel.js).
function channelForOrgs(orgKeyA, orgKeyB) {
  const orgs = getOrgs();
  const a = orgs[orgKeyA];
  if (!a) throw new Error(`Organización desconocida o dada de baja: ${orgKeyA}`);
  if (!orgKeyB || orgKeyA === orgKeyB) return a.jurisdictionChannel ?? NATIONAL_CHANNEL;

  const b = orgs[orgKeyB];
  if (!b) throw new Error(`Organización desconocida o dada de baja: ${orgKeyB}`);
  if (a.jurisdiccion && a.jurisdiccion === b.jurisdiccion) {
    return a.jurisdictionChannel ?? NATIONAL_CHANNEL;
  }
  return NATIONAL_CHANNEL;
}

function orgKeyForMsp(mspId) {
  return Object.values(getAllOrgs()).find((o) => o.mspId === mspId)?.key;
}

// Rutas de identidad de User1 de la org (usuario de aplicación, no el Admin).
function paths(orgKey) {
  const org = getAllOrgs()[orgKey];
  if (!org) {
    const conocidas = Object.keys(getAllOrgs()).join(', ');
    throw new Error(`Organización desconocida: ${orgKey} (registradas: ${conocidas})`);
  }

  const orgHome = path.join(NETWORK_HOME, 'organizations', 'peerOrganizations', org.domain);
  const userHome = path.join(orgHome, 'users', `User1@${org.domain}`, 'msp');

  return {
    ...org,
    tlsCertPath: path.join(orgHome, 'peers', `peer0.${org.domain}`, 'tls', 'ca.crt'),
    certDirectoryPath: path.join(userHome, 'signcerts'),
    keyDirectoryPath: path.join(userHome, 'keystore'),
  };
}

const IPFS_API_URL = process.env.IPFS_API_URL || 'http://127.0.0.1:5001';

module.exports = {
  NETWORK_HOME,
  CLINICS_FILE,
  loadClinics,
  getOrgs,
  getAllOrgs,
  getChannels,
  jurisdictionChannels,
  channelForOrgs,
  orgKeyForMsp,
  paths,
  CHANNEL_NAME,
  NATIONAL_CHANNEL,
  CHAINCODE_NAME,
  IPFS_API_URL,
};
