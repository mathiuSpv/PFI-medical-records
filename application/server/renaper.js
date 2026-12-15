// Simulación de RENAPER: busca el DNI en sample-data/renaper.json.
// Es informativo: no condiciona ninguna transacción del chaincode.
'use strict';

const padron = require('../sample-data/renaper.json');

// Latencia simulada de consulta externa.
const demora = () => new Promise((r) => setTimeout(r, 400 + Math.random() * 300));

async function validar(dni) {
  await demora();
  const persona = padron.find((p) => p.dni === String(dni).trim());
  if (!persona) return { found: false, dni };
  const { dni: _, ...datos } = persona;
  return { found: true, dni, persona: datos };
}

module.exports = { validar };
