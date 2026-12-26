#!/bin/sh
# The database runs this once, when it is new. "migrations" may change tables, and "app" is for the running app:
# "migrate expand" gives it what it needs. "tests" makes a database for each test and removes it, and cannot read those of the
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
psql --username=postgres --dbname=postgres --no-psqlrc --quiet --set=ON_ERROR_STOP=1 <<'SQL'
\getenv name DATABASE_NAME
\getenv app DATABASE_APP_PASSWORD
\getenv migrations DATABASE_MIGRATION_PASSWORD
\getenv tests_name DATABASE_TESTS_NAME
\getenv tests DATABASE_TESTS_PASSWORD
CREATE ROLE migrations LOGIN PASSWORD :'migrations';
CREATE ROLE app LOGIN PASSWORD :'app';
CREATE ROLE tests LOGIN CREATEDB PASSWORD :'tests';
CREATE DATABASE :"name" OWNER migrations TEMPLATE template0 ENCODING 'UTF8';
CREATE DATABASE :"tests_name" OWNER tests TEMPLATE template0 ENCODING 'UTF8';
SQL
