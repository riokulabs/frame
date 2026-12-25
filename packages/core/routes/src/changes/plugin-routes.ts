// The addresses that plugins answer, as their `describe` names them.
import type { DescribedRoute } from "@unpublished/contracts";
import type { AddressPart, RouteAddress } from "../address.ts";

/** An address that a plugin answers, such as "/api/v1", with all below it. */
export interface PluginAddresses {
  readonly plugin: string;
  readonly address: string;
  /** Each single address with its method. Absent if the plugin does not say it. */
  readonly routes?: readonly DescribedRoute[];
}
export interface PluginRoute {
  readonly plugin: string;
  /** As an app writes it, such as "GET /api/v1/tickets/:id". */
  readonly name: string;
  readonly address: RouteAddress;
  /** The action behind it, or `<collection>.read`. */
  readonly offers?: string;
}

export const pluginRoutesIn = (edges: readonly PluginAddresses[]): readonly PluginRoute[] =>
  edges.flatMap(({ plugin, routes = [] }) =>
    routes.map(({ address, offers }) => {
      const [method = "", path = ""] = address.split(" ");
      const parts = path
        .split("/")
        .filter(Boolean)
        .map((part): AddressPart => (part.startsWith("{") ? { placeholder: part.slice(1, -1) } : { word: part }));
      return {
        plugin,
        address: { method, parts },
        name: `${method} ${pathOf(parts)}`,
        ...(offers !== undefined && { offers }),
      };
    }),
  );

const pathOf = (parts: readonly AddressPart[]) =>
  `/${parts.map((part) => ("word" in part ? part.word : `:${part.placeholder}`)).join("/")}`;
