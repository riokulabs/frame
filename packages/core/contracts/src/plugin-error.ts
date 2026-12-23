type PluginErrorCode =
  "plugin.undeclared_capability" | "plugin.undeclared_setting" | "plugin.manifest_mismatch" | "plugin.not_running";

/**
 * Thrown when plugins are connected, when one asks for a capability or a setting that it did not name (RFC 8 rules 47
 * and 50, RFC 10 rule 35), and when it calls a plugin that was asked to stop (RFC 11 rule 22)
 * or whose code was not loaded (RFC 12 rule 21).
 */
export class PluginError extends Error {
  readonly code: PluginErrorCode;
  readonly fix: string;

  constructor(code: PluginErrorCode, message: string, fix: string) {
    super(message);
    this.code = code;
    this.fix = fix;
  }
}
