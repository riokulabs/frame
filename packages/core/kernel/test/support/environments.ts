// What an app that starts has around it (RFC 31 rules 1, 6 and 7, RFC 47 rule 3).

/** On the computer of a developer. */
export const development = { APP__CORE__ENVIRONMENT: "development" };

/** On a server, where nothing is missing and nothing is unsafe. Its host is one that development takes too. */
export const production = {
  APP__CORE__HOST: "127.0.0.1",
  APP__CORE__PUBLIC_URL: "https://desk.example.com",
  APP__CORE__APP_KEY: "env:KEY_OF_THE_APP",
  KEY_OF_THE_APP: "a key for these tests alone, long",
};
