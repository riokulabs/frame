// The process that `routes` starts.
import { alwaysCovers, aroundKind, routeKind } from "@unpublished/routes";
import { asProblem } from "../answer.ts";
import { answerWith } from "../in-child.ts";

await answerWith((prepared) => {
  if (!prepared.ok) {
    return { ok: false, result: null, problems: prepared.problems.map(asProblem) };
  }
  const { entries } = prepared.value;
  const { around } = entries.of(aroundKind);
  const { routes: all, closed, changed } = entries.of(routeKind);
  const routes = all.map((route) => ({
    name: route.name,
    file: route.file,
    isOpen: route.isOpen,
    roles: [...(route.roles ?? [])],
    right: route.isOpen ? null : (route.action ?? null),
    plugin: route.plugin ?? null,
    runsAs: route.runsAs ?? null,
    rules: around(route).map(({ name, file, address, roles = [], code }) => ({
      address: name,
      file,
      roles: [...roles],
      hasCode: code !== undefined,
      isForAll: alwaysCovers(address, route.address),
    })),
  }));
  return {
    ok: true,
    result: {
      routes,
      closed: closed.map(({ name, plugin = "" }) => ({ name, plugin })),
      ofPlugins: changed.left.map((one) => ({ ...one, extendedIn: [...one.extendedIn] })),
    },
    problems: [],
  };
});
