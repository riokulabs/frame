// The framework's own codes: a report may show them, whatever threw the error (RFC 11 rule 41).
import type {
  ActionCodeName,
  LoadCode,
  LockCode,
  PluginError,
  Refusal,
  ResolveCode,
  RunCode,
  SafetyCode,
  ServiceError,
  SettingsCode,
} from "@unpublished/contracts";

type OwnCode =
  | ActionCodeName
  | LoadCode
  | LockCode
  | PluginError["code"]
  | Refusal["code"]
  | ResolveCode
  | SafetyCode
  | RunCode
  | ServiceError["code"]
  | SettingsCode
  /** `later` was called where nobody is signed in. */
  | "job.needs_role"
  /** The code of the app asked for too much at once. */
  | "data.query_too_large"
  /** The program around the app has read the body of a request before the app. */
  | "request.body_used";

/** An object, so that the compiler names each code that is missing here. */
const codes: Record<OwnCode, true> = {
  "action.duplicate_name": true,
  "action.forbidden_call": true,
  "action.forbidden_write": true,
  "action.invalid_definition": true,
  "action.invalid_event": true,
  "action.reserved_name": true,
  "action.unknown": true,
  "action.unknown_call": true,
  "action.unknown_collection": true,
  "action.unknown_write": true,
  "action.write_not_allowed": true,
  "action.wrong_owner": true,
  "app.config_not_loaded": true,
  "app.invalid_config": true,
  "app.lock_invalid": true,
  "app.lock_mismatch": true,
  "app.lock_missing": true,
  "app.lock_not_written": true,
  "app.similar_folder": true,
  "app.uncaught_error": true,
  "data.query_too_large": true,
  "input.invalid": true,
  "job.needs_role": true,
  "job.invalid_schedule": true,
  "job.unknown": true,
  "plugin.address_taken": true,
  "plugin.circular_need": true,
  "plugin.duplicate_key": true,
  "plugin.incompatible_capability": true,
  "plugin.invalid_choice": true,
  "plugin.invalid_manifest": true,
  "plugin.load_failed": true,
  "plugin.manifest_mismatch": true,
  "plugin.missing_capability": true,
  "plugin.not_chosen": true,
  "plugin.not_installed": true,
  "plugin.not_running": true,
  "plugin.several_providers": true,
  "plugin.start_failed": true,
  "plugin.stop_failed": true,
  "plugin.undeclared_capability": true,
  "plugin.undeclared_setting": true,
  "plugin.wrong_framework": true,
  "request.body_used": true,
  "server.stop_failed": true,
  "security.unsafe_start": true,
  "service.circular": true,
  "service.closed": true,
  "service.invalid": true,
  "service.not_offered": true,
  "service.too_slow": true,
  "settings.file_not_loaded": true,
  "settings.invalid_value": true,
  "settings.missing": true,
  "settings.secret_missing": true,
  "settings.unknown": true,
};
const names = new Set<unknown>(Object.keys(codes));

export const isOwnCode = (code: unknown): code is OwnCode => names.has(code);
