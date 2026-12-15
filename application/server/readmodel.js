// Lecturas agregadas: unen el canal nacional y los provinciales y de-duplican.
// Cada canal se lee con una org miembro; un canal que falla se omite.
'use strict';

const { evaluateJSONOn, defaultOrgKey } = require('./connections');
const { NATIONAL_CHANNEL, jurisdictionChannels } = require('../src/config');

// [{ channel, orgKey }]: el nacional y un miembro por cada canal jurisdiccional.
function channelReaders() {
  const readers = [{ channel: NATIONAL_CHANNEL, orgKey: defaultOrgKey() }];
  for (const { channel, orgs } of Object.values(jurisdictionChannels())) {
    if (channel && orgs && orgs.length) readers.push({ channel, orgKey: orgs[0] });
  }
  return readers;
}

// Ejecuta fn en todos los canales y de-duplica por keyOf; el canal va en _channel.
async function aggregate(fn, keyOf) {
  const readers = channelReaders();
  const lists = await Promise.all(readers.map((r) =>
    evaluateJSONOn(r.orgKey, r.channel, fn)
      .then((xs) => xs.map((x) => ({ ...x, _channel: r.channel })))
      .catch(() => [])));
  const seen = new Map();
  for (const list of lists) {
    for (const x of list) {
      const k = keyOf(x);
      if (!seen.has(k)) seen.set(k, x);
    }
  }
  return [...seen.values()];
}

// Un activo provincial y su referencia nacional se unifican por FhirResourceID.
const allAssets = () => aggregate('GetAllAssets', (a) => a.FhirResourceID);
const allConsents = () => aggregate('GetAllConsents', (c) => `${c.PatientIDHash}_${c.GrantedToOrg}`);
const allAccessLogs = () => aggregate('GetAllAccessLogs', (l) => l.TxID);

// Busca el activo en todos los canales.
async function findAsset(fhirResourceID) {
  const asset = (await allAssets()).find((a) => a.FhirResourceID === fhirResourceID);
  if (!asset) throw new Error(`El activo ${fhirResourceID} no existe`);
  return asset;
}

module.exports = { channelReaders, aggregate, allAssets, allConsents, allAccessLogs, findAsset };
