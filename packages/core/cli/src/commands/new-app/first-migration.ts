// The finished first migration of the example, the same for both engines (RFC 26 rule 44). Made with "migrate plan" and
// "migrate finish". A test plans it anew and compares, so whoever changes the example puts the new file here.
export const firstMigration = `{
  "format": 1,
  "after": null,
  "changes": [
    {
      "change": "add",
      "collection": {
        "id": "col_ticket",
        "owner": "app"
      },
      "cost": {
        "mariadb": "instant",
        "postgres": "instant"
      },
      "loss": false,
      "runs": [
        "expand"
      ],
      "to": {
        "value": {
          "extendable": true,
          "fields": [
            {
              "id": "fld_ticket_subject",
              "max": 200,
              "name": "subject",
              "owner": "app",
              "personal": true,
              "required": true,
              "type": "string",
              "unique": false
            },
            {
              "default": "normal",
              "id": "fld_ticket_priority",
              "name": "priority",
              "options": [
                "normal",
                "high"
              ],
              "owner": "app",
              "personal": false,
              "required": false,
              "type": "enum",
              "unique": false
            }
          ],
          "id": "col_ticket",
          "indexes": [],
          "mode": "normal",
          "name": "ticket",
          "owner": "app",
          "plural": "tickets",
          "scope": "workspace",
          "title": {
            "id": "fld_ticket_subject",
            "owner": "app"
          }
        }
      }
    }
  ],
  "adopted": [],
  "packages": {},
  "model": {
    "collections": [
      {
        "extendable": true,
        "fields": [
          {
            "id": "fld_ticket_subject",
            "max": 200,
            "name": "subject",
            "owner": "app",
            "personal": true,
            "required": true,
            "type": "string",
            "unique": false
          },
          {
            "default": "normal",
            "id": "fld_ticket_priority",
            "name": "priority",
            "options": [
              "normal",
              "high"
            ],
            "owner": "app",
            "personal": false,
            "required": false,
            "type": "enum",
            "unique": false
          }
        ],
        "id": "col_ticket",
        "indexes": [],
        "mode": "normal",
        "name": "ticket",
        "owner": "app",
        "plural": "tickets",
        "pointedAtBy": [],
        "scope": "workspace",
        "title": {
          "id": "fld_ticket_subject",
          "owner": "app"
        }
      }
    ],
    "core": [
      {
        "extendable": false,
        "fields": [
          {
            "id": "fld_name",
            "max": 512,
            "name": "name",
            "owner": "core",
            "personal": true,
            "required": false,
            "type": "string",
            "unique": false
          }
        ],
        "id": "col_member",
        "indexes": [],
        "mode": "normal",
        "name": "core.member",
        "owner": "core",
        "plural": "members",
        "pointedAtBy": [],
        "scope": "workspace",
        "title": {
          "id": "fld_name",
          "owner": "core"
        }
      }
    ],
    "format": 1,
    "hash": "sha256:305c9a1fb5f98e42ea8b7c630e6f31866ff81f579a6bed610348d511ea2adeb5"
  },
  "hidden": [],
  "hash": "sha256:695e2a4755d7e782f12023bad97c3dcfb9dd2292043fbf36fc13a944ed655bbe"
}
`;
