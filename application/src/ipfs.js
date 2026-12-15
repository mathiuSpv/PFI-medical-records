// Cliente mínimo de la API HTTP de Kubo (network.sh ipfsUp).
'use strict';

const { IPFS_API_URL } = require('./config');

async function uploadToIPFS(buffer, filename = 'resource.bin') {
  const form = new FormData();
  form.append('file', new Blob([buffer]), filename);

  const res = await fetch(`${IPFS_API_URL}/api/v0/add`, { method: 'POST', body: form });
  if (!res.ok) {
    throw new Error(`IPFS add falló: ${res.status} ${await res.text()}`);
  }
  const { Hash: cid } = await res.json();
  return cid;
}

// Calcula el CID sin almacenar el contenido (only-hash=true).
// Se delega en el nodo porque el CID depende del troceo UnixFS, el codec y la
// versión de CID; calcularlo localmente daría diferencias no debidas al contenido.
async function computeCID(buffer, filename = 'resource.bin') {
  const form = new FormData();
  form.append('file', new Blob([buffer]), filename);

  const res = await fetch(`${IPFS_API_URL}/api/v0/add?only-hash=true`, { method: 'POST', body: form });
  if (!res.ok) {
    throw new Error(`IPFS add --only-hash falló: ${res.status} ${await res.text()}`);
  }
  const { Hash: cid } = await res.json();
  return cid;
}

async function downloadFromIPFS(cid) {
  const res = await fetch(`${IPFS_API_URL}/api/v0/cat?arg=${encodeURIComponent(cid)}`, { method: 'POST' });
  if (!res.ok) {
    throw new Error(`IPFS cat falló: ${res.status} ${await res.text()}`);
  }
  return Buffer.from(await res.arrayBuffer());
}

module.exports = { uploadToIPFS, computeCID, downloadFromIPFS };
