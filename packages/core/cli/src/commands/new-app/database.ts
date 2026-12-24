// What starts the database of a new app: compose.yaml, and the script that makes its two accounts (RFC 26 rule 46).
export const engines = ["postgres", "mariadb"] as const;
export type Engine = (typeof engines)[number];

/** Nobody signs in to the app with these. The one for the app has no right until `migrate expand` gives it some. */
export const accounts = { app: "app", migrations: "migrations" };

/** The place of the script beside compose.yaml. */
export const accountsFile = "database-accounts.sh";

interface Server {
  /** The lowest version that the app takes. */
  readonly image: string;
  readonly port: number;
  readonly data: string;
  readonly environment: readonly string[];
  /** Asks over the network. The image starts the server without it first, while the script runs. */
  readonly answers: string;
  readonly script: string;
}

const servers: Readonly<Record<Engine, Server>> = {
  postgres: {
    image: "docker.io/library/postgres:16",
    port: 5432,
    data: "/var/lib/postgresql/data",
    environment: [`POSTGRES_PASSWORD: \${DATABASE_ADMIN_PASSWORD:?It stands in .env}`],
    answers: '["CMD", "pg_isready", "--host=127.0.0.1", "--username=postgres"]',
    script: `psql --username=postgres --dbname=postgres --no-psqlrc --quiet --set=ON_ERROR_STOP=1 <<'SQL'
\\getenv name DATABASE_NAME
\\getenv app DATABASE_APP_PASSWORD
\\getenv migrations DATABASE_MIGRATION_PASSWORD
CREATE ROLE ${accounts.migrations} LOGIN PASSWORD :'migrations';
CREATE ROLE ${accounts.app} LOGIN PASSWORD :'app';
CREATE DATABASE :"name" OWNER ${accounts.migrations} TEMPLATE template0 ENCODING 'UTF8';
SQL
`,
  },
  mariadb: {
    image: "docker.io/library/mariadb:11.8",
    port: 3306,
    data: "/var/lib/mysql",
    environment: [
      `MARIADB_ROOT_PASSWORD: \${DATABASE_ADMIN_PASSWORD:?It stands in .env}`,
      "MARIADB_ROOT_HOST: localhost",
    ],
    answers: '["CMD", "healthcheck.sh", "--connect", "--innodb_initialized"]',
    script: `MYSQL_PWD="$MARIADB_ROOT_PASSWORD" mariadb --user=root <<SQL
CREATE DATABASE $DATABASE_NAME CHARACTER SET utf8mb4;
CREATE USER ${accounts.migrations}@'%' IDENTIFIED BY '$DATABASE_MIGRATION_PASSWORD';
CREATE USER ${accounts.app}@'%' IDENTIFIED BY '$DATABASE_APP_PASSWORD';
GRANT ALL PRIVILEGES ON $DATABASE_NAME.* TO ${accounts.migrations}@'%' WITH GRANT OPTION;
SQL
`,
  },
};

export const accountsScript = (engine: Engine): string => `#!/bin/sh
# The database runs this once, when it is new. "${accounts.migrations}" may change tables, and "${accounts.app}" is for the running app:
# "migrate expand" gives it what it needs. The passwords come from .env, through compose.yaml.
${servers[engine].script}`;

/** `project` is a name of its own, or two apps in folders of the same name would share their data. */
export function composeFile(engine: Engine, project: string): string {
  const { image, port, data, environment, answers } = servers[engine];
  return `# The database for development. Only this computer can reach it. The passwords come from .env.
name: ${project}
services:
  database:
    image: ${image}
    ports: ["127.0.0.1:\${APP__CORE__DATABASE_PORT:?It stands in .env}:${port}"]
    volumes:
      - data:${data}
      - ./${accountsFile}:/docker-entrypoint-initdb.d/accounts.sh:ro
    environment:
${environment.map((line) => `      ${line}\n`).join("")}      DATABASE_NAME: \${APP__CORE__DATABASE_NAME:?It stands in .env}
      DATABASE_APP_PASSWORD: \${DATABASE_APP_PASSWORD:?It stands in .env}
      DATABASE_MIGRATION_PASSWORD: \${DATABASE_MIGRATION_PASSWORD:?It stands in .env}
    healthcheck: # "docker compose up --wait" ends once this passes.
      test: ${answers}
      interval: 1s
      timeout: 5s
      retries: 120
volumes:
  data:
`;
}
