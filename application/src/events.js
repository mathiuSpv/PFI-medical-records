// Listener de eventos de chaincode, usado por demo.js y listen.js.
'use strict';

const { GatewayError } = require('@hyperledger/fabric-gateway');
const grpc = require('@grpc/grpc-js');
const { CHAINCODE_NAME } = require('./config');

const utf8Decoder = new TextDecoder();

function decodeEventPayload(event) {
  return JSON.parse(utf8Decoder.decode(event.payload));
}

// Devuelve { events, done }: events debe cerrarse con .close(); done resuelve
// al terminar la lectura.
async function listenForEvents(network, onEvent) {
  const events = await network.getChaincodeEvents(CHAINCODE_NAME);

  const done = (async () => {
    try {
      for await (const event of events) {
        onEvent(event, decodeEventPayload(event));
      }
    } catch (err) {
      // events.close() llega como GatewayError CANCELLED: es el cierre esperado.
      const isExpectedCancel = err instanceof GatewayError && err.code === grpc.status.CANCELLED.valueOf();
      if (!isExpectedCancel) {
        throw err;
      }
    }
  })();

  return { events, done };
}

module.exports = { listenForEvents };
