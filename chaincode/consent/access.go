package consent

import (
	"encoding/json"
	"encoding/pem"
	"fmt"
	"time"

	"github.com/hyperledger/fabric-contract-api-go/v2/contractapi"
)

const (
	// DecisionPermit y DecisionDeny son los únicos valores posibles de
	// AccessLog.Decision.
	DecisionPermit = "PERMIT"
	DecisionDeny   = "DENY"

	// EventAccessPermitted dispara la entrega de clave off-chain (paso 5): la
	// org dueña del recurso lo escucha y envuelve la clave AES para el
	// solicitante.
	EventAccessPermitted = "AccessPermitted"
)

// AccessLog es el registro de auditoría de cada evaluación de acceso, PERMIT o
// DENY. Se guarda con una clave por TxID y nunca se sobreescribe.
type AccessLog struct {
	TxID string `json:"TxID"`
	// FhirResourceID identifica el recurso pedido, no solo su tipo.
	FhirResourceID string `json:"FhirResourceID"`
	Timestamp      string `json:"Timestamp"`
	RequesterOrg   string `json:"RequesterOrg"`
	// ResourceType y PatientIDHash se derivan del activo y no del solicitante,
	// para que no pueda hacer coincidir un consentimiento que no aplica.
	ResourceType  string `json:"ResourceType"`
	PatientIDHash string `json:"PatientIDHash"`
	AssetOwnerOrg string `json:"AssetOwnerOrg"`
	Decision      string `json:"Decision"`
	Reason        string `json:"Reason"`
	// RequesterCertPEM es el certificado X.509 (PEM) del firmante. Va en el
	// evento PERMIT para que la org dueña envuelva la clave AES sin buscarlo en
	// otro lado (paso 5).
	RequesterCertPEM string `json:"RequesterCertPEM"`
}

const accessLogKeyPrefix = "ACCESSLOG_"

func accessLogKey(txID string) string {
	return accessLogKeyPrefix + txID
}

// CheckAccess evalúa ABAC con deny por defecto sobre un recurso: da PERMIT solo
// si la org solicitante tiene un Consent vigente que cubra el tipo del activo
// para su paciente, y audita cada decisión en el ledger.
//
// El tipo y el paciente se derivan del activo, y la org solicitante del MSPID
// del firmante, nunca de argumentos: de lo contrario el solicitante podría
// hacerse pasar por otra org o elegir valores que hagan coincidir un
// consentimiento que no cubre el recurso.
//
// El consentimiento es por (paciente, resource type) porque se consienten
// categorías de información; la evaluación y su auditoría son por recurso.
func (s *SmartContract) CheckAccess(ctx contractapi.TransactionContextInterface, fhirResourceID string) (string, error) {
	if fhirResourceID == "" {
		return "", fmt.Errorf("fhirResourceID es obligatorio")
	}

	// Un activo inexistente se rechaza como error y no se audita: el AccessLog
	// registra decisiones sobre recursos reales, y sondear identificadores no
	// revela nada porque los metadatos ya son públicos en el canal.
	asset, err := readAsset(ctx, fhirResourceID)
	if err != nil {
		return "", err
	}
	if asset == nil {
		return "", fmt.Errorf("el activo %s no existe", fhirResourceID)
	}
	resourceType := asset.ResourceType
	patientIDHash := asset.PatientIDHash

	requesterOrg, err := ctx.GetClientIdentity().GetMSPID()
	if err != nil {
		return "", fmt.Errorf("no se pudo determinar la organización solicitante: %v", err)
	}

	requesterCert, err := ctx.GetClientIdentity().GetX509Certificate()
	if err != nil {
		return "", fmt.Errorf("no se pudo obtener el certificado del solicitante: %v", err)
	}
	requesterCertPEM := string(pem.EncodeToMemory(&pem.Block{Type: "CERTIFICATE", Bytes: requesterCert.Raw}))

	txTimestamp, err := ctx.GetStub().GetTxTimestamp()
	if err != nil {
		return "", fmt.Errorf("no se pudo obtener el timestamp de la transacción: %v", err)
	}
	now := txTimestamp.AsTime()

	// La org tiene que estar activa en el bus: una clínica dada de baja puede
	// conservar consentimientos sin revocar. Se resuelve como DENY y no como
	// error para que el intento quede auditado.
	requesterActiva, err := isClinicActive(ctx, requesterOrg)
	if err != nil {
		return "", err
	}

	decision := DecisionDeny
	reason := "no existe consentimiento"

	if !requesterActiva {
		reason = "organización no habilitada en el bus (no registrada o dada de baja)"
	} else {
		consentJSON, err := ctx.GetStub().GetState(consentKey(patientIDHash, requesterOrg))
		if err != nil {
			return "", fmt.Errorf("error leyendo world state: %v", err)
		}

		if consentJSON != nil {
			var consentRecord Consent
			if err := json.Unmarshal(consentJSON, &consentRecord); err != nil {
				return "", err
			}

			expiry, err := time.Parse(time.RFC3339, consentRecord.Expiry)
			if err != nil {
				return "", fmt.Errorf("expiry de consentimiento corrupto: %v", err)
			}

			switch {
			case consentRecord.Revoked:
				reason = "consentimiento revocado"
			case !now.Before(expiry):
				reason = "consentimiento vencido"
			case !containsString(consentRecord.ResourceTypes, resourceType):
				reason = "resource type no autorizado por el consentimiento"
			default:
				decision = DecisionPermit
				reason = ""
			}
		}
	}

	logEntry := AccessLog{
		TxID:             ctx.GetStub().GetTxID(),
		FhirResourceID:   fhirResourceID,
		Timestamp:        now.UTC().Format(time.RFC3339),
		RequesterOrg:     requesterOrg,
		ResourceType:     resourceType,
		PatientIDHash:    patientIDHash,
		AssetOwnerOrg:    asset.OwnerOrg,
		Decision:         decision,
		Reason:           reason,
		RequesterCertPEM: requesterCertPEM,
	}
	logJSON, err := json.Marshal(logEntry)
	if err != nil {
		return "", err
	}
	if err := ctx.GetStub().PutState(accessLogKey(logEntry.TxID), logJSON); err != nil {
		return "", fmt.Errorf("no se pudo registrar la auditoría: %v", err)
	}

	if decision == DecisionPermit {
		if err := ctx.GetStub().SetEvent(EventAccessPermitted, logJSON); err != nil {
			return "", fmt.Errorf("no se pudo emitir el evento %s: %v", EventAccessPermitted, err)
		}
	}

	return decision, nil
}

// GetAccessLog devuelve el registro de auditoría de una transacción de
// CheckAccess puntual. Query de solo lectura.
func (s *SmartContract) GetAccessLog(ctx contractapi.TransactionContextInterface, txID string) (*AccessLog, error) {
	logJSON, err := ctx.GetStub().GetState(accessLogKey(txID))
	if err != nil {
		return nil, fmt.Errorf("error leyendo world state: %v", err)
	}
	if logJSON == nil {
		return nil, fmt.Errorf("no existe registro de auditoría para la tx %s", txID)
	}

	var logEntry AccessLog
	if err := json.Unmarshal(logJSON, &logEntry); err != nil {
		return nil, err
	}
	return &logEntry, nil
}

// GetAllAccessLogs devuelve toda la auditoría de accesos (PERMIT y DENY).
// Query de solo lectura.
func (s *SmartContract) GetAllAccessLogs(ctx contractapi.TransactionContextInterface) ([]*AccessLog, error) {
	return getAllByPrefix[AccessLog](ctx, accessLogKeyPrefix)
}
