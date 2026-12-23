// What a plugin gets as its settings (RFC 10).

/** A text that does not show itself: printed, as a text and as JSON it is "[secret]". */
export interface Secret {
  reveal(): string;
}

export type SettingValue = string | number | boolean | readonly (string | number | boolean)[] | Secret;

/** The settings of one plugin. As JSON and printed, it shows each one that has a value. */
export interface Settings {
  /**
   * Undefined when the setting has no value. Throws a `PluginError` for a name that is not in the plugin's manifest.
   * `T` is the author's word and is not checked.
   */
  get<T extends SettingValue | undefined = SettingValue | undefined>(name: string): T;
}
