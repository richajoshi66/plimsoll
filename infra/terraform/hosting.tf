# Two functions: the API, and the web app that talks to it. Neither is connected to the Git
# repository. infra/release.sh builds and uploads them, after CI and in the right order.

resource "vercel_project" "api" {
  name         = "${var.name}-api"
  node_version = "24.x"

  resource_config = {
    function_default_regions = [var.vercel_region]
  }

  # The API has access control of its own. With Vercel's sign-in in front, the web app's server
  # could not reach a preview of it.
  vercel_authentication = {
    deployment_type = "none"
  }
}

resource "vercel_project_domain" "api" {
  project_id = vercel_project.api.id
  domain     = "${var.name}-api.vercel.app"
}

resource "vercel_project" "web" {
  name           = "${var.name}-web"
  framework      = "nextjs"
  root_directory = "apps/web"
  node_version   = "24.x"

  resource_config = {
    function_default_regions = [var.vercel_region]
  }

  # Previews are for the team. Production is public.
  vercel_authentication = {
    deployment_type = "standard_protection_new"
  }
}

# Production only. A preview gets the address of its own database when it is released.
resource "vercel_project_environment_variable" "database_url" {
  project_id       = vercel_project.api.id
  key              = "DATABASE_URL"
  target           = ["production", "preview"]
  sensitive        = true
  value_wo_version = var.secrets_version
  # Through Neon's pooler, because every copy of a function brings connections of its own.
  value_wo = join("", [
    "postgres://plimsoll_app:${urlencode(var.app_password)}",
    "@${neon_project.this["production"].primary_compute.host_pooler}",
    "/plimsoll?sslmode=verify-full",
  ])
}

resource "vercel_project_environment_variable" "webhook_key" {
  project_id       = vercel_project.api.id
  key              = "PLIMSOLL_WEBHOOK_KEY"
  target           = ["production"]
  sensitive        = true
  value_wo         = var.webhook_key
  value_wo_version = var.secrets_version
}

resource "vercel_project_environment_variable" "api_url" {
  project_id = vercel_project.web.id
  key        = "PLIMSOLL_API_URL"
  value      = "https://${vercel_project_domain.api.domain}"
  target     = ["production"]
  sensitive  = false
}

# The API limits sign-in attempts per email address. Only the edge sees who is asking, so the limit
# per network address is here. The free plan has one such rule per project.
locals {
  sign_in_limits = {
    web = { project = vercel_project.web.id, path = "/sign-in", limit = 20 }
    # Higher, because everybody who uses the web app arrives here from Vercel's own addresses.
    api = { project = vercel_project.api.id, path = "/v1/session", limit = 120 }
  }
}

resource "vercel_firewall_config" "sign_in" {
  for_each = local.sign_in_limits

  project_id = each.value.project

  rules {
    rule {
      name        = "Limit sign-in"
      description = "Per network address and minute"
      condition_group = [{
        conditions = [
          { type = "path", op = "eq", value = each.value.path },
          { type = "method", op = "eq", value = "POST" },
        ]
      }]
      action = {
        action = "rate_limit"
        rate_limit = {
          algo   = "fixed_window"
          keys   = ["ip"]
          window = 60
          limit  = each.value.limit
          action = "deny"
        }
      }
    }
  }
}
