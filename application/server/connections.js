// Conexiones Gateway por organización y canal, con caché e invalidación.
'use strict';

const { newGatewayForOrg } = require('../src/connect');
const { getOrgs, NATIONAL_CHANNEL, CHAINCODE_NAME } = require('../src/config');

const utf8 = (bytes) => Buffer.from(bytes).toString('utf8');

const connections = new Map();

// Clave por (org, canal): una org opera en su canal provincial y en el nacional.
const connKey = (orgKey, channel) => `${orgKey}|${channel}`;

async function getConn(orgKey, channel = NATIONAL_CHANNEL) {
  const orgs = getOrgs();
  if (!orgs[orgKey]) {
    throw new Error(`Organización desconocida o dada de baja: ${orgKey}`);
  }
  const key = connKey(orgKey, channel);
  if (!connections.has(key)) {
    const pending = (async () => {
      const { gateway, client, mspId } = await newGatewayForOrg(orgKey);
      const network = gateway.getNetwork(channel);
      const contract = network.getContract(CHAINCODE_NAME);
      return { gateway, client, mspId, network, contract, channel };
    })();
    connections.set(key, pending);
    // Una conexión fallida se desaloja para permitir reintentos, salvo que ya
    // la haya reemplazado otra.
    pending.catch(() => {
      if (connections.get(key) === pending) connections.delete(key);
    });
  }
  return connections.get(key);
}

// Cierra todas las conexiones de la org en todos los canales. Se usa tras una
// baja, cuando el peer ya no responde.
async function dropConn(orgKey) {
  const propias = [...connections.keys()].filter((k) => k.startsWith(`${orgKey}|`));
  await Promise.all(propias.map(async (key) => {
    const pending = connections.get(key);
    connections.delete(key);
    if (!pending) return;
    try {
      const conn = await pending;
      conn.gateway.close();
      conn.client.close();
    } catch {
      // La conexión ya estaba rota.
    }
  }));
}

async function evaluateJSON(orgKey, fn, ...args) {
  const { contract } = await getConn(orgKey, NATIONAL_CHANNEL);
  return JSON.parse(utf8(await contract.evaluateTransaction(fn, ...args)));
}

// Como evaluateJSON, sobre un canal explícito (activos en canales provinciales).
async function evaluateJSONOn(orgKey, channel, fn, ...args) {
  const { contract } = await getConn(orgKey, channel);
  return JSON.parse(utf8(await contract.evaluateTransaction(fn, ...args)));
}

// Primera clínica activa; para lecturas que no dependen de quién pregunta.
function defaultOrgKey() {
  const keys = Object.keys(getOrgs());
  if (keys.length === 0) throw new Error('No hay clínicas activas en la red');
  return keys[0];
}

module.exports = { utf8, getConn, dropConn, evaluateJSON, evaluateJSONOn, defaultOrgKey };
