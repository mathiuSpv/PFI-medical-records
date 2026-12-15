// Validación de conformidad FHIR R4 previa a la emisión del activo: una vez
// anclado en el ledger no se puede corregir sin romper la inmutabilidad.
// Valida estructura, cardinalidades (incluidos grupos [x]) y binding
// ('required' rechaza, 'preferred' advierte) contra la tabla de
// fhir-profiles.js. Un tipo sin perfil se rechaza.
'use strict';

const { PROFILES } = require('./fhir-profiles');

const ERROR = 'error';
const WARNING = 'warning';

function issue(severity, code, path, message) {
  return { severity, code, path, message };
}

// Regex de dateTime de FHIR R4; cubre también date e instant.
// No se usa Date.parse porque acepta formas como "July 15".
const FHIR_DATETIME = /^([0-9]([0-9]([0-9][1-9]|[1-9]0)|[1-9]00)|[1-9]000)(-(0[1-9]|1[0-2])(-(0[0-9]|[1-2][0-9]|3[0-1])(T([01][0-9]|2[0-3]):[0-5][0-9]:([0-5][0-9]|60)(\.[0-9]+)?(Z|[+-]((0[0-9]|1[0-3]):[0-5][0-9]|14:00)))?)?)?$/;

// Referencia literal "Tipo/id" con el id acotado según el estándar.
const FHIR_REFERENCE = /^[A-Za-z]+\/[A-Za-z0-9.-]{1,64}$/;

// No se valida la gramática UCUM completa: una unidad fuera de este conjunto
// solo genera advertencia.
const UCUM_SYSTEM = 'http://unitsofmeasure.org';
const UCUM_CONOCIDAS = new Set([
  'mm[Hg]', 'mmHg', 'mg', 'g', 'kg', 'mL', 'L', '/min', 'bpm',
  'mmol/L', 'mg/dL', 'cm', 'm', 'Cel', '%', '1', 'U/L', 'ng/mL', '10*3/uL',
]);

// CodeableConcept y Reference se validan solo por forma y contenido mínimo.
function typeMatches(type, value) {
  const isObject = value !== null && typeof value === 'object' && !Array.isArray(value);
  switch (type) {
    case 'string':
      return typeof value === 'string';
    case 'number':
      return typeof value === 'number';
    case 'integer':
      return typeof value === 'number' && Number.isInteger(value);
    case 'boolean':
      return typeof value === 'boolean';
    case 'array':
      return Array.isArray(value);
    case 'object':
      return isObject;
    case 'dateTime':
      return typeof value === 'string' && FHIR_DATETIME.test(value);
    case 'Quantity':
      return isObject && typeof value.value === 'number';
    case 'Range':
      // El detalle lo valida checkRange.
      return isObject;
    case 'Period':
      // Al menos uno de start/end.
      return isObject
        && (value.start !== undefined || value.end !== undefined)
        && (value.start === undefined || (typeof value.start === 'string' && FHIR_DATETIME.test(value.start)))
        && (value.end === undefined || (typeof value.end === 'string' && FHIR_DATETIME.test(value.end)));
    case 'CodeableConcept':
      return isObject && (Array.isArray(value.coding) || typeof value.text === 'string');
    case 'Reference':
      return isObject
        && ((typeof value.reference === 'string' && FHIR_REFERENCE.test(value.reference))
          || (value.identifier !== null && typeof value.identifier === 'object'));
    default:
      return true;
  }
}

// Acepta un `code` primitivo (status, intent) o un CodeableConcept con coding[].
function codingsOf(value) {
  if (typeof value === 'string') return [{ system: null, code: value }];
  if (value && Array.isArray(value.coding)) {
    return value.coding.map((c) => ({ system: c?.system ?? null, code: c?.code ?? null }));
  }
  return [];
}

