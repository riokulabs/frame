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
# In the name of a GRANT, "_" stands for any character, so those of a name need a backslash.
exact() { printf '%s' "$1" | sed 's/_/\\_/g'; }
APP_DATABASE=$(exact "$DATABASE_NAME")
TESTS_DATABASE=$(exact "$DATABASE_TESTS_NAME")
MYSQL_PWD="$MARIADB_ROOT_PASSWORD" mariadb --user=root <<SQL
CREATE DATABASE $DATABASE_NAME CHARACTER SET utf8mb4;
CREATE DATABASE $DATABASE_TESTS_NAME CHARACTER SET utf8mb4;
CREATE USER migrations@'%' IDENTIFIED BY '$DATABASE_MIGRATION_PASSWORD';
CREATE USER app@'%' IDENTIFIED BY '$DATABASE_APP_PASSWORD';
CREATE USER tests@'%' IDENTIFIED BY '$DATABASE_TESTS_PASSWORD';
GRANT ALL PRIVILEGES ON \`$APP_DATABASE\`.* TO migrations@'%' WITH GRANT OPTION;
GRANT ALL PRIVILEGES ON \`$TESTS_DATABASE\`.* TO tests@'%';
GRANT ALL PRIVILEGES ON \`check\\_________________\`.* TO tests@'%';
SQL
