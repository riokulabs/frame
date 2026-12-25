export const kinds = ["SELECT", "INSERT", "UPDATE", "DELETE"] as const;
export type Kind = (typeof kinds)[number];

/** What the account of the app may do in each table of the framework: RFC 19 rules 52 and 53, RFC 35 rule 40, RFC 45 rule 39 and RFC 52. */
export const ownRights: Readonly<Record<string, readonly Kind[]>> = {
  sys_member: kinds,
  sys_record: kinds,
  sys_counter: kinds,
  sys_commit: kinds,
  sys_change: kinds,
  sys_change_values: kinds,
  sys_change_large: kinds,
  sys_made: kinds,
  sys_request_key: kinds,
  sys_trash: kinds,
  sys_trash_link: kinds,
  sys_member_role: kinds,
  sys_access: kinds,
  sys_token: kinds,
  sys_token_secret: kinds,
  sys_job: kinds,
  sys_job_name: kinds,
  sys_user: ["SELECT", "INSERT"],
  sys_user_password: ["SELECT", "INSERT", "UPDATE"],
  sys_sign_in: ["SELECT", "INSERT", "DELETE"],
  sys_link: kinds,
  sys_try: ["SELECT", "INSERT", "DELETE"],
  sys_directory: ["SELECT", "INSERT", "UPDATE"],
  sys_directory_home: ["SELECT"],
  sys_token_key: ["SELECT"],
  sys_workspace: ["SELECT", "INSERT", "UPDATE"],
  sys_migration: ["SELECT"],
  sys_migration_lease: ["SELECT"],
  sys_process: kinds,
  // RFC 28 rule 5: the folded forms of the collections `team` and `ticket`, and of the names of members.
  sys_fold1_sys_member_6609a5c022: kinds,
  sys_fold1_team_a505259b9f: kinds,
  sys_fold1_ticket_9d63f9365f: kinds,
};