function checkBinding(path, binding, value, issues) {
  const codings = codingsOf(value);
  if (codings.length === 0) {
    // Solo `text`: no es error de binding, pero el receptor no puede procesarlo.
    issues.push(issue(WARNING, 'binding-sin-codigo', path,
      'el elemento no trae un código verificable; sólo texto libre'));
    return;
  }

  for (const { system, code } of codings) {
    if (binding.values && !binding.values.includes(code)) {
      issues.push(issue(
        binding.strength === 'required' ? ERROR : WARNING,
        'codigo-fuera-del-valueset', path,
        `el código «${code}» no pertenece al conjunto admitido (${binding.values.join(', ')})`,
      ));
      continue;
    }
    if (binding.system && system && system !== binding.system) {
      issues.push(issue(
        binding.strength === 'required' ? ERROR : WARNING,
        'sistema-terminologico-inesperado', path,
        `el código proviene de «${system}» y el perfil liga este elemento a «${binding.system}»`,
      ));
    }
    if (binding.system && !system) {
      issues.push(issue(WARNING, 'sistema-terminologico-ausente', path,
        `el código no declara sistema; el perfil espera «${binding.system}»`));
    }
  }
}

function checkElement(path, spec, value, issues) {
  const present = value !== undefined && value !== null;

  if (!present) {
    if (spec.min >= 1) {
      issues.push(issue(ERROR, 'elemento-obligatorio-ausente', path,
        `el perfil exige este elemento (cardinalidad ${spec.min}..${spec.max})`));
    }
    return;
  }

  if (!typeMatches(spec.type, value)) {
    issues.push(issue(ERROR, 'tipo-invalido', path,
      `se esperaba ${spec.type} y se recibió ${Array.isArray(value) ? 'array' : typeof value}`));
    return;
  }

  if (Array.isArray(value)) {
    if (spec.max !== '*' && value.length > spec.max) {
      issues.push(issue(ERROR, 'cardinalidad-excedida', path,
        `${value.length} repeticiones para una cardinalidad máxima de ${spec.max}`));
    }
    if (value.length < spec.min) {
      issues.push(issue(ERROR, 'cardinalidad-insuficiente', path,
        `${value.length} repeticiones para una cardinalidad mínima de ${spec.min}`));
    }
    if (spec.element) {
      value.forEach((item, i) => {
        if (!typeMatches(spec.element, item)) {
          issues.push(issue(ERROR, 'elemento-de-array-invalido', `${path}[${i}]`,
            `cada repetición debe ser ${spec.element} y se recibió ${Array.isArray(item) ? 'array' : (item === null ? 'null' : typeof item)}`));
        }
      });
    }
  } else if (spec.max !== '*' && spec.max < 1) {
    issues.push(issue(ERROR, 'cardinalidad-excedida', path,
      'el perfil no admite este elemento'));
  }

  if (spec.binding) checkBinding(path, spec.binding, value, issues);
}

// Tipo de un miembro [x] según el sufijo de su nombre (valueQuantity -> Quantity).
// Un sufijo no listado se trata como 'object'.
const CHOICE_MEMBER_TYPE = {
  DateTime: 'dateTime', Instant: 'dateTime', Date: 'dateTime',
  String: 'string', Boolean: 'boolean', Integer: 'integer',
  Quantity: 'Quantity', Period: 'Period', Range: 'Range',
  CodeableConcept: 'CodeableConcept', Reference: 'Reference',
  Age: 'object', Ratio: 'object',
};

function choiceMemberType(groupName, member) {
  const base = groupName.replace('[x]', '');
  return CHOICE_MEMBER_TYPE[member.slice(base.length)] ?? 'object';
}

function checkQuantity(path, q, issues) {
  if (typeof q.value !== 'number' || !Number.isFinite(q.value)) {
    issues.push(issue(ERROR, 'quantity-sin-valor-numerico', path,
      'una Quantity debe tener value numérico'));
    return;
  }
  if (q.system && q.system !== UCUM_SYSTEM) {
    issues.push(issue(WARNING, 'quantity-sistema-no-ucum', path,
      `la unidad declara el sistema «${q.system}», no UCUM`));
  }
  if (q.system === UCUM_SYSTEM && !q.code) {
    issues.push(issue(ERROR, 'quantity-ucum-sin-code', path,
      'declara system UCUM pero no trae code de unidad'));
  }
  const unidad = q.code ?? q.unit;
  if (unidad && !UCUM_CONOCIDAS.has(unidad)) {
    issues.push(issue(WARNING, 'unidad-desconocida', path,
      `la unidad «${unidad}» no está en el conjunto conocido`));
  }
}

