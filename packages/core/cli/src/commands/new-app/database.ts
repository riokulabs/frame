// What starts the database of a new app: compose.yaml, and the script that makes its three accounts (RFC 26 rule 46).
export const engines = ["postgres", "mariadb"] as const;
export type Engine = (typeof engines)[number];

/** Nobody signs in to the app with these. The one for the app has no right until `migrate expand` gives it some. */
export const accounts = { app: "app", migrations: "migrations", tests: "tests" };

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
\\getenv tests_name DATABASE_TESTS_NAME
\\getenv tests DATABASE_TESTS_PASSWORD
CREATE ROLE ${accounts.migrations} LOGIN PASSWORD :'migrations';
CREATE ROLE ${accounts.app} LOGIN PASSWORD :'app';
CREATE ROLE ${accounts.tests} LOGIN CREATEDB PASSWORD :'tests';
CREATE DATABASE :"name" OWNER ${accounts.migrations} TEMPLATE template0 ENCODING 'UTF8';
CREATE DATABASE :"tests_name" OWNER ${accounts.tests} TEMPLATE template0 ENCODING 'UTF8';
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
    // The backslashes are for the shell, which would run what stands between two backticks.
    script: `# In the name of a GRANT, "_" stands for any character, so those of a name need a backslash.
exact() { printf '%s' "$1" | sed 's/_/\\\\_/g'; }
APP_DATABASE=$(exact "$DATABASE_NAME")
TESTS_DATABASE=$(exact "$DATABASE_TESTS_NAME")
MYSQL_PWD="$MARIADB_ROOT_PASSWORD" mariadb --user=root <<SQL
CREATE DATABASE $DATABASE_NAME CHARACTER SET utf8mb4;
CREATE DATABASE $DATABASE_TESTS_NAME CHARACTER SET utf8mb4;
CREATE USER ${accounts.migrations}@'%' IDENTIFIED BY '$DATABASE_MIGRATION_PASSWORD';
CREATE USER ${accounts.app}@'%' IDENTIFIED BY '$DATABASE_APP_PASSWORD';
CREATE USER ${accounts.tests}@'%' IDENTIFIED BY '$DATABASE_TESTS_PASSWORD';
GRANT ALL PRIVILEGES ON \\\`$APP_DATABASE\\\`.* TO ${accounts.migrations}@'%' WITH GRANT OPTION;
GRANT ALL PRIVILEGES ON \\\`$TESTS_DATABASE\\\`.* TO ${accounts.tests}@'%';
GRANT ALL PRIVILEGES ON \\\`check\\\\_${"_".repeat(16)}\\\`.* TO ${accounts.tests}@'%';
SQL
`,
  },
};

export const accountsScript = (engine: Engine): string => `#!/bin/sh
# The database runs this once, when it is new. "${accounts.migrations}" may change tables, and "${accounts.app}" is for the running app:
# "migrate expand" gives it what it needs. "${accounts.tests}" makes a database for each test and removes it, and cannot read those of the
# app. The passwords come from .env, through compose.yaml.
for own in "$DATABASE_NAME" "$DATABASE_TESTS_NAME"; do
  case "$own" in
    [Cc][Hh][Ee][Cc][Kk]_*)
      echo "The name $own is not possible: those with check_ in front belong to the tests. Write another one into .env." >&2
      echo "Then: docker compose down --volumes" >&2
      exit 1
      ;;
  esac
done
${servers[engine].script}`;

/** The name of the project stands in .env, so each clone has a database of its own. */
export function composeFile(engine: Engine): string {
  const { image, port, data, environment, answers } = servers[engine];
  return `# The database for development. Only this computer can reach it. The passwords come from .env.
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
      DATABASE_TESTS_NAME: \${DATABASE_TESTS_NAME:?It stands in .env}
      DATABASE_TESTS_PASSWORD: \${DATABASE_TESTS_PASSWORD:?It stands in .env}
    healthcheck: # "docker compose up --wait" ends once this passes.
      test: ${answers}
      interval: 1s
      timeout: 5s
      retries: 120
volumes:
  data:
`;
}
