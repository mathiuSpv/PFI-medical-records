// Cifrado del payload clínico (AES-256-GCM) y envoltura de la clave AES para
// el certificado X.509 del destinatario.
// Los certificados de Fabric (cryptogen) son EC P-256, no RSA: la envoltura es
// tipo ECIES (ECDH efímero -> HKDF -> AES-256-GCM sobre la clave del recurso).
'use strict';

const crypto = require('node:crypto');

const GCM_IV_LENGTH = 12; // 96 bits, tamaño recomendado para GCM
const GCM_TAG_LENGTH = 16; // 128 bits
const HKDF_SALT_LENGTH = 16; // salt aleatorio por envoltura

// Tag GCM que no verifica: contenido adulterado, blob ajeno o clave/AAD
// incorrectos. 409 como el resto de las violaciones de integridad.
class AuthenticationError extends Error {
  constructor(message) {
    super(message);
    this.name = 'AuthenticationError';
    this.code = 'auth-gcm-fallida';
    this.status = 409;
  }
}

// El AAD no se guarda: quien descifra lo reconstruye con valores que ambos
// extremos conocen.
function aad(...parts) {
  return Buffer.from(parts.join('|'), 'utf8');
}

// Liga el blob al activo (id, tipo, paciente): un ciphertext de otro activo no
// descifra. Complementa la verificación de integrity.js.
function assetAAD(fhirResourceID, resourceType, patientIDHash) {
  return aad('pfi:asset', fhirResourceID, resourceType, patientIDHash);
}

// Liga el sobre de clave a su recurso.
function keyWrapAAD(fhirResourceID) {
  return aad('pfi:keywrap', fhirResourceID);
}

// Devuelve { blob, aesKey }; blob = iv || authTag || ciphertext.
// aesKey nunca se persiste en el ledger ni en IPFS.
function encryptResource(plaintextObj, aadBuf) {
  const aesKey = crypto.randomBytes(32); // AES-256
  const iv = crypto.randomBytes(GCM_IV_LENGTH);

  const cipher = crypto.createCipheriv('aes-256-gcm', aesKey, iv);
  if (aadBuf) cipher.setAAD(aadBuf);
  const plaintext = Buffer.from(JSON.stringify(plaintextObj), 'utf8');
  const ciphertext = Buffer.concat([cipher.update(plaintext), cipher.final()]);
  const authTag = cipher.getAuthTag();

  const blob = Buffer.concat([iv, authTag, ciphertext]);
  return { blob, aesKey };
}

// Requiere el mismo aadBuf usado al cifrar; si no verifica lanza AuthenticationError.
function decryptResource(blob, aesKey, aadBuf) {
  const iv = blob.subarray(0, GCM_IV_LENGTH);
  const authTag = blob.subarray(GCM_IV_LENGTH, GCM_IV_LENGTH + GCM_TAG_LENGTH);
  const ciphertext = blob.subarray(GCM_IV_LENGTH + GCM_TAG_LENGTH);

  const decipher = crypto.createDecipheriv('aes-256-gcm', aesKey, iv);
  if (aadBuf) decipher.setAAD(aadBuf);
  decipher.setAuthTag(authTag);
  let plaintext;
  try {
    plaintext = Buffer.concat([decipher.update(ciphertext), decipher.final()]);
  } catch {
    throw new AuthenticationError('el contenido no pudo autenticarse (tag GCM inválido)');
  }
  return JSON.parse(plaintext.toString('utf8'));
}

// Devuelve el sobre serializable (base64/PEM) para la entrega off-chain (paso 5).
function wrapKeyForRecipient(aesKey, recipientCertPem, aadBuf) {
  const recipientCert = new crypto.X509Certificate(recipientCertPem);
  const recipientPublicKey = recipientCert.publicKey;

  const ephemeral = crypto.generateKeyPairSync('ec', { namedCurve: 'prime256v1' });
  const sharedSecret = crypto.diffieHellman({
    privateKey: ephemeral.privateKey,
    publicKey: recipientPublicKey,
  });

  // Salt aleatorio por envoltura, viaja en el sobre.
  const salt = crypto.randomBytes(HKDF_SALT_LENGTH);
  const wrappingKey = Buffer.from(
    crypto.hkdfSync('sha256', sharedSecret, salt, Buffer.from('pfi-medical-records:key-wrap'), 32),
  );

  const iv = crypto.randomBytes(GCM_IV_LENGTH);
  const cipher = crypto.createCipheriv('aes-256-gcm', wrappingKey, iv);
  if (aadBuf) cipher.setAAD(aadBuf);
  const wrappedKey = Buffer.concat([cipher.update(aesKey), cipher.final()]);
  const authTag = cipher.getAuthTag();

  return {
    recipientSubject: recipientCert.subject,
    ephemeralPublicKeyPem: ephemeral.publicKey.export({ type: 'spki', format: 'pem' }).toString(),
    salt: salt.toString('base64'),
    iv: iv.toString('base64'),
    authTag: authTag.toString('base64'),
    wrappedKey: wrappedKey.toString('base64'),
  };
}

// Devuelve la aesKey. Requiere el mismo aadBuf; un sobre sin salt (formato
// anterior) usa salt vacío.
function unwrapKey(envelope, recipientPrivateKey, aadBuf) {
  const ephemeralPublicKey = crypto.createPublicKey(envelope.ephemeralPublicKeyPem);
  const sharedSecret = crypto.diffieHellman({
    privateKey: recipientPrivateKey,
    publicKey: ephemeralPublicKey,
  });

  const salt = envelope.salt ? Buffer.from(envelope.salt, 'base64') : Buffer.alloc(0);
  const wrappingKey = Buffer.from(
    crypto.hkdfSync('sha256', sharedSecret, salt, Buffer.from('pfi-medical-records:key-wrap'), 32),
  );

  const decipher = crypto.createDecipheriv('aes-256-gcm', wrappingKey, Buffer.from(envelope.iv, 'base64'));
  if (aadBuf) decipher.setAAD(aadBuf);
  decipher.setAuthTag(Buffer.from(envelope.authTag, 'base64'));
  try {
    return Buffer.concat([
      decipher.update(Buffer.from(envelope.wrappedKey, 'base64')),
      decipher.final(),
    ]);
  } catch {
    throw new AuthenticationError('el sobre de clave no pudo autenticarse (tag GCM inválido)');
  }
}

module.exports = {
  encryptResource,
  decryptResource,
  wrapKeyForRecipient,
  unwrapKey,
  assetAAD,
  keyWrapAAD,
  AuthenticationError,
};