function checkRange(path, r, issues) {
  for (const limite of ['low', 'high']) {
    if (r[limite] !== undefined && typeof r[limite]?.value !== 'number') {
      issues.push(issue(ERROR, 'range-limite-invalido', `${path}.${limite}`,
        `${limite} debe ser una Quantity con value numérico`));
    }
  }
  if (typeof r.low?.value === 'number' && typeof r.high?.value === 'number'
      && r.low.value > r.high.value) {
    issues.push(issue(ERROR, 'range-invertido', path,
      `low (${r.low.value}) es mayor que high (${r.high.value})`));
  }
}

// FHIR admite un solo miembro por grupo [x]; dos a la vez invalidan el recurso.
function checkChoice(group, resource, issues) {
  const present = group.members.filter((m) => resource[m] !== undefined && resource[m] !== null);

  if (present.length === 0 && group.min >= 1) {
    issues.push(issue(ERROR, 'grupo-obligatorio-ausente', group.name,
      `el perfil exige uno de: ${group.members.join(', ')}`));
  }
  if (present.length > 1) {
    issues.push(issue(ERROR, 'grupo-ambiguo', group.name,
      `sólo puede estar presente uno de los miembros del grupo y vinieron ${present.length}: ${present.join(', ')}`));
    return;
  }
  if (present.length === 1) {
    const member = present[0];
    const type = choiceMemberType(group.name, member);
    const val = resource[member];
    if (!typeMatches(type, val)) {
      issues.push(issue(ERROR, 'miembro-tipo-invalido', member,
        `el miembro ${member} debe ser ${type} y el valor recibido no lo es`));
    } else if (type === 'Quantity') {
      checkQuantity(member, val, issues);
    } else if (type === 'Range') {
      checkRange(member, val, issues);
    }
  }
}

/**
 * Valida un recurso contra el perfil declarado para su tipo.
 *
 * @param {string} resourceType tipo declarado por quien emite.
 * @param {object} resource     recurso FHIR R4 completo.
 * @param {object} [profiles]   tabla de perfiles; parametrizable para los tests.
 * @returns {{ok: boolean, resourceType: string, issues: Array, errors: Array, warnings: Array}}
 *          `ok` es false si hay al menos un error.
 */
function validateResource(resourceType, resource, profiles = PROFILES) {
  const issues = [];

  if (resource === null || typeof resource !== 'object' || Array.isArray(resource)) {
    issues.push(issue(ERROR, 'recurso-invalido', '(raíz)',
      'el recurso debe ser un objeto JSON'));
    return result(resourceType, issues);
  }

  // El tipo declarado gobierna el consentimiento ABAC; debe coincidir con el del recurso.
  if (resource.resourceType !== resourceType) {
    issues.push(issue(ERROR, 'tipo-declarado-no-coincide', 'resourceType',
      `se emite como «${resourceType}» y el recurso declara «${resource.resourceType ?? '(ausente)'}»`));
    return result(resourceType, issues);
  }

  const profile = profiles[resourceType];
  if (!profile) {
    issues.push(issue(ERROR, 'tipo-sin-perfil', 'resourceType',
      `el bus no tiene perfil declarado para «${resourceType}» y no admite recursos que no puede verificar`));
    return result(resourceType, issues);
  }

  for (const [path, spec] of Object.entries(profile.elements)) {
    checkElement(path, spec, resource[path], issues);
  }
  for (const group of profile.choice ?? []) {
    checkChoice(group, resource, issues);
  }

  return result(resourceType, issues);
}

function result(resourceType, issues) {
  const errors = issues.filter((i) => i.severity === ERROR);
  const warnings = issues.filter((i) => i.severity === WARNING);
  return { ok: errors.length === 0, resourceType, issues, errors, warnings };
}

/** Error con el detalle de conformidad, para devolver al emisor. */
class ConformanceError extends Error {
  constructor(report) {
    const detail = report.errors.map((e) => `${e.path}: ${e.message}`).join('; ');
    super(`El recurso ${report.resourceType} no es conforme al perfil FHIR R4: ${detail}`);
    this.name = 'ConformanceError';
    this.status = 422; // Unprocessable Entity
    this.report = report;
  }
}

/** Valida y corta el flujo si el recurso no es conforme. */
function assertConformant(resourceType, resource) {
  const report = validateResource(resourceType, resource);
  if (!report.ok) throw new ConformanceError(report);
  return report;
}

module.exports = {
  validateResource,
  assertConformant,
  ConformanceError,
  supportedResourceTypes: () => Object.keys(PROFILES),
};
