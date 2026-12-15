// Rutas REST del BFF. Errores como { error } con err.status o 500.
// Recibe broadcast para que el alta y la baja de clínicas informen su avance por SSE.
'use strict';

const express = require('express');

const { evaluateJSON, defaultOrgKey } = require('./connections');
const actions = require('./actions');
const readmodel = require('./readmodel');
const blocks = require('./blocks');
const clinics = require('./clinics');
const health = require('./health');
const keys = require('./keys');
const renaper = require('./renaper');
const conformance = require('../src/conformance');
const { getChannels, jurisdictionChannels, channelForOrgs, NATIONAL_CHANNEL } = require('../src/config');

const wrap = (handler) => async (req, res) => {
  try {
    res.json(await handler(req));
  } catch (err) {
    const message = err.details?.[0]?.message || err.message || String(err);
    // Recurso no conforme: 422 con el reporte de conformidad.
    const status = Number.isInteger(err.status) ? err.status : 500;
    const body = { error: message };
    if (err.report) body.conformance = err.report;
    res.status(status).json(body);
  }
};

module.exports = function buildRoutes(broadcast) {
  const router = express.Router();

  // Sin org explícita, la primera clínica activa.
  const orgOrDefault = (req) => req.query.org || req.body?.org || defaultOrgKey();

  router.get('/status', wrap(() => health.nodesStatus()));
  router.get('/channels', wrap((req) => health.channelsStatus(orgOrDefault(req))));

  router.get('/clinics', wrap(() => clinics.listClinics()));
  router.post('/clinics', wrap((req) => clinics.addClinic(req.body, broadcast)));
  router.post('/clinics/:key/baja', wrap((req) =>
    clinics.removeClinic({ key: req.params.key, motivo: req.body?.motivo }, broadcast)));
  router.get('/clinics/:mspId/history', wrap((req) =>
    evaluateJSON(orgOrDefault(req), 'GetClinicHistory', req.params.mspId)));

  // Lecturas agregadas de todos los canales (readmodel.js); cada ítem trae _channel.
  router.get('/assets', wrap(() => readmodel.allAssets()));
  router.get('/consents', wrap(() => readmodel.allConsents()));
  router.get('/access-logs', wrap(() => readmodel.allAccessLogs()));
  router.get('/consents/history', wrap((req) => {
    const { patientIDHash, grantedToOrg } = req.query;
    return evaluateJSON(orgOrDefault(req), 'GetConsentHistory', patientIDHash, grantedToOrg);
  }));

  router.get('/blocks/by-tx/:txId', wrap((req) =>
    blocks.blockByTxId(orgOrDefault(req), req.params.txId, req.query.channel)));

  router.get('/deliveries', wrap(() => keys.deliveries));

  router.post('/assets', wrap((req) => actions.emitAsset(req.body)));
  router.post('/consents', wrap((req) => actions.grantConsent(req.body)));
  router.post('/consents/revoke', wrap((req) => actions.revokeConsent(req.body)));
  router.post('/check-access', wrap((req) => actions.checkAccess(req.body)));
  router.post('/deliveries/:id/decrypt', wrap((req) => keys.decryptDelivery(req.params.id, req.body.org)));

  // Verificación de integridad de un activo sin pasar por una entrega de clave.
  router.post('/assets/:id/verify-integrity', wrap((req) =>
    keys.verifyAssetIntegrity(req.params.id, orgOrDefault(req))));

  router.get('/integrity/audit', wrap(() => keys.auditIntegrity()));

  router.get('/topology', wrap(() => ({
    nacional: NATIONAL_CHANNEL,
    jurisdicciones: jurisdictionChannels(),
    canales: getChannels(),
  })));

  router.get('/topology/channel-for', wrap((req) =>
    ({ channel: channelForOrgs(req.query.a, req.query.b) })));

  // Valida un recurso sin emitirlo ni tocar la red ni IPFS.
  router.post('/conformance/validate', wrap((req) =>
    conformance.validateResource(req.body?.resourceType, req.body?.resource)));
  router.get('/conformance/profiles', wrap(() => ({
    resourceTypes: conformance.supportedResourceTypes(),
  })));

  // Simulación de RENAPER: informativa, no condiciona transacciones.
  router.post('/renaper/validar', wrap((req) => renaper.validar(req.body?.dni)));

  return router;
};
