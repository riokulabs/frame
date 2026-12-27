# Behind a proxy

The app speaks HTTP without encryption. In front of it stands a program that speaks `https` with the people, such as Caddy or nginx. Tell the app two things:

```sh
APP__CORE__PUBLIC_URL=https://desk.example.com
APP__CORE__PROXIES=["127.0.0.1"]
```

`publicUrl` is the address that people see. Links in answers begin with it. `proxies` are the addresses of the proxies, as the app sees them.

## Caddy

It gets the certificate by itself:

```caddy title="Caddyfile"
desk.example.com {
	reverse_proxy 127.0.0.1:3000
}
```

## nginx

```nginx title="desk.conf"
server {
  listen 80;
  server_name desk.example.com;
  return 301 https://desk.example.com$request_uri;
}

server {
  listen 443 ssl;
  server_name desk.example.com;
  ssl_certificate /etc/ssl/desk.pem;
  ssl_certificate_key /etc/ssl/desk.key;
  client_max_body_size 1m;

  location / {
    proxy_pass http://127.0.0.1:3000;
    proxy_http_version 1.1;
    proxy_set_header Connection "";
    proxy_set_header Host $host;
    proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
  }
}
```

`client_max_body_size` should be as large as [`bodyLimit`](./settings.md#where-a-setting-can-stand), which is 1 MiB without a setting.

## Who is asking

Behind a proxy, every connection comes from the proxy. The real address stands in the header `X-Forwarded-For`, and anybody can write that header. So the app believes it only from an address in `proxies`:

| `proxies`                  | Then                                                                              |
| -------------------------- | --------------------------------------------------------------------------------- |
| Has the proxy              | Each person counts by their own address                                           |
| Is empty, and there is one | All people count as one, so whoever asks too often uses up the limit of everybody |
| Has a network of people    | Each of them can claim any address                                                |

The app needs the address only to [limit](../core/routes.md#limits) how often somebody can try. Your code does not get it, and the log does not have it.

- **Write addresses or small networks:** `["10.0.0.5"]` or `["10.0.0.0/24"]`. Networks over `/8` are refused.
- **Two proxies in a row:** name both. The app goes back through the header until an address is not in the list.
- **`server.unknown_proxy` in the log** says that requests come through a proxy that you have not named.

## What else to know

- **Nobody should reach the app past the proxy.** On the same computer, take `APP__CORE__HOST=127.0.0.1`. In a container it is `0.0.0.0`, so open its port only to the proxy.
- **`X-Forwarded-Proto` and `X-Forwarded-Host` count for nothing.** `publicUrl` alone says where the app is.
- **No answer is kept:** each has `Cache-Control: no-store`, unless your route says something else.
- **[Live updates](../core/routes.md#live-updates)** go through without a setting: they tell nginx not to collect them first.
- **Compress and keep files there.** The app does neither.

## Errors

| You see                            | What to do                                                            |
| ---------------------------------- | --------------------------------------------------------------------- |
| 502 of the proxy                   | The app does not run, or listens elsewhere. Look at `host` and `port` |
| 413 of the proxy, without a `code` | Its own limit for bodies is smaller than that of the app              |
| `server.unknown_proxy` in the log  | Name the proxy in `proxies`                                           |

## Related

- [Settings and secrets](./settings.md) · [Is it running?](./health.md)
- Reference: [Settings](../reference/settings.md)
