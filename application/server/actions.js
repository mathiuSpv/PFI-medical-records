// Operaciones del bus expuestas al dashboard: emitir activo, otorgar y revocar
// consentimiento, y solicitar acceso. Orquesta los módulos de ../src.
'use strict';

const { getConn, evaluateJSONOn, utf8 } = require('./connections');
const { rememberKey } = require('./keys');
const { findAsset } = require('./readmodel');
const { assertConformant } = require('../src/conformance');
const { encryptResource, assetAAD } = require('../src/crypto');
const { uploadToIPFS } = require('../src/ipfs');
const { patientRef } = require('../src/patient');
const { channelForOrgs, orgKeyForMsp, NATIONAL_CHANNEL } = require('../src/config');

// El identificador del paciente se convierte en referencia HMAC (ver ../src/patient.js).
function resolvePatientIDHash({ patientId, patientIDHash }) {
  if (patientIDHash) return patientIDHash;
  if (patientId) return patientRef(patientId);
  throw new Error('Falta patientId o patientIDHash');
}

async function emitAsset({ org, patientId, resourceType, resource }) {
  // La conformidad se valida antes de cifrar y anclar (ver ../src/conformance.js).
  const conformance = assertConformant(resourceType, resource);

  const patientIDHash = resolvePatientIDHash({ patientId });
  // El id se fija antes de cifrar porque forma parte del AAD (assetAAD).
  const fhirResourceID = `${resourceType.toLowerCase()}-${Date.now()}`;
  const { blob, aesKey } = encryptResource(resource, assetAAD(fhirResourceID, resourceType, patientIDHash));
  const cid = await uploadToIPFS(blob, `${resourceType.toLowerCase()}.enc`);
  // El activo se emite en el canal provincial del emisor; su referencia pasa al
  // nacional cuando un consentimiento cruza jurisdicciones (ver grantConsent).
  const channel = channelForOrgs(org);
  const { contract, mspId } = await getConn(org, channel);
  await contract.submitTransaction('EmitAsset', fhirResourceID, resourceType, cid, patientIDHash);

  rememberKey({
    aesKey,
    ownerOrgKey: org,
    ownerMspId: mspId,
    fhirResourceID,
    cid,
    resourceType,
    patientIDHash,
    channel,
  });

  // Las advertencias no bloquean la emisión; se devuelven al emisor.
  return {
    fhirResourceID,
    cid,
    patientIDHash,
    ownerOrg: mspId,
    originChannel: channel,
    conformance: { ok: true, warnings: conformance.warnings },
  };
}

async function grantConsent({ org, grantedToOrg, patientId, patientIDHash, resourceTypes, expiry }) {
  const hash = resolvePatientIDHash({ patientId, patientIDHash });
  // grantedToOrg llega como MSP id desde la UI; el ruteo trabaja con org keys.
  const granteeKey = orgKeyForMsp(grantedToOrg) ?? grantedToOrg;
  const channel = channelForOrgs(org, granteeKey);
  const { contract, mspId: grantorMsp } = await getConn(org, channel);
  await contract.submitTransaction('GrantConsent', hash, grantedToOrg, JSON.stringify(resourceTypes), expiry);

  // Consentimiento entre jurisdicciones: se publica en el nacional la referencia
  // de cada activo del paciente de esos tipos. Fabric no permite una tx entre
  // canales, por eso son transacciones aparte.
  let ascended = 0;
  const provincial = channelForOrgs(org);
  if (channel === NATIONAL_CHANNEL && provincial !== NATIONAL_CHANNEL) {
    const assets = await evaluateJSONOn(org, provincial, 'GetAllAssets');
    const matching = assets.filter((a) =>
      a.PatientIDHash === hash
      && resourceTypes.includes(a.ResourceType)
      && a.OwnerOrg === grantorMsp);
    const { contract: nacional } = await getConn(org, NATIONAL_CHANNEL);
    for (const a of matching) {
      await nacional.submitTransaction('PublishAssetRef', a.FhirResourceID, a.ResourceType, a.IpfsCid, hash, provincial);
    }
    ascended = matching.length;
  }
  return { patientIDHash: hash, channel, ascended };
}

async function revokeConsent({ org, grantedToOrg, patientId, patientIDHash, resourceTypes }) {
  const hash = resolvePatientIDHash({ patientId, patientIDHash });
  const granteeKey = orgKeyForMsp(grantedToOrg) ?? grantedToOrg;
  const channel = channelForOrgs(org, granteeKey);
  const { contract } = await getConn(org, channel);
  await contract.submitTransaction('RevokeConsent', hash, grantedToOrg, JSON.stringify(resourceTypes || []));
  return { patientIDHash: hash, channel };
}

// Usa submitAsync para obtener el txId y leer el AccessLog de esa tx tras el
// commit (incluye el motivo del DENY). Tipo y paciente los deriva el chaincode.
async function checkAccess({ org, fhirResourceID }) {
  if (!fhirResourceID) throw new Error('Falta fhirResourceID');

  // Para elegir el canal hace falta el dueño del activo, que se busca en todos los canales.
  const asset = await findAsset(fhirResourceID);
  const ownerKey = orgKeyForMsp(asset.OwnerOrg) ?? org;
  const channel = channelForOrgs(ownerKey, org);
  const { contract } = await getConn(org, channel);

  const commit = await contract.submitAsync('CheckAccess', { arguments: [fhirResourceID] });
  const decision = utf8(commit.getResult());
  const txId = commit.getTransactionId();

  const status = await commit.getStatus();
  if (!status.successful) {
    throw new Error(`CheckAccess no se pudo commitear (tx ${txId}, código ${String(status.code)})`);
  }

  const log = await evaluateJSONOn(org, channel, 'GetAccessLog', txId);
  return {
    decision,
    reason: log.Reason,
    txId,
    fhirResourceID,
    resourceType: log.ResourceType,
    patientIDHash: log.PatientIDHash,
    channel,
  };
}

module.exports = { emitAsset, grantConsent, revokeConsent, checkAccess };
