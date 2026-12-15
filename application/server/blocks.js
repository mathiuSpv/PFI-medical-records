// Consulta de bloques por TxID vía el system chaincode qscc. Devuelve solo la
// cabecera y el conteo de transacciones, sin los payloads.
'use strict';

const { common } = require('@hyperledger/fabric-protos');

const { getConn } = require('./connections');
const { channelReaders } = require('./readmodel');
const { NATIONAL_CHANNEL, getChannels } = require('../src/config');

// TxID de Fabric: SHA-256 en hexadecimal. Se valida antes de llamar al peer.
const TXID_RE = /^[0-9a-f]{64}$/i;

const aHex = (valor) => {
  if (!valor) return '';
  // getDataHash() puede devolver string base64 o Uint8Array.
  const bytes = typeof valor === 'string' ? Buffer.from(valor, 'base64') : Buffer.from(valor);
  return bytes.toString('hex');
};

// Cabecera del bloque que contiene la tx. El canal viene del access-log
// (_channel); si la org no es miembro, se usa un lector del canal (channelReaders).
async function blockByTxId(orgKey, txId, channel = NATIONAL_CHANNEL) {
  if (!TXID_RE.test(String(txId ?? ''))) {
    throw new Error('TxID inválido: se espera un hexadecimal de 64 caracteres');
  }
  const canal = channel || NATIONAL_CHANNEL;
  if (!getChannels().includes(canal)) {
    throw new Error(`Canal desconocido: ${canal}`);
  }

  const reader = channelReaders().find((r) => r.channel === canal);
  const readerOrg = reader ? reader.orgKey : orgKey;
  const { gateway } = await getConn(readerOrg, canal);
  const qscc = gateway.getNetwork(canal).getContract('qscc');
  const bytes = await qscc.evaluateTransaction('GetBlockByTxID', canal, txId);
  const bloque = common.Block.deserializeBinary(bytes);

  const header = bloque.getHeader();
  if (!header) throw new Error('El bloque no trae cabecera');

  return {
    txId,
    canal,
    // uint64: jspb lo devuelve como string si excede un number seguro.
    numero: String(header.getNumber()),
    dataHash: aHex(header.getDataHash()),
    previousHash: aHex(header.getPreviousHash()),
    transacciones: bloque.getData()?.getDataList()?.length ?? 0,
  };
}

module.exports = { blockByTxId, TXID_RE };
