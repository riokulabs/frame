type PluginErrorCode = "plugin.undeclared_capability" | "plugin.invalid_manifest";

/** Thrown when plugins are connected, and when one asks for a capability that it did not name (RFC 8 rules 47 and 50). */
export class PluginError extends Error {
  readonly code: PluginErrorCode;
  readonly fix: string;

  constructor(code: PluginErrorCode, message: string, fix: string) {
    super(message);
    this.code = code;
    this.fix = fix;
  }
}
