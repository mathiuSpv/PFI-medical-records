// Package consent implementa el chaincode de consentimiento y ABAC: registro
// de metadatos de activos FHIR, otorgamiento y revocación de consentimiento
// entre organizaciones, y control de acceso con auditoría inmutable.
//
// Todo el paquete debe ser determinista: nada de time.Now(), math/rand ni
// llamadas de red, solo ctx.GetStub() y ctx.GetClientIdentity(), que todos los
// peers endorsers calculan igual para la misma transacción.
package consent

import "github.com/hyperledger/fabric-contract-api-go/v2/contractapi"

// SmartContract agrupa las funciones del chaincode.
type SmartContract struct {
	contractapi.Contract
}
