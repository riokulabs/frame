// Whether an answer is the same for everybody with the same roles (RFC 22 rules 52 to 54).
import type { Access } from "@unpublished/access";

/** The same rules. Afterwards it says whether one of those that were asked for names the member. */
export function noted<Rules extends Pick<Access, "ruleOf">>(rules: Rules) {
  let hasNamed = false;
  const ruleOf: Access["ruleOf"] = (...asked) => {
    const rule = rules.ruleOf(...asked);
    hasNamed ||= rule.namesMember;
    return rule;
  };
  return { access: { ...rules, ruleOf }, namesMember: () => hasNamed };
}
