// What the rest of this package may use from here.
export { type ServiceDefinition, type ServiceInput, service, type UseService } from "./define-service.ts";
export { type ServiceFake, serviceKind, withFakes } from "./service-kind.ts";
export { type AppServices, isService, makeUse, noServices, ServiceError } from "./use-services.ts";
