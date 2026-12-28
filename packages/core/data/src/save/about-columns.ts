import type { Plain } from "@unpublished/conditions";

/** Of the record itself. For related records and for folded texts, another table is asked, and that would be from before a wait. */
export function isAboutColumns(plain: Plain): boolean {
  if ("and" in plain || "or" in plain) {
    return ("and" in plain ? plain.and : plain.or).every(isAboutColumns);
  }
  return "isMissing" in plain || ("field" in plain && plain.folded !== true);
}
