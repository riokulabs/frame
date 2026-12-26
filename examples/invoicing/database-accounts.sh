#!/bin/sh
# The database runs this once, when it is new. "migrations" may change tables, and "app" is for the running app:
# "migrate expand" gives it what it needs. The passwords come from .env, through compose.yaml.
psql --username=postgres --dbname=postgres --no-psqlrc --quiet --set=ON_ERROR_STOP=1 <<'SQL'
\getenv name DATABASE_NAME
\getenv app DATABASE_APP_PASSWORD
\getenv migrations DATABASE_MIGRATION_PASSWORD
CREATE ROLE migrations LOGIN PASSWORD :'migrations';
CREATE ROLE app LOGIN PASSWORD :'app';
CREATE DATABASE :"name" OWNER migrations TEMPLATE template0 ENCODING 'UTF8';
SQL
