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

## Several servers

If one of several servers dies, the proxy has to notice it, and quickly. **Without the settings below, people wait:** the proxy goes on sending requests to a server that is gone, and nobody answers there.

With Caddy:

```caddy
desk.example.com {
	reverse_proxy 10.0.0.11:3000 10.0.0.12:3000 10.0.0.13:3000 {
		health_uri /.ready
		health_interval 2s
		health_timeout 1s
		fail_duration 10s
		lb_try_duration 5s
		transport http {
			dial_timeout 1s
			response_header_timeout 35s
		}
	}
}
```

With nginx, name the servers above, and add two lines to the `location` from before:

```nginx
upstream desk {
  server 10.0.0.11:3000;
  server 10.0.0.12:3000;
  server 10.0.0.13:3000;
}
```

```nginx
    proxy_pass http://desk;
    proxy_connect_timeout 1s;
    proxy_read_timeout 35s;
```

| What it does                                             | Caddy                                | nginx                                                |
| -------------------------------------------------------- | ------------------------------------ | ---------------------------------------------------- |
| Gives up connecting after a second                       | `dial_timeout`                       | `proxy_connect_timeout`                              |
| Then tries another server                                | `lb_try_duration`. Without it: a 502 | By itself                                            |
| Leaves a server alone for 10 seconds that did not answer | `fail_duration`                      | By itself                                            |
| Asks each server whether it is [ready](./health.md)      | `health_uri`                         | Not there. It finds out with the request of a person |
| Gives up a server that took the request and is silent    | `response_header_timeout`            | `proxy_read_timeout`                                 |

Take more than 35 seconds if you have a route that needs longer for its answer, and never less than 20: [live updates](../core/routes.md#live-updates) are silent for up to 15.

Each server needs the address of the proxy in `APP__CORE__PROXIES`, and an address in `APP__CORE__HOST` that the proxy can reach.

### What it changes

We sent about 100 requests a second for 12 seconds to three small servers, and took one away. They were no apps: this is about the proxy alone. This is how long somebody waited at most:

| One server …                                  | Caddy, only the addresses                  | Caddy, as above         | nginx, only the addresses        | nginx, as above |
| --------------------------------------------- | ------------------------------------------ | ----------------------- | -------------------------------- | --------------- |
| Is killed                                     | 3 seconds, and then a 502, for one in four | Less than half a second | 39 seconds                       | 1 second        |
| Is cut off from the network, as without power | The same                                   | 1.3 seconds             | Over 40 seconds, for one in four | 1 second        |

With the settings above, a few requests of 1,150 waited for 35 seconds, and one or two of them got a 504: they were on their way at the very moment when the server was cut off. Measured with Caddy 2.11.7 and nginx 1.31.8.

### Is it safe to send it again?

A server can die after it has saved a change and before it has said so. Then the proxy answers 502 or 504, and nobody knows.

| The request                                                                      | Send it again?                                                |
| -------------------------------------------------------------------------------- | ------------------------------------------------------------- |
| Never reached a server                                                           | The proxy does that itself, for every request                 |
| `GET`                                                                            | Yes. It changes nothing. Both proxies do it themselves        |
| A change with an [`Idempotency-Key`](../programs/rest.md#the-same-request-twice) | Yes, with the same key, within 24 hours. It is done once      |
| A change without a key                                                           | Look first whether it was saved. Neither proxy sends it again |

So give each change a key in your page or program, and let it ask again after a 502, a 503 or a 504.

**Caddy can do that for you,** for changes that have a key. Add this beside `lb_try_duration`:

```caddy
		request_buffers 1MiB
		lb_retry_match method GET
		lb_retry_match header Idempotency-Key *
```

**Never leave out `request_buffers`,** and make it as large as the [`bodyLimit`](./settings.md#where-a-setting-can-stand) of the app. Without it, Caddy has the body only once. It cannot send it again, takes that for a mistake of the next server, and then of the last one. In our trial, one dead server made all three unreachable for 10 seconds.

nginx cannot tell a change with a key from one without. Do not turn on `non_idempotent` there: it repeats both.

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

| You see                                       | What to do                                                            |
| --------------------------------------------- | --------------------------------------------------------------------- |
| 502 of the proxy                              | The app does not run, or listens elsewhere. Look at `host` and `port` |
| 502 or 504 now and then, with several servers | One of them is gone. See [several servers](#several-servers)          |
| 413 of the proxy, without a `code`            | Its own limit for bodies is smaller than that of the app              |
| `server.unknown_proxy` in the log             | Name the proxy in `proxies`                                           |

## Related

- [Settings and secrets](./settings.md) · [Is it running?](./health.md) · [Several processes](./processes.md)
- Reference: [Settings](../reference/settings.md)
