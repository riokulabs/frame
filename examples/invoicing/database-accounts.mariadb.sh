#!/bin/sh
# The database runs this once, when it is new. "migrations" may change tables, and "app" is for the running app:
# "migrate expand" gives it what it needs. The passwords come from .env, through compose.yaml.
MYSQL_PWD="$MARIADB_ROOT_PASSWORD" mariadb --user=root <<SQL
CREATE DATABASE $DATABASE_NAME CHARACTER SET utf8mb4;
CREATE USER migrations@'%' IDENTIFIED BY '$DATABASE_MIGRATION_PASSWORD';
CREATE USER app@'%' IDENTIFIED BY '$DATABASE_APP_PASSWORD';
GRANT ALL PRIVILEGES ON $DATABASE_NAME.* TO migrations@'%' WITH GRANT OPTION;
SQL
