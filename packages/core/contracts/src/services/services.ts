// What the rest of this package may use from here.
export { type ServiceDefinition, type ServiceInput, service, type UseService } from "./define-service.ts";
export { type SecretReference, type SingletonDefinition, singleton } from "./define-singleton.ts";
export { type Fake, type ServiceFake, type SingletonFake, serviceKind, withFakes } from "./service-kind.ts";
export { type AppWithSecrets, type FoundSecret, type KnownSingletons, singletonKind } from "./singleton-kind.ts";
export { type AppServices, isService, isSingleton, makeUse, noServices, ServiceError } from "./use-services.ts";
