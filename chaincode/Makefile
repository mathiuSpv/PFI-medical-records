# Targets del chaincode: tests, cobertura y mutation testing.
#
# `make mutation` corre gremlins sobre el código fuente; no es la inyección de
# fallos de los *_test.go. El coeficiente de timeout alto compensa que cada
# mutante recompila. Se excluyen los mocks generados.

GREMLINS_FLAGS = --timeout-coefficient 100 -E "mocks/"
# Umbrales mínimos: gremlins sale con error si no se alcanzan.
GREMLINS_THRESHOLDS = --threshold-efficacy 90 --threshold-mcover 90

.PHONY: test cover mutation install-tools

test:
	go test ./consent/

cover:
	go test ./consent/ -coverprofile=cover.out
	go tool cover -func=cover.out | tail -1

mutation:
	gremlins unleash ./consent/ $(GREMLINS_FLAGS) $(GREMLINS_THRESHOLDS)

# Instala gremlins en $GOBIN. Correr una vez antes de `make mutation`.
install-tools:
	go install github.com/go-gremlins/gremlins/cmd/gremlins@latest
