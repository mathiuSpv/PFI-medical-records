// Perfiles FHIR R4 que valida conformance.js.
// No se usa el validador oficial de HL7 porque requiere una JVM y los paquetes
// completos de StructureDefinition; esta tabla cubre solo los tipos del
// Proyecto y cualquier otro tipo se rechaza ('tipo-sin-perfil').
//
//   elements: { <ruta>: { min, max, type, binding, element } }
//     max: número o '*'; min >= 1 vuelve obligatorio el elemento.
//     element: tipo de cada repetición cuando type es 'array'.
//     binding: { strength, system, values }; 'required' rechaza, 'preferred' advierte.
//   choice: grupos [x]; a lo sumo un miembro presente, al menos uno si min >= 1.
'use strict';

// Sistemas terminológicos referenciados por los perfiles.
const SYS = {
  loinc: 'http://loinc.org',
  snomed: 'http://snomed.info/sct',
  observationStatus: 'http://hl7.org/fhir/observation-status',
  diagnosticReportStatus: 'http://hl7.org/fhir/diagnostic-report-status',
  medicationRequestStatus: 'http://hl7.org/fhir/CodeSystem/medicationrequest-status',
  medicationRequestIntent: 'http://hl7.org/fhir/CodeSystem/medicationrequest-intent',
  conditionClinical: 'http://terminology.hl7.org/CodeSystem/condition-clinical',
  allergyClinical: 'http://terminology.hl7.org/CodeSystem/allergyintolerance-clinical',
};

// ValueSet cerrados en el estándar (binding required).
const VS = {
  observationStatus: [
    'registered', 'preliminary', 'final', 'amended',
    'corrected', 'cancelled', 'entered-in-error', 'unknown',
  ],
  diagnosticReportStatus: [
    'registered', 'partial', 'preliminary', 'final', 'amended',
    'corrected', 'appended', 'cancelled', 'entered-in-error', 'unknown',
  ],
  medicationRequestStatus: [
    'active', 'on-hold', 'cancelled', 'completed',
    'entered-in-error', 'stopped', 'draft', 'unknown',
  ],
  medicationRequestIntent: [
    'proposal', 'plan', 'order', 'original-order',
    'reflex-order', 'filler-order', 'instance-order', 'option',
  ],
  conditionClinical: [
    'active', 'recurrence', 'relapse', 'inactive', 'remission', 'resolved',
  ],
  allergyClinical: ['active', 'inactive', 'resolved'],
  allergyType: ['allergy', 'intolerance'],
  allergyCriticality: ['low', 'high', 'unable-to-assess'],
  administrativeGender: ['male', 'female', 'other', 'unknown'],
  encounterStatus: [
    'planned', 'arrived', 'triaged', 'in-progress', 'onleave',
    'finished', 'cancelled', 'entered-in-error', 'unknown',
  ],
};

const PROFILES = {
  // Resultados de mediciones y estudios.
  Observation: {
    elements: {
      status: {
        min: 1, max: 1, type: 'string',
        binding: { strength: 'required', system: SYS.observationStatus, values: VS.observationStatus },
      },
      code: {
        min: 1, max: 1, type: 'CodeableConcept',
        binding: { strength: 'preferred', system: SYS.loinc },
      },
      subject: { min: 1, max: 1, type: 'Reference' },
      performer: { min: 0, max: '*', type: 'array', element: 'Reference' },
      component: { min: 0, max: '*', type: 'array', element: 'object' },
    },
    choice: [
      { name: 'effective[x]', min: 0, members: ['effectiveDateTime', 'effectivePeriod', 'effectiveInstant'] },
      { name: 'value[x]', min: 0, members: ['valueQuantity', 'valueCodeableConcept', 'valueString', 'valueBoolean', 'valueInteger', 'valueRange', 'valueRatio'] },
    ],
  },

  DiagnosticReport: {
    elements: {
      status: {
        min: 1, max: 1, type: 'string',
        binding: { strength: 'required', system: SYS.diagnosticReportStatus, values: VS.diagnosticReportStatus },
      },
      code: {
        min: 1, max: 1, type: 'CodeableConcept',
        binding: { strength: 'preferred', system: SYS.loinc },
      },
      subject: { min: 1, max: 1, type: 'Reference' },
      result: { min: 0, max: '*', type: 'array', element: 'Reference' },
    },
    choice: [
      { name: 'effective[x]', min: 0, members: ['effectiveDateTime', 'effectivePeriod'] },
    ],
  },

  // Diagnósticos.
  Condition: {
    elements: {
      clinicalStatus: {
        min: 0, max: 1, type: 'CodeableConcept',
        binding: { strength: 'required', system: SYS.conditionClinical, values: VS.conditionClinical },
      },
      code: {
        min: 1, max: 1, type: 'CodeableConcept',
        binding: { strength: 'preferred', system: SYS.snomed },
      },
      subject: { min: 1, max: 1, type: 'Reference' },
    },
    choice: [
      { name: 'onset[x]', min: 0, members: ['onsetDateTime', 'onsetAge', 'onsetPeriod', 'onsetRange', 'onsetString'] },
    ],
  },

  // Prescripción electrónica (Ley 27.553).
  MedicationRequest: {
    elements: {
      status: {
        min: 1, max: 1, type: 'string',
        binding: { strength: 'required', system: SYS.medicationRequestStatus, values: VS.medicationRequestStatus },
      },
      intent: {
        min: 1, max: 1, type: 'string',
        binding: { strength: 'required', system: SYS.medicationRequestIntent, values: VS.medicationRequestIntent },
      },
      subject: { min: 1, max: 1, type: 'Reference' },
      dosageInstruction: { min: 0, max: '*', type: 'array', element: 'object' },
    },
    choice: [
      { name: 'medication[x]', min: 1, members: ['medicationCodeableConcept', 'medicationReference'] },
    ],
  },

  // Alergias e intolerancias.
  AllergyIntolerance: {
    elements: {
      clinicalStatus: {
        min: 0, max: 1, type: 'CodeableConcept',
        binding: { strength: 'required', system: SYS.allergyClinical, values: VS.allergyClinical },
      },
      type: {
        min: 0, max: 1, type: 'string',
        binding: { strength: 'required', values: VS.allergyType },
      },
      criticality: {
        min: 0, max: 1, type: 'string',
        binding: { strength: 'required', values: VS.allergyCriticality },
      },
      code: {
        min: 1, max: 1, type: 'CodeableConcept',
        binding: { strength: 'preferred', system: SYS.snomed },
      },
      patient: { min: 1, max: 1, type: 'Reference' },
    },
    choice: [],
  },

  Patient: {
    elements: {
      name: { min: 1, max: '*', type: 'array', element: 'object' },
      gender: {
        min: 0, max: 1, type: 'string',
        binding: { strength: 'required', values: VS.administrativeGender },
      },
      birthDate: { min: 0, max: 1, type: 'dateTime' },
    },
    choice: [],
  },

  // class es una Coding, se valida solo como objeto.
  Encounter: {
    elements: {
      status: {
        min: 1, max: 1, type: 'string',
        binding: { strength: 'required', values: VS.encounterStatus },
      },
      class: { min: 1, max: 1, type: 'object' },
      subject: { min: 1, max: 1, type: 'Reference' },
    },
    choice: [],
  },
};

module.exports = { PROFILES, SYS, VS };
