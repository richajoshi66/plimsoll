# Infrastructure

**Not deployed.** CI validates this code and plans it with mocked providers. It has never been applied, and the workflows for previews and production have never run. Expect to correct something the first time.

The design and its reasons are in [ADR 17](../docs/adr/0017-host-without-a-server.md).

| Part | Where |
|---|---|
| Two databases, production and previews, PostgreSQL 18 | Neon, `terraform/database.tf` |
| The API as a function, and the web app | Vercel, `terraform/hosting.tf` |
| Roles, schema and factors | `apps/api/scripts/database.ts` |
| A release | `release.sh`, started by `deploy.yml` (by hand) or `preview.yml` (each pull request) |

## First time

You need accounts at Neon and Vercel (the free plans are enough), Terraform 1.11 or later, and a private place for passwords.

1. Make up four passwords of hexadecimal digits, with `openssl rand -hex 24`: for `plimsoll_owner` and `plimsoll_app`, in production and for previews. Make the webhook key with `openssl rand -base64 32`.
2. Set `NEON_API_KEY` and `VERCEL_API_TOKEN`, and create `terraform/terraform.tfvars`, which git ignores, with `neon_org_id`, `app_password` (production) and `webhook_key`.
3. In `terraform/`: `terraform init`, then `terraform plan`, read it, then `terraform apply`. **The state file holds the password of Neon's default role.** It stays on your computer; git ignores it.
4. Prepare each of the two databases. Take the administrator's address from Neon's console, and the hosts from `terraform output`. Neither address for the roles goes through the pooler here:

   ```sh
   export PLIMSOLL_ADMIN_URL='<from the console, without "-pooler">'
   export PLIMSOLL_OWNER_URL='postgres://plimsoll_owner:<password>@<host>/plimsoll?sslmode=verify-full'
   export PLIMSOLL_APP_URL='postgres://plimsoll_app:<password>@<host>/plimsoll?sslmode=verify-full'
   node apps/api/scripts/database.ts setup
   node apps/api/scripts/database.ts migrate
   node apps/api/scripts/database.ts seed      # the demonstration ledger; prints its account once
   ```

5. In the settings of the GitHub repository, under Actions:

   | Kind | Names |
   |---|---|
   | Variables | `VERCEL_ORG_ID`, `VERCEL_API_PROJECT_ID`, `VERCEL_WEB_PROJECT_ID`, `NEON_PREVIEW_PROJECT_ID` |
   | Secrets | `VERCEL_TOKEN`, `NEON_API_KEY`, `PRODUCTION_OWNER_URL`, `PREVIEW_OWNER_PASSWORD`, `PREVIEW_APP_PASSWORD` |

6. Set the variable `HOSTING` to `on`. Until then the workflows do nothing.

## Changing a secret

- **The application's password:** change it in `terraform.tfvars` and raise `secrets_version`, run `database.ts setup` with the new addresses, apply, and release. Requests fail between the first and the last of these.
- **The webhook key:** the same without the database. Every customer then needs the new signing secret of their webhook.
