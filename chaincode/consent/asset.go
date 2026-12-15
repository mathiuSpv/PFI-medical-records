package consent

import (
	"encoding/json"
	"fmt"
	"time"

	"github.com/hyperledger/fabric-contract-api-go/v2/contractapi"
)

// Asset es el metadato público de un recurso FHIR: tipo, CID de IPFS del
// payload cifrado y hash del paciente. Nunca contiene el payload clínico.
type Asset struct {
	FhirResourceID string `json:"FhirResourceID"`
	IpfsCid        string `json:"IpfsCid"`
	OwnerOrg       string `json:"OwnerOrg"`
	PatientIDHash  string `json:"PatientIDHash"`
	ResourceType   string `json:"ResourceType"`
	// OriginChannel es el canal provincial donde se emitió el activo; en una
	// referencia del canal nacional conserva el de origen. Puede estar vacío en
	// registros anteriores a este campo.
	OriginChannel string `json:"OriginChannel"`
	Timestamp     string `json:"Timestamp"`
	TxID          string `json:"TxID"`
}

const assetKeyPrefix = "ASSET_"

func assetKey(fhirResourceID string) string {
	return assetKeyPrefix + fhirResourceID
}

// EmitAsset registra los metadatos de un recurso ya subido a IPFS. La subida es
// responsabilidad de la capa de aplicación (paso 5); el chaincode solo guarda
// el CID.
func (s *SmartContract) EmitAsset(ctx contractapi.TransactionContextInterface, fhirResourceID string, resourceType string, ipfsCid string, patientIDHash string) error {
	if fhirResourceID == "" || resourceType == "" || ipfsCid == "" || patientIDHash == "" {
		return fmt.Errorf("fhirResourceID, resourceType, ipfsCid y patientIDHash son obligatorios")
	}

	key := assetKey(fhirResourceID)
	existing, err := ctx.GetStub().GetState(key)
	if err != nil {
		return fmt.Errorf("error leyendo world state: %v", err)
	}
	if existing != nil {
		return fmt.Errorf("el activo %s ya fue emitido", fhirResourceID)
	}

	// Una clínica dada de baja no puede emitir aunque su peer siga en pie.
	ownerOrg, err := requireActiveCaller(ctx)
	if err != nil {
		return err
	}

	txTimestamp, err := ctx.GetStub().GetTxTimestamp()
	if err != nil {
		return fmt.Errorf("no se pudo obtener el timestamp de la transacción: %v", err)
	}

	asset := Asset{
		FhirResourceID: fhirResourceID,
		ResourceType:   resourceType,
		IpfsCid:        ipfsCid,
		PatientIDHash:  patientIDHash,
		OwnerOrg:       ownerOrg,
		OriginChannel:  ctx.GetStub().GetChannelID(),
		Timestamp:      txTimestamp.AsTime().UTC().Format(time.RFC3339),
		TxID:           ctx.GetStub().GetTxID(),
	}

	assetJSON, err := json.Marshal(asset)
	if err != nil {
		return err
	}
	return ctx.GetStub().PutState(key, assetJSON)
}

// readAsset devuelve el activo, o nil si no está emitido, para distinguir
// "no existe" de un error de lectura.
func readAsset(ctx contractapi.TransactionContextInterface, fhirResourceID string) (*Asset, error) {
	assetJSON, err := ctx.GetStub().GetState(assetKey(fhirResourceID))
	if err != nil {
		return nil, fmt.Errorf("error leyendo world state: %v", err)
	}
	if assetJSON == nil {
		return nil, nil
	}

	var asset Asset
	if err := json.Unmarshal(assetJSON, &asset); err != nil {
		return nil, err
	}
	return &asset, nil
}

// GetAsset devuelve los metadatos de un recurso. Query de solo lectura.
func (s *SmartContract) GetAsset(ctx contractapi.TransactionContextInterface, fhirResourceID string) (*Asset, error) {
	asset, err := readAsset(ctx, fhirResourceID)
	if err != nil {
		return nil, err
	}
	if asset == nil {
		return nil, fmt.Errorf("el activo %s no existe", fhirResourceID)
	}
	return asset, nil
}

// GetAllAssets devuelve todos los activos emitidos. Query de solo lectura.
func (s *SmartContract) GetAllAssets(ctx contractapi.TransactionContextInterface) ([]*Asset, error) {
	return getAllByPrefix[Asset](ctx, assetKeyPrefix)
}

// PublishAssetRef publica en el canal nacional la referencia de un activo
// emitido en un canal provincial, con los metadatos que necesitan CheckAccess y
// el envoltorio de clave. Una transacción no puede abarcar dos canales, por eso
// el BFF la invoca aparte tras otorgar el acceso (ver application/server/actions.js).
func (s *SmartContract) PublishAssetRef(ctx contractapi.TransactionContextInterface, fhirResourceID string, resourceType string, ipfsCid string, patientIDHash string, originChannel string) error {
	if fhirResourceID == "" || resourceType == "" || ipfsCid == "" || patientIDHash == "" || originChannel == "" {
		return fmt.Errorf("fhirResourceID, resourceType, ipfsCid, patientIDHash y originChannel son obligatorios")
	}

	// El dueño sale del firmante, nunca de un argumento, para que nadie atribuya
	// una referencia a otra organización.
	ownerOrg, err := requireActiveCaller(ctx)
	if err != nil {
		return err
	}

	existing, err := readAsset(ctx, fhirResourceID)
	if err != nil {
		return err
	}
	// Nunca pisar un activo nativo de este canal con una referencia.
	if existing != nil && existing.OriginChannel == ctx.GetStub().GetChannelID() {
		return fmt.Errorf("ya existe un activo nativo %s en este canal", fhirResourceID)
	}

	txTimestamp, err := ctx.GetStub().GetTxTimestamp()
	if err != nil {
		return fmt.Errorf("no se pudo obtener el timestamp de la transacción: %v", err)
	}

	asset := Asset{
		FhirResourceID: fhirResourceID,
		ResourceType:   resourceType,
		IpfsCid:        ipfsCid,
		PatientIDHash:  patientIDHash,
		OwnerOrg:       ownerOrg,
		OriginChannel:  originChannel,
		Timestamp:      txTimestamp.AsTime().UTC().Format(time.RFC3339),
		TxID:           ctx.GetStub().GetTxID(),
	}

	assetJSON, err := json.Marshal(asset)
	if err != nil {
		return err
	}
	return ctx.GetStub().PutState(assetKey(fhirResourceID), assetJSON)
}
