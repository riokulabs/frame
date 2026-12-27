// The numbers of a request, for the tool of whoever runs the app. A label has only what the app knew when it started.
import type { EndedRequest } from "@unpublished/http";

/** As the standard for `http.server.request.duration` has them. Anybody can make up others. */
const methods: readonly string[] = [
  ...["CONNECT", "DELETE", "GET", "HEAD", "OPTIONS", "PATCH", "POST", "PUT", "QUERY", "TRACE"],
];

export type RequestLabels = ReturnType<typeof labelsOfRequest>;
export function labelsOfRequest({ method, status, kind, name }: EndedRequest, scheme: string) {
  return {
    "http.request.method": method !== undefined && methods.includes(method) ? method : "_OTHER",
    "url.scheme": scheme,
    // Its name in the code, which begins with the method. An address that somebody typed is in no label.
    ...(kind === "route" && name !== undefined && { "http.route": name.slice(name.indexOf(" ") + 1) }),
    ...(status !== undefined && { "http.response.status_code": status }),
    ...(status !== undefined && status >= 500 && { "error.type": String(status) }),
  };
}
