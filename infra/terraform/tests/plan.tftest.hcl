# Plans against providers that are played by Terraform. This needs no account and creates nothing,
# so it shows what we ask for, not that Neon and Vercel would accept it.
mock_provider "neon" {}
mock_provider "vercel" {}

variables {
  neon_org_id  = "org-example"
  app_password = "invented-for-this-test-only"
  webhook_key  = "AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA="
}

run "plan" {
  command = plan

  assert {
    condition     = length(neon_project.this) == 2
    error_message = "Previews must have a database project of their own."
  }
  assert {
    condition     = alltrue([for p in neon_project.this : p.pg_version == 18])
    error_message = "The migrations need PostgreSQL 18."
  }
  assert {
    condition = alltrue([
      for v in [
        vercel_project_environment_variable.database_url,
        vercel_project_environment_variable.webhook_key,
      ] : v.sensitive && v.target == toset(["production"]) && v.value == null
    ])
    error_message = "Secrets are for production only, and must not be written to the state."
  }
  assert {
    condition = alltrue([
      for f in vercel_firewall_config.sign_in :
      f.rules.rule[0].action.rate_limit.keys == tolist(["ip"])
    ])
    error_message = "Sign-in must be limited per network address."
  }
}

run "refuses_a_short_password" {
  command = plan
  variables {
    app_password = "short"
  }
  expect_failures = [var.app_password]
}

run "refuses_a_key_of_the_wrong_length" {
  command = plan
  variables {
    webhook_key = "c2hvcnQ="
  }
  expect_failures = [var.webhook_key]
}
