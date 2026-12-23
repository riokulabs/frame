// The names that JavaScript itself uses (RFC 13 rule 18). Nothing in an app can have one: code would get that in its place.
const names: readonly string[] = [
  ...["constructor", "hasOwnProperty", "isPrototypeOf", "propertyIsEnumerable", "prototype", "toLocaleString"],
  ...["toString", "valueOf"],
];

export const isUsedByJavaScript = (name: string): boolean => names.includes(name);
