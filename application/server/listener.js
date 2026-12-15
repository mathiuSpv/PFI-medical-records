// Eventos de chaincode: feed en vivo por SSE y entrega de clave ante cada PERMIT.
// Se escucha el nacional y cada canal provincial, porque un acceso dentro de
// una provincia solo emite su evento en ese canal.
'use strict';

const { listenForEvents } = require('../src/events');
const { getConn } = require('./connections');
const { channelReaders } = require('./readmodel');
const { NATIONAL_CHANNEL } = require('../src/config');
const { deliverKeyFor } = require('./keys');

function manejarEvento(broadcast, channel) {
  return (event, payload) => {
    // Se emiten en todos los canales; se procesan solo en el nacional para no duplicar.
    if (event.eventName === 'ClinicRegistered' || event.eventName === 'ClinicDeactivated') {
      if (channel !== NATIONAL_CHANNEL) return;
      broadcast({
        type: 'clinic-event',
        eventName: event.eventName,
        mspId: payload.MspID,
        nombre: payload.Nombre,
        estado: payload.Estado,
        txId: event.transactionId,
        blockNumber: String(event.blockNumber),
      });
      return;
    }

    if (event.eventName !== 'AccessPermitted') return;

    broadcast({
      type: 'chaincode-event',
      eventName: event.eventName,
      txId: payload.TxID,
      blockNumber: String(event.blockNumber),
      requesterOrg: payload.RequesterOrg,
      fhirResourceID: payload.FhirResourceID,
      resourceType: payload.ResourceType,
      patientIDHash: payload.PatientIDHash,
      timestamp: payload.Timestamp,
      channel,
    });

    const delivery = deliverKeyFor(payload);
    if (delivery) broadcast({ type: 'key-delivery', delivery });
  };
}

// Reintenta porque al arrancar el server la red puede no estar levantada.
async function listenOnChannel(broadcast, { channel, orgKey }) {
  const maxAttempts = 30;
  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    try {
      const { network } = await getConn(orgKey, channel);
      await listenForEvents(network, manejarEvento(broadcast, channel));
      console.log(`[fabric] Listener de eventos activo en '${channel}' (como ${orgKey})`);
      return;
    } catch (err) {
      console.warn(`[fabric] Listener '${channel}' no arrancó (intento ${attempt}/${maxAttempts}): ${err.message}`);
      await new Promise((r) => setTimeout(r, 5000));
    }
  }
  console.error(`[fabric] El listener de '${channel}' no pudo arrancar; ¿está la red levantada?`);
}

// Cada canal se escucha con una org miembro (channelReaders).
async function startEventListener(broadcast) {
  const readers = channelReaders();
  await Promise.all(readers.map((r) => listenOnChannel(broadcast, r)));
}

module.exports = { startEventListener };
